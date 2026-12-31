-- Compute queue membership and counts in the shop. Fetch details for one page only.
CREATE INDEX queue_questions ON public.service_conversations(shop_id,repair_order_id,created_at DESC,id DESC);
CREATE INDEX queue_open_parts ON public.part_requests(shop_id,repair_order_id)
 WHERE state IN ('requested','ordered','backordered');
CREATE INDEX queue_followups ON public.followups(shop_id,repair_order_id,due_at) WHERE completed_at IS NULL;

CREATE FUNCTION public.work_queue_page(p_queue text, p_page integer DEFAULT 0)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
 WITH ctx AS MATERIALIZED (
   SELECT current_shop_id() AS shop, my_permissions() AS perms, auth.uid() AS actor
 ), active AS MATERIALIZED (
   SELECT r.id,r.assigned_technician_id,r.qc_status,s.is_terminal,s.status_code,
          d.id AS dvi,d.sent_at,d.customer_authorized_at,d.advisor_acknowledged_at
   FROM ctx c JOIN repair_orders r ON r.shop_id=c.shop
   JOIN status_pipelines s ON s.id=r.current_status_id
   LEFT JOIN LATERAL (SELECT * FROM dvi_inspections WHERE repair_order_id=r.id ORDER BY version DESC LIMIT 1) d ON true
   WHERE NOT r.is_archived AND 'board.view'=ANY(c.perms)
 ), membership AS MATERIALIZED (
   SELECT 'mine' AS queue,a.id FROM active a,ctx c WHERE NOT a.is_terminal AND 'repair.perform'=ANY(c.perms)
      AND a.assigned_technician_id=c.actor
   UNION ALL
   SELECT 'handoffs',a.id FROM active a,ctx c WHERE NOT a.is_terminal
     AND ('dvi.edit'=ANY(c.perms) OR 'dvi.send'=ANY(c.perms)) AND a.advisor_acknowledged_at IS NULL
     AND (a.dvi IS NOT NULL OR a.status_code IN ('CHECKED_IN','DVI_INSPECTION'))
   UNION ALL
   SELECT 'pickup',a.id FROM active a,ctx c WHERE a.is_terminal AND 'ro.create'=ANY(c.perms)
      AND NOT EXISTS(SELECT FROM appointments WHERE repair_order_id=a.id AND kind='collection' AND state='completed')
   UNION ALL
   SELECT 'parts',a.id FROM active a,ctx c WHERE NOT a.is_terminal AND 'parts.manage'=ANY(c.perms)
      AND EXISTS(SELECT FROM part_requests WHERE shop_id=c.shop AND repair_order_id=a.id AND state IN ('requested','ordered','backordered'))
   UNION ALL
   SELECT CASE WHEN a.qc_status='failed' THEN 'recheck' ELSE 'qc' END,a.id FROM active a,ctx c
      WHERE NOT a.is_terminal AND 'qc.signoff'=ANY(c.perms) AND a.qc_status<>'passed'
      AND (a.status_code='QUALITY_CONTROL' OR a.qc_status='failed')
   UNION ALL
   SELECT DISTINCT 'followups',f.repair_order_id FROM ctx c JOIN followups f ON f.shop_id=c.shop
     WHERE 'messages.send'=ANY(c.perms) AND f.completed_at IS NULL
   UNION ALL
   SELECT 'questions',q.repair_order_id FROM (
     SELECT DISTINCT ON (m.repair_order_id) m.repair_order_id,m.direction
     FROM ctx c JOIN service_conversations m ON m.shop_id=c.shop WHERE 'messages.send'=ANY(c.perms)
     ORDER BY m.repair_order_id,m.created_at DESC,m.id DESC
   ) q WHERE q.direction<>'shop'
 ), page AS (
   SELECT b.* FROM membership m JOIN board_orders b ON b.id=m.id JOIN ctx c ON c.shop=b.shop_id
   WHERE m.queue=p_queue AND 'board.view'=ANY(c.perms)
   ORDER BY b.eta_due_at NULLS LAST,b.created_at,b.id LIMIT 25 OFFSET (greatest(0,p_page)::bigint*25)
 ), details AS (
   SELECT b.*,s.label AS status_label,d.version,d.submitted_at,d.sent_at,d.customer_authorized_at,d.advisor_acknowledged_at,
     w.tasks,w.finished,
     (SELECT count(*) FROM part_requests WHERE shop_id=c.shop AND repair_order_id=b.id AND state IN ('requested','ordered','backordered') AND 'parts.manage'=ANY(c.perms)) AS open_parts,
     (SELECT body FROM service_conversations WHERE shop_id=c.shop AND repair_order_id=b.id AND p_queue='questions' ORDER BY created_at DESC,id DESC LIMIT 1) AS question,
     (SELECT jsonb_agg(jsonb_build_object('id',id,'title',title,'due_at',due_at) ORDER BY due_at) FROM followups
       WHERE shop_id=c.shop AND repair_order_id=b.id AND completed_at IS NULL AND 'messages.send'=ANY(c.perms)) AS waiting
   FROM page b JOIN ctx c ON c.shop=b.shop_id JOIN status_pipelines s ON s.id=b.current_status_id
   LEFT JOIN LATERAL (SELECT * FROM dvi_inspections WHERE repair_order_id=b.id ORDER BY version DESC LIMIT 1) d
       ON c.perms && ARRAY['dvi.view','dvi.edit','dvi.send','repair.perform','qc.signoff']
   LEFT JOIN LATERAL (
     SELECT count(*) tasks,count(*) FILTER(WHERE t.state='done') finished FROM work_tasks t
       JOIN dvi_items i ON i.id=t.dvi_item_id AND i.dvi_id=d.id AND i.customer_approved
       WHERE t.repair_order_id=b.id AND t.state<>'superseded'
   ) w ON true
 )
 SELECT jsonb_build_object('counts',coalesce((SELECT jsonb_object_agg(queue,n) FROM
    (SELECT queue,count(*) n FROM membership GROUP BY queue) counts),'{}'),
    'items',coalesce((SELECT jsonb_agg(d ORDER BY d.eta_due_at NULLS LAST,d.created_at,d.id) FROM details d),'[]'))
$$;
REVOKE ALL ON FUNCTION public.work_queue_page(text,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.work_queue_page(text,integer) TO authenticated;

-- Keep completed work for previous estimates visible, but never actionable.
CREATE FUNCTION public.repair_context(p_order uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('failure',r.qc_failure_note,'failedAt',r.qc_failed_at,
  'authorized',d.customer_authorized_at,'acknowledged',d.advisor_acknowledged_at,'sent',d.sent_at,
  'approved',ARRAY(SELECT id FROM dvi_items WHERE dvi_id=d.id AND customer_approved))
 FROM repair_orders r LEFT JOIN LATERAL (SELECT * FROM dvi_inspections WHERE repair_order_id=r.id ORDER BY version DESC LIMIT 1) d ON true
 WHERE r.id=p_order AND r.shop_id=current_shop_id() AND has_permission('board.view')
$$;
REVOKE ALL ON FUNCTION public.repair_context(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.repair_context(uuid) TO authenticated;

--> statement-breakpoint
-- Return one page of totals instead of downloading every historical movement.
CREATE FUNCTION public.stock_balances(p_page integer DEFAULT 0) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
 WITH balances AS (
   SELECT sku,sum(quantity) AS quantity FROM stock_movements
   WHERE shop_id=current_shop_id() AND has_permission('parts.manage') GROUP BY sku
 ), page AS (
   SELECT b.*,(SELECT title FROM stock_movements m WHERE m.sku=b.sku AND m.shop_id=current_shop_id()
     ORDER BY created_at DESC,id DESC LIMIT 1) title
   FROM balances b ORDER BY sku LIMIT 25 OFFSET (greatest(0,p_page)::bigint*25)
 )
 SELECT jsonb_build_object('total',(SELECT count(*) FROM balances),
   'items',coalesce((SELECT jsonb_agg(page ORDER BY sku) FROM page),'[]'))
$$;
REVOKE ALL ON FUNCTION public.stock_balances(integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.stock_balances(integer) TO authenticated;
