-- Apply once after 0027. Keep existing implementations private behind checked entry points.
alter function public.admin_read(text,uuid) set schema shop_admin;
alter function public.admin_change(text,jsonb) set schema shop_admin;
revoke execute on function shop_admin.admin_read(text,uuid), shop_admin.admin_change(text,jsonb) from public,anon,authenticated;

create function shop_admin.features(s uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce((select value from shop_admin.settings where category='Features'),'{}') ||
 coalesce((select value from shop_admin.settings c join public.shops h on c.category='Features/'||h.tenant_id where h.id=s),'{}')
$$;

create function shop_admin.assurance_ok() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal','aal1')='aal2'
 or not exists(select from shop_admin.settings where category='Security' and value->>'requireMfa'='true')
$$;
create function public.admin_read(section text,target uuid default null) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare result jsonb; s uuid:=current_shop_id();
begin
 if auth.uid() is null then raise exception 'FORBIDDEN'; end if;
 if section='runtime' then
  return jsonb_build_object('assured',shop_admin.assurance_ok(),'shop',s,'permissions',my_permissions(),'role',workspace_role(),'features',shop_admin.features(s),'settings',
    (select jsonb_object_agg(category,value) from shop_admin.settings where category in ('General','Maintenance','Security','Communication','Support')));
 end if;
 if not shop_admin.assurance_ok() then raise exception 'MFA_REQUIRED'; end if;
 if section='permissions' and shop_admin.manager() then
   return jsonb_set(shop_admin.admin_read('permissions',null),'{exceptions}',(select coalesce(jsonb_agg(e order by e.shop_id,e.role,e.permission,e.subject),'[]') from shop_admin.exceptions e));
 end if;
 if section='audit' and shop_admin.manager() then
   select jsonb_agg(q) into result from (select e.*,p.email,h.name from shop_admin.events e left join profiles p on p.id=e.actor left join shops h on h.id=e.shop_id
   where e.recorded>=now()-make_interval(days=>coalesce((select (value->>'retentionDays')::int from shop_admin.settings where category='Audit'),365))
   order by e.id desc limit 1000) q;
   return coalesce(result,'[]');
 end if;
 if section='history' and s is not null and (shop_admin.manager() or (s=current_shop_id() and workspace_role() in ('owner','mso_admin'))) then
   select jsonb_agg(q order by started desc) into result from (
    select v.started,v.expires,v.ended,v.reason,p.email as administrator,
     (select count(*) from shop_admin.events e where e.details->>'visit'=v.id::text) as activity,
     (select string_agg(distinct concat(e.details->>'operation',' ',e.details->>'table'),', ') from shop_admin.events e where e.details->>'visit'=v.id::text and action='support_write') changes
    from shop_admin.visits v join profiles p on p.id=v.actor where v.shop_id=s) q;
   return coalesce(result,'[]');
 end if;
 if section='staff' and s is not null then
  select jsonb_agg(q order by first_name) into result from (
   select p.id,p.email,p.first_name,p.last_name,coalesce(shop_admin.member_role(p.id,s),a.role_override,m.default_role,r.role) role,
    p.is_active and (shop_admin.member_role(p.id,s) is not null or r.role='app_manager') is_active
   from profiles p join shops h on h.id=s left join user_roles r on r.user_id=p.id and r.shop_id=s
   left join shop_admin.members m on m.tenant_id=h.tenant_id and m.user_id=p.id
   left join shop_admin.assignments a on a.shop_id=s and a.user_id=p.id
   where m.all_branches or a.user_id is not null or r.role='app_manager') q;
  return coalesce(result,'[]');
 end if;
 if section='performance' and shop_admin.manager() then
   select jsonb_agg(q order by name) into result from (
   select h.name,h.id,h.setup_completed_at,
    (select count(*) from repair_orders ro join status_pipelines st on st.id=ro.current_status_id where ro.shop_id=h.id and not st.is_terminal and not ro.is_archived) open_orders,
    (select round(avg(extract(epoch from ro.status_updated_at-ro.created_at)/3600),1) from repair_orders ro join status_pipelines st on st.id=ro.current_status_id where ro.shop_id=h.id and st.is_terminal) cycle_hours,
    (select count(*) from dvi_inspections d where d.shop_id=h.id and sent_at is not null) published,
    (select count(*) from dvi_inspections d where d.shop_id=h.id and customer_authorized_at is not null) decided,
    (select count(*) from dvi_items i where i.shop_id=h.id and i.customer_approved=true) approved_items,
    (select count(*) from dvi_items i where i.shop_id=h.id and i.estimated_cost>0) quoted_items,
    (select count(*) from bays b where b.shop_id=h.id) bays,
    (select count(distinct ro.bay_id) from repair_orders ro join status_pipelines st on st.id=ro.current_status_id where ro.shop_id=h.id and not st.is_terminal and not ro.is_archived) occupied
    from shops h where target is null or h.id=target) q;
   return coalesce(result,'[]');
 end if;
 if section='growth' and shop_admin.manager() then
   select jsonb_agg(q order by period desc) into result from (
     select date_trunc('month',created_at) period,count(*) registrations,count(setup_completed_at) setup_complete
     from shops group by 1) q;
   return coalesce(result,'[]');
 end if;
 if section in ('invitations','dependencies','impact','impact_revoke','usage') then
  if not shop_admin.manager() then raise exception 'FORBIDDEN'; end if;
  if section='invitations' then
    select jsonb_agg(q) into result from (select i.*,h.name from shop_admin.invitations i join shops h on h.id=i.shop_id where expires>now()) q;
  elsif section='dependencies' then
    select jsonb_agg(jsonb_build_object('name',h.name,
    'open_orders',(select count(*) from repair_orders o where o.shop_id=h.id and not o.is_archived),
    'upcoming',(select count(*) from appointments a where a.shop_id=h.id and a.state in ('booked','arrived')),
    'requires_inspection',coalesce(h.feature_flags->>'require_dvi','false'))) into result from shops h where target is null or h.tenant_id=target;
  elsif section='usage' then
    select jsonb_agg(q) into result from (select h.name,date_trunc('month',e.created_at) period,count(distinct e.user_id) active_users,count(*) events
      from audit_events e join shops h on h.id=e.shop_id where target is null or h.id=target group by 1,2 order by 2 desc) q;
  else
    with audience as (
     select h.id,h.name,p.email,p.id uid,shop_admin.member_role(p.id,h.id) role from shops h
       join shop_admin.members m on h.tenant_id=m.tenant_id join profiles p on p.id=m.user_id
    ), comparison as (
     select a.name shop,a.id shop_id,a.uid,a.email,a.role,e.permission,e.enabled as before,
      coalesce(i.enabled,b.enabled,(d.rules->'roles'->(a.role::text)) ? e.permission,false) as after
     from audience a join shop_admin.drafts d on d.actor=auth.uid()
     cross join lateral shop_admin.effective(a.uid,a.id,a.role) e
     left join shop_admin.exceptions i on i.shop_id=a.id and i.role=a.role and i.subject=a.uid and i.permission=e.permission
      and (section='impact' or not i.delegated or (d.rules->'delegation') ? e.permission)
     left join shop_admin.exceptions b on b.shop_id=a.id and b.role=a.role and b.subject is null and b.permission=e.permission
      and (section='impact' or not b.delegated or (d.rules->'delegation') ? e.permission)
     where e.permission<>'roles.manage'
    ) select jsonb_agg(c order by shop_id,uid,permission) into result from comparison c where c.before<>c.after;
  end if;
  return coalesce(result,'[]');
 end if;
 return shop_admin.admin_read(section,target);
end $$;

-- Protect the final active owner of each shop even during a bulk edit.
create function shop_admin.owned_shops(u uuid) returns uuid[] language sql stable security definer set search_path='' as $$
 select array(select h.id from public.shops h where shop_admin.member_role(u,h.id)='owner')
$$;
create function shop_admin.verify_owners(ids uuid[]) returns void language plpgsql security definer set search_path='' as $$
begin
 if exists(select from unnest(ids) s where not exists(
   select from shop_admin.members m join public.shops h on h.tenant_id=m.tenant_id and h.id=s
    where shop_admin.member_role(m.user_id,s)='owner'
 )) then raise exception 'LAST_OWNER' using detail='Assign another active owner before removing access'; end if;
end $$;

create function public.admin_change(action_name text,payload jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare
 u uuid:=auth.uid(); platform boolean:=shop_admin.manager(); s uuid:=(payload->>'shop')::uuid;
 t uuid; who uuid:=(payload->>'user')::uuid; v jsonb:=payload->'value'; k text:=payload->>'key';
 nm text:=trim(payload->>'name'); result jsonb:='{}'; inv shop_admin.invitations;
 protected_shops uuid[]; account_email text; enabled boolean:=(payload->>'enabled')::boolean; r app_role:=(payload->>'role')::app_role;
begin
 if u is null or action_name is null or jsonb_typeof(payload) is distinct from 'object' then raise exception 'FORBIDDEN'; end if;
 if not shop_admin.assurance_ok() then raise exception 'MFA_REQUIRED'; end if;
 if action_name in ('account','membership','branch_role') then
   if not platform and action_name<>'branch_role' then raise exception 'FORBIDDEN'; end if;
   perform pg_advisory_xact_lock(hashtext('shop_admin.owners'));
   protected_shops:=shop_admin.owned_shops(who);
 end if;
 if action_name='accept' then
   select * into inv from shop_admin.invitations where id=(payload->>'invite')::uuid and expires>now() for update;
   if not found then raise exception 'INVITATION_EXPIRED'; end if;
   select lower(email) into account_email from auth.users a where a.id=u and (to_jsonb(a)->>'email_confirmed_at') is not null;
   if account_email is distinct from inv.email or exists(select from profiles where id=u and not is_active) then raise exception 'FORBIDDEN'; end if;
   s:=inv.shop_id;
   select tenant_id into t from shops where id=s;
   if exists(select from shop_admin.members where user_id=u and tenant_id=t and suspended)
     or exists(select from shop_admin.assignments where shop_id=s and user_id=u)
     then raise exception 'MEMBERSHIP_CONFLICT'; end if;
   if not exists(select from profiles where id=u) then
     insert into profiles(id,shop_id,email) values(u,s,account_email);
     insert into user_roles(user_id,shop_id,role) values(u,s,inv.role);
   end if;
   insert into shop_admin.members(tenant_id,user_id,default_role) values(t,u,inv.role) on conflict do nothing;
   insert into shop_admin.assignments values(t,s,u,inv.role,false) on conflict do nothing;
   delete from shop_admin.invitations where id=inv.id;
 elsif action_name='local_branch' then
   if exists(select from labor_entries where user_id=u and stopped_at is null) then raise exception 'LABOR_RUNNING'; end if;
   if not has_permission('staff.manage') or workspace_role() not in ('owner','mso_admin','app_manager') or
    coalesce(length(nm),0) not between 2 and 100 or shop_admin.header('x-support-id') is not null then raise exception 'FORBIDDEN'; end if;
   if shop_admin.features(current_shop_id())->>'branches'='false' then raise exception 'MODULE_DISABLED'; end if;
   select tenant_id into strict t from shops where id=current_shop_id();
   insert into shops(name,tenant_id,subdomain) values(nm,t,'shop-'||gen_random_uuid()) returning id into s;
   perform seed_shop(s,false);
   if not platform then insert into shop_admin.assignments(tenant_id,shop_id,user_id) values(t,s,u); end if;
   insert into branch_access(shop_id,user_id) values(s,u) on conflict do nothing;
   result:=jsonb_build_object('shop',s);
 elsif action_name in ('account','membership') then
   result:=shop_admin.admin_change(action_name,payload);
   perform shop_admin.verify_owners(protected_shops);
   return result;
 elsif action_name='branch_role' then
   if s is distinct from current_shop_id() or not has_permission('staff.manage') or workspace_role() not in ('owner','mso_admin','app_manager')
      or who=u or r not in ('advisor','technician','parts_specialist','owner') or exists(select from user_roles where user_id=who and role='app_manager') then raise exception 'FORBIDDEN'; end if;
   insert into shop_admin.assignments(tenant_id,shop_id,user_id,role_override)
    select h.tenant_id,s,who,r from shops h where h.id=s and shop_admin.member_role(who,s) is not null
    on conflict(shop_id,user_id) do update set role_override=excluded.role_override;
   if not found then raise exception 'NOT_FOUND'; end if;
   perform shop_admin.verify_owners(protected_shops);
 elsif action_name in ('override','remember') then
   if action_name='override' then
    if k is null or r is null then raise exception 'VALIDATION_FAILED'; end if;
    lock table shop_admin.exceptions in share row exclusive mode;
    if not platform and exists(select from shop_admin.exceptions e where e.shop_id=s and e.role=r and e.permission=k and e.subject is not distinct from who and not e.delegated) then raise exception 'FORBIDDEN'; end if;
   end if;
   return shop_admin.admin_change(action_name,payload);
 elsif not platform then raise exception 'FORBIDDEN';
 elsif action_name='activity' then
   -- Accept only resource names and outcomes, never query strings or customer content.
   return shop_admin.admin_change(action_name,jsonb_build_object('visit',(payload->>'visit')::uuid,
    'resource',left(payload->>'resource',64),'operation',left(payload->>'operation',20),'status',left(payload->>'status',8)));
 elsif action_name='cancel_invite' then
   delete from shop_admin.invitations where id=(payload->>'invite')::uuid returning shop_id into strict s;
 elsif action_name='update_shop' then
   if coalesce(length(nm),0) not between 2 and 100 or coalesce(payload->>'currency','') !~ '^[A-Z]{3}$' or not exists(select from pg_timezone_names where name=payload->>'timezone') then raise exception 'VALIDATION_FAILED'; end if;
   update shops set name=nm,timezone=payload->>'timezone',currency_code=payload->>'currency' where id=s;
   if not found then raise exception 'NOT_FOUND'; end if;
 elsif action_name='invite' then
   account_email:=lower(trim(payload->>'email'));
   if account_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then raise exception 'VALIDATION_FAILED'; end if;
   insert into shop_admin.invitations(shop_id,email,role) values(s,account_email,r)
   on conflict(shop_id,email) do update set role=excluded.role,id=excluded.id,expires=excluded.expires returning id into inv.id;
   result:=jsonb_build_object('id',inv.id);
 elsif action_name='accounts' then
   for who in select jsonb_array_elements_text(payload->'users')::uuid order by 1 loop
     perform public.admin_change('account',jsonb_build_object('user',who,'enabled',enabled));
   end loop;
   return result;
 elsif action_name='settings' then
   if jsonb_typeof(v) is distinct from 'object' or k is null then raise exception 'VALIDATION_FAILED'; end if;
   if k='Security' and v->>'requireMfa'='true' and coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal','aal1')<>'aal2' then raise exception 'VERIFY_MFA_FIRST'; end if;
   if k='Security' and (coalesce((v->>'idleMinutes')::int,0) not between 1 and 1440 or jsonb_typeof(v->'requireMfa') is distinct from 'boolean') then raise exception 'VALIDATION_FAILED'; end if;
   if k='Audit' and coalesce((v->>'retentionDays')::int,0) not between 1 and 3650 then raise exception 'VALIDATION_FAILED'; end if;
   if k in ('General','Organizations') and not exists(select from pg_timezone_names where name=v->>'timezone') then raise exception 'INVALID_TIMEZONE'; end if;
   if k='Organizations' and (coalesce(v->>'currency','') !~ '^[A-Z]{3}$' or coalesce(v->>'country','') !~ '^[A-Z]{2}$') then raise exception 'VALIDATION_FAILED'; end if;
   if k='Financial' then
     if v->>'currency' !~ '^[A-Z]{3}$' or jsonb_typeof((v->>'rates')::jsonb) is distinct from 'object'
     or exists(select from jsonb_each((v->>'rates')::jsonb) x where x.key !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}:[A-Z]{3}:[A-Z]{3}$'
       or jsonb_typeof(x.value)<>'number' or x.value::text::numeric<=0) then raise exception 'VALIDATION_FAILED'; end if;
   end if;
   if k='Features' or k like 'Features/%' then
     if k<>'Features' then select id into strict t from tenants where id=split_part(k,'/',2)::uuid; end if;
     if exists(select from jsonb_each(v) x where x.key not in ('scheduling','inspections','bays','parts','labor','billing','messaging','portal','reports','branches') or jsonb_typeof(x.value)<>'boolean') then raise exception 'VALIDATION_FAILED'; end if;
     if v->>'inspections'='false' and exists(select from shops h where (t is null or h.tenant_id=t) and h.feature_flags->>'require_dvi'='true') then raise exception 'INSPECTION_REQUIRED'; end if;
     insert into shop_admin.settings values(k,v) on conflict(category) do update set value=excluded.value;
   else return shop_admin.admin_change(action_name,payload); end if;
 else
   if action_name='publish' then
     lock table shop_admin.revisions in exclusive mode;
     lock table shop_admin.exceptions in share row exclusive mode;
     if exists(select from shop_admin.exceptions e where e.delegated and not ((v->'delegation') ? e.permission))
       and (enabled is null or payload->'reviewed' is distinct from (select coalesce(jsonb_agg(to_jsonb(e) order by e.shop_id,e.role,e.permission,e.subject),'[]') from shop_admin.exceptions e where e.delegated and not ((v->'delegation') ? e.permission))) then raise exception 'REVIEW_REQUIRED'; end if;
     if payload->'impact' is distinct from public.admin_read(case when enabled then 'impact' else 'impact_revoke' end) then raise exception 'STALE_PREVIEW'; end if;
     payload:=payload-'impact'-'reviewed';
   elsif action_name='draft' then
     if exists(select from jsonb_array_elements_text(v->'delegation') x where x='roles.manage' or not exists(select from app_role_permissions p where p.permission=x))
     or (v->'roles') ? 'app_manager' or exists(select from jsonb_each(v->'roles') x where x.value ? 'roles.manage') then raise exception 'FORBIDDEN'; end if;
   elsif action_name='extend' and exists(select from shop_admin.settings where category='Support' and value->>'extensions'='false') then raise exception 'EXTENSIONS_DISABLED';
   end if;
   return shop_admin.admin_change(action_name,payload);
 end if;
 insert into shop_admin.events(shop_id,action,details) values(s,action_name,payload-'invite'-'value');
 return result;
end $$;
revoke all on function public.admin_read(text,uuid),public.admin_change(text,jsonb) from public,anon;
grant execute on function public.admin_read(text,uuid),public.admin_change(text,jsonb) to authenticated;

create or replace function public.available_branches() returns jsonb language sql stable security definer set search_path='' as $$
 select public.my_workspaces()->'shops'
$$;

-- Keep a staff suspension local to the selected branch, including all-branches members.
create or replace function public.set_staff_active(p_user_id uuid,p_active boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare s uuid:=require_permission('staff.manage'); protected_shops uuid[];
begin
 perform pg_advisory_xact_lock(hashtext('shop_admin.owners'));
 protected_shops:=shop_admin.owned_shops(p_user_id);
 if auth.uid()=p_user_id or workspace_role() not in ('app_manager','owner','mso_admin')
  or exists(select from user_roles where user_id=p_user_id and role='app_manager') then raise exception 'FORBIDDEN'; end if;
 insert into shop_admin.assignments(tenant_id,shop_id,user_id,suspended)
 select h.tenant_id,s,p_user_id,not p_active from shops h
 join shop_admin.members m on m.tenant_id=h.tenant_id and m.user_id=p_user_id
 where h.id=s and (m.all_branches or exists(select from shop_admin.assignments where user_id=p_user_id and shop_id=s))
 on conflict(shop_id,user_id) do update set suspended=excluded.suspended;
 if not found then raise exception 'NOT_FOUND'; end if;
 perform shop_admin.verify_owners(protected_shops);
 insert into shop_admin.events(shop_id,action,details) values(s,'branch_access',jsonb_build_object('user',p_user_id,'active',p_active));
end $$;

-- New activity is guarded even for direct API clients. Existing records are retained.
create function shop_admin.guard_module() returns trigger language plpgsql security definer set search_path='' as $$
declare flags jsonb:=shop_admin.features(new.shop_id);
begin
 if flags->>tg_argv[0]='false' then
  if tg_table_name='appointments' and tg_op='UPDATE' and (to_jsonb(new)-'state'-'note'-'repair_order_id')=(to_jsonb(old)-'state'-'note'-'repair_order_id')
    and new.state in ('arrived','completed','cancelled','no_show') then return new; end if;
  raise exception 'MODULE_DISABLED' using detail='New activity is disabled for '||tg_argv[0];
 end if;
 return new;
end $$;
create trigger module_scheduling before insert or update on public.appointments for each row execute function shop_admin.guard_module('scheduling');
create trigger module_inspection before insert on public.dvi_inspections for each row execute function shop_admin.guard_module('inspections');
create trigger module_parts before insert on public.part_requests for each row execute function shop_admin.guard_module('parts');
create trigger module_labor before insert on public.labor_entries for each row execute function shop_admin.guard_module('labor');
create trigger module_billing before insert on public.invoices for each row execute function shop_admin.guard_module('billing');
create trigger module_messaging before insert on public.messages for each row execute function shop_admin.guard_module('messaging');

create function shop_admin.support_write() returns trigger language plpgsql security definer set search_path='' as $$
declare visit uuid:=shop_admin.header('x-support-id'); record_data jsonb; s uuid;
begin
 if visit is null then return null; end if;
 record_data:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
 s:=coalesce((record_data->>'shop_id')::uuid,(record_data->>'id')::uuid);
 if s is distinct from public.current_shop_id() then raise exception 'FORBIDDEN'; end if;
 insert into shop_admin.events(shop_id,action,details) values(s,'support_write',jsonb_build_object('visit',visit,'table',tg_table_name,'operation',tg_op,'id',record_data->>'id'));
 return null;
end $$;
do $$ declare tbl text; begin
 for tbl in select distinct table_name from information_schema.columns where table_schema='public'
 and column_name='shop_id' and table_name not in ('profiles','user_roles','branch_access','audit_events')
 and exists(select from pg_class c where c.relnamespace='public'::regnamespace and c.relname=table_name and c.relkind='r')
 loop
 execute format('create trigger support_activity after insert or update or delete on public.%I for each row execute function shop_admin.support_write()',tbl);
 end loop;
end $$;

-- A new branch must not silently consume the defaults of an unrelated tenant.
create function shop_admin.shop_defaults() returns trigger language plpgsql security definer set search_path='' as $$
declare defaults jsonb;
begin
 select value into defaults from shop_admin.settings where category='Organizations';
 if defaults is not null then
   new.timezone:=coalesce(nullif(defaults->>'timezone',''),new.timezone);
   new.currency_code:=coalesce(nullif(defaults->>'currency',''),new.currency_code);
   new.country_code:=coalesce(nullif(defaults->>'country',''),new.country_code);
 end if;
 return new;
end $$;
create trigger admin_shop_defaults before insert on public.shops for each row execute function shop_admin.shop_defaults();

create function shop_admin.prevent_new_portal() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.access_token_hash is not null and new.access_token_hash is distinct from old.access_token_hash
  and shop_admin.features(new.shop_id)->>'portal'='false' then raise exception 'MODULE_DISABLED'; end if;
 return new;
end $$;
create trigger module_portal before update of access_token_hash on public.dvi_inspections for each row execute function shop_admin.prevent_new_portal();
create function shop_admin.guard_bay() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.bay_id is not null and new.bay_id is distinct from old.bay_id and shop_admin.features(new.shop_id)->>'bays'='false'
 then raise exception 'MODULE_DISABLED'; end if;
 return new;
end $$;
create trigger module_bay before update of bay_id on public.repair_orders for each row execute function shop_admin.guard_bay();

-- Apply global message delivery policy on the actual write, including privileged workers.
create function shop_admin.guard_delivery() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select from shop_admin.settings where category='Communication' and value->>new.channel='false')
 then raise exception 'DELIVERY_DISABLED'; end if;
 return new;
end $$;
create trigger communication_guard before insert on public.messages for each row execute function shop_admin.guard_delivery();

-- Snapshot the prior settings value. Configuration contains no provider secrets.
create function shop_admin.setting_event() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into shop_admin.events(action,details) values('configuration',jsonb_build_object('category',new.category,'before',old.value,'after',new.value));
 return null;
end $$;
create trigger settings_revision after insert or update on shop_admin.settings for each row execute function shop_admin.setting_event();

-- Retire shared-profile switching and the direct, unreviewed publishing RPC.
-- The versioned publisher calls the existing guarded setter as its owner.
revoke execute on function public.set_role_permissions(public.app_role,text[]),public.manage_branch(text,uuid) from public,anon,authenticated;

-- Context resolution kept separate from policy eligibility.
create or replace function shop_admin.resolve_shop() returns uuid language plpgsql stable security definer set search_path='' as $$
declare home uuid; s uuid:=shop_admin.header('x-shop-id'); v uuid:=shop_admin.header('x-support-id');
begin
 select shop_id into home from public.profiles where id=auth.uid() and is_active;
 if home is null then return null; end if;
 s:=coalesce(s,home);
 if v is not null then
   if shop_admin.manager() and exists(select from shop_admin.visits where id=v and actor=auth.uid()
   and login=shop_admin.login() and shop_id=s and ended is null and expires>statement_timestamp()) then return s; end if;
   return null;
 end if;
 if shop_admin.manager() and (s=home or exists(select from public.branch_access where shop_id=s and user_id=auth.uid())) then return s; end if;
 if shop_admin.member_role(auth.uid(),s) is not null then return s; end if;
 return null;
end $$;
revoke all on function shop_admin.resolve_shop() from public,anon,authenticated;
create or replace function public.current_shop_id() returns uuid language sql stable security definer set search_path='' as $$
 select case when shop_admin.assurance_ok() and (shop_admin.manager() or not exists(select from shop_admin.settings where category='Maintenance' and value->>'enabled'='true'))
 then shop_admin.resolve_shop() end
$$;
revoke all on function public.current_shop_id() from public,anon;
grant execute on function public.current_shop_id() to authenticated,service_role;

CREATE OR REPLACE FUNCTION public.operations_report(p_all_branches boolean DEFAULT false,p_days int DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE s uuid:=require_permission('reports.shop'); allowed uuid[]; since timestamptz:=now()-make_interval(days=>least(greatest(p_days,1),365)); result jsonb;
BEGIN
 IF shop_admin.features(s)->>'reports'='false' THEN RAISE EXCEPTION 'MODULE_DISABLED'; END IF;
 IF p_all_branches THEN
 PERFORM require_permission('reports.mso');
 SELECT array_agg(h.id) INTO allowed FROM shops h WHERE h.tenant_id=(SELECT tenant_id FROM shops WHERE id=s)
   AND shop_admin.features(h.id)->>'reports' IS DISTINCT FROM 'false'
   AND (h.id=s OR (shop_admin.header('x-support-id') IS NULL AND EXISTS(
     SELECT FROM shop_admin.effective(auth.uid(),h.id,shop_admin.member_role(auth.uid(),h.id)) e WHERE e.permission='reports.shop' AND e.enabled)));
 ELSE allowed:=ARRAY[s]; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,'currency',b.currency_code,
 'active',(SELECT count(*) FROM repair_orders WHERE shop_id=b.id AND NOT is_archived AND current_status_id NOT IN (SELECT id FROM status_pipelines WHERE is_terminal)),
 'overdue',(SELECT count(*) FROM repair_orders r JOIN status_pipelines st ON st.id=r.current_status_id WHERE r.shop_id=b.id AND NOT r.is_archived AND NOT st.is_terminal AND eta_due_at<now()),
 'avgCycleHours',(SELECT round(avg(extract(epoch FROM (r.status_updated_at-r.created_at))/3600)::numeric,1) FROM repair_orders r JOIN status_pipelines st ON st.id=r.current_status_id WHERE r.shop_id=b.id AND st.is_terminal AND r.status_updated_at>=since),
 'published',(SELECT count(*) FROM dvi_inspections WHERE shop_id=b.id AND sent_at>=since),
 'decided',(SELECT count(*) FROM dvi_inspections WHERE shop_id=b.id AND sent_at>=since AND customer_authorized_at IS NOT NULL),
 'recommendedItems',(SELECT count(*) FROM dvi_items i JOIN dvi_inspections di ON di.id=i.dvi_id WHERE di.shop_id=b.id AND di.sent_at>=since AND i.condition<>'green'),
 'approvedItems',(SELECT count(*) FROM dvi_items i JOIN dvi_inspections di ON di.id=i.dvi_id WHERE di.shop_id=b.id AND di.sent_at>=since AND i.customer_approved=true),
 'approvedCents',(SELECT coalesce(sum(round(i.estimated_cost*100)),0) FROM dvi_items i JOIN dvi_inspections d ON d.id=i.dvi_id WHERE d.shop_id=b.id AND d.customer_authorized_at>=since AND i.customer_approved=true AND d.version=(SELECT max(version) FROM dvi_inspections WHERE repair_order_id=d.repair_order_id)),
 'bays',(SELECT count(*) FROM bays WHERE shop_id=b.id),
 'occupiedBays',(SELECT count(DISTINCT bay_id) FROM repair_orders r JOIN status_pipelines st ON st.id=r.current_status_id WHERE r.shop_id=b.id AND NOT r.is_archived AND NOT st.is_terminal),
 'laborHours',(SELECT round((coalesce(sum(extract(epoch FROM (coalesce(stopped_at,now())-greatest(started_at,since)))),0)/3600)::numeric,1) FROM labor_entries WHERE shop_id=b.id AND coalesce(stopped_at,now())>=since),
 'invoicedCents',(SELECT coalesce(sum(total_cents),0) FROM invoices WHERE shop_id=b.id AND state='issued' AND created_at>=since),
 'netPaymentsCents',(SELECT coalesce(sum(CASE WHEN kind='payment' THEN amount_cents ELSE -amount_cents END),0) FROM payment_records WHERE shop_id=b.id AND created_at>=since),
 'workload',(SELECT coalesce(jsonb_agg(x),'[]') FROM (SELECT p.id,concat_ws(' ',p.first_name,p.last_name) AS name,count(r.id) AS orders,(SELECT round((coalesce(sum(extract(epoch FROM (coalesce(le.stopped_at,now())-greatest(le.started_at,since)))),0)/3600)::numeric,1) FROM labor_entries le WHERE le.user_id=p.id AND le.shop_id=b.id AND coalesce(le.stopped_at,now())>=since) AS "laborHours" FROM profiles p LEFT JOIN repair_orders r ON r.assigned_technician_id=p.id AND NOT r.is_archived AND r.current_status_id NOT IN (SELECT id FROM status_pipelines WHERE is_terminal) WHERE p.shop_id=b.id AND p.is_active GROUP BY p.id HAVING count(r.id)>0 OR EXISTS(SELECT 1 FROM labor_entries le WHERE le.user_id=p.id AND le.shop_id=b.id AND coalesce(le.stopped_at,now())>=since)) x)
 ) ORDER BY b.name),'[]') INTO result FROM shops b WHERE b.id=ANY(allowed);
 RETURN result;
END $$;
