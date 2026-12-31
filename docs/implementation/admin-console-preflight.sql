-- Read only. Run after 0027 and before the coordinated 0028 upgrade.
select to_regclass('shop_admin.members') as memberships,
       to_regprocedure('public.admin_change(text,jsonb)') as change_rpc,
       to_regprocedure('shop_admin.admin_change(text,jsonb)') as moved_after_0028;

-- Each returned row needs reconciliation. Do not assume a missing assignment is a grant.
with expected as (
  select user_id,shop_id from public.user_roles where role <> 'app_manager'
  union
  select b.user_id,b.shop_id from public.branch_access b
  join public.user_roles r using(user_id) where r.role <> 'app_manager'
)
select e.user_id,e.shop_id,h.tenant_id,m.default_role,a.role_override,
       p.is_active,m.suspended as organization_suspended,a.suspended as branch_suspended
from expected e join public.shops h on h.id=e.shop_id
left join public.profiles p on p.id=e.user_id
left join shop_admin.members m on m.user_id=e.user_id and m.tenant_id=h.tenant_id
left join shop_admin.assignments a on a.shop_id=e.shop_id and a.user_id=e.user_id
where p.id is null or m.user_id is null or (a.shop_id is null and not m.all_branches)
   or (p.is_active and (m.suspended or a.suspended));

select r.user_id,r.shop_id,r.role,m.default_role,p.shop_id as profile_shop
from public.user_roles r join public.profiles p on p.id=r.user_id
join public.shops h on h.id=r.shop_id
left join shop_admin.members m on m.tenant_id=h.tenant_id and m.user_id=r.user_id
where r.role<>'app_manager' and (p.shop_id<>r.shop_id or m.default_role is distinct from r.role);

select (select count(*) from public.profiles where not is_active) inactive_accounts,
       (select count(*) from shop_admin.visits where ended is null and expires>now()) active_visits,
       (select count(*) from public.labor_entries where stopped_at is null) running_labor,
       (select count(*) from public.staff_invites) legacy_invitations,
       (select count(*) from shop_admin.invitations where expires>now()) pending_invitations;
