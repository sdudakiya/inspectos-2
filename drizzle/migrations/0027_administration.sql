-- Private state is accessed only through authenticated, scoped functions.
create schema shop_admin;
revoke all on schema shop_admin from public, anon, authenticated;
create table shop_admin.members (
  tenant_id uuid references public.tenants on delete cascade,
  user_id uuid references public.profiles on delete cascade,
  default_role public.app_role not null check(default_role <> 'app_manager'),
  all_branches boolean not null default false,
  suspended boolean not null default false,
  primary key(tenant_id,user_id)
);
alter table public.shops add unique(tenant_id,id);
create table shop_admin.assignments (
  tenant_id uuid not null, shop_id uuid not null, user_id uuid not null,
  role_override public.app_role check(role_override <> 'app_manager'),
  suspended boolean not null default false,
  primary key(shop_id,user_id),
  foreign key(tenant_id,shop_id) references public.shops(tenant_id,id) on delete cascade,
  foreign key(tenant_id,user_id) references shop_admin.members on delete cascade
);
create table shop_admin.visits (
  id uuid primary key default gen_random_uuid(), shop_id uuid not null references public.shops,
  actor uuid not null references public.profiles, login text not null,
  reason text not null check(length(trim(reason)) between 3 and 500),
  started timestamptz not null default now(), expires timestamptz not null, ended timestamptz
);
create table shop_admin.events (
  id bigint generated always as identity primary key, recorded timestamptz default now(),
  actor uuid default auth.uid(), shop_id uuid references public.shops,
  action text not null, details jsonb not null default '{}'
);
create table shop_admin.settings(category text primary key, value jsonb not null);
create table shop_admin.exceptions (
  shop_id uuid references public.shops on delete cascade, role public.app_role not null,
  permission text not null, subject uuid references public.profiles on delete cascade,
  enabled boolean not null, delegated boolean not null, actor uuid not null,
  foreign key(role,permission) references public.app_role_permissions,
  check(role <> 'app_manager' and permission <> 'roles.manage'),
  unique nulls not distinct(shop_id,role,permission,subject)
);
create table shop_admin.delegation(permission text primary key check(permission <> 'roles.manage'));
create table shop_admin.revisions(
  id bigint generated always as identity primary key, actor uuid default auth.uid(),
  created timestamptz default now(), reason text not null, rules jsonb not null
);
create table shop_admin.drafts(
  actor uuid primary key default auth.uid(), base bigint not null,
  rules jsonb not null, updated timestamptz default now()
);
create table shop_admin.invitations(
  id uuid primary key default gen_random_uuid(), shop_id uuid not null references public.shops,
  email text not null, role public.app_role not null check(role <> 'app_manager'),
  expires timestamptz not null default now()+interval '7 days', unique(shop_id,email)
);
create table shop_admin.preferences(user_id uuid primary key references public.profiles on delete cascade,
 shop_id uuid references public.shops on delete cascade);
do $$ declare t text;
begin
 for t in select tablename from pg_tables where schemaname='shop_admin' loop
 execute format('alter table shop_admin.%I enable row level security',t);
 execute format('revoke all on shop_admin.%I from public,anon,authenticated',t);
 end loop;
end $$;

-- Preserve the legacy home assignment for older clients. No implicit future locations.
create function shop_admin.sync_home() returns trigger language plpgsql security definer set search_path='' as $$
declare t uuid;
begin
 select tenant_id into t from public.shops where id=new.shop_id;
 if new.role <> 'app_manager' then
   insert into shop_admin.members(tenant_id,user_id,default_role) values(t,new.user_id,new.role)
    on conflict(tenant_id,user_id) do update set default_role=excluded.default_role;
   insert into shop_admin.assignments(tenant_id,shop_id,user_id) values(t,new.shop_id,new.user_id)
    on conflict do nothing;
 end if;
 return new;
end $$;
insert into shop_admin.members(tenant_id,user_id,default_role)
 select s.tenant_id,u.user_id,u.role from public.user_roles u join public.shops s on s.id=u.shop_id
 where u.role <> 'app_manager';
insert into shop_admin.assignments(tenant_id,shop_id,user_id)
 select m.tenant_id,s.id,m.user_id from shop_admin.members m join public.shops s using(tenant_id)
 join public.user_roles u on u.user_id=m.user_id
 where s.id=u.shop_id or exists(select from public.branch_access a where a.shop_id=s.id and a.user_id=m.user_id);
create trigger sync_home after insert or update on public.user_roles for each row execute function shop_admin.sync_home();

create function shop_admin.manager() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.user_roles r join public.profiles p on p.id=r.user_id
 where r.user_id=auth.uid() and r.role='app_manager' and p.is_active)
$$;
create function shop_admin.login() returns text language sql stable set search_path='' as $$
 select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id',auth.uid()::text)
$$;
create function shop_admin.header(k text) returns uuid language sql stable set search_path='' as $$
 select nullif(nullif(current_setting('request.headers',true),'')::jsonb->>k,'')::uuid
$$;
create function shop_admin.member_role(u uuid,s uuid) returns public.app_role language sql stable security definer set search_path='' as $$
 select coalesce(a.role_override,m.default_role) from shop_admin.members m
 join public.shops h on h.tenant_id=m.tenant_id and h.id=s
 join public.profiles p on p.id=m.user_id and p.is_active
 left join shop_admin.assignments a on a.shop_id=s and a.user_id=m.user_id
 where m.user_id=u and not m.suspended and (m.all_branches or a.user_id is not null)
 and not coalesce(a.suspended,false)
$$;
create or replace function public.current_shop_id() returns uuid language plpgsql stable security definer set search_path='' as $$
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
create function public.workspace_role() returns public.app_role language sql stable security definer set search_path='' as $$
 select case when public.current_shop_id() is null then null when shop_admin.manager() then 'app_manager'::public.app_role
 else shop_admin.member_role(auth.uid(),public.current_shop_id()) end
$$;
create function shop_admin.effective(u uuid,s uuid,r public.app_role) returns table(permission text,enabled boolean,source text)
language sql stable security definer set search_path='' as $$
 select p.permission,case when p.permission='roles.manage' then r='app_manager' else coalesce(i.enabled,b.enabled,p.enabled) end,
 case when i.enabled is not null then 'Individual' when b.enabled is not null then 'Shop' else 'Global' end
 from public.app_role_permissions p left join shop_admin.exceptions b on b.shop_id=s and b.role=r and b.subject is null and b.permission=p.permission
 left join shop_admin.exceptions i on i.shop_id=s and i.role=r and i.subject=u and i.permission=p.permission
 where p.role=r
$$;
create or replace function public.my_permissions() returns text[] language sql stable security definer set search_path='' as $$
 select array(select permission from shop_admin.effective(auth.uid(),public.current_shop_id(),public.workspace_role()) where enabled)
$$;
create or replace function public.has_permission(_perm text) returns boolean language sql stable security definer set search_path='' as $$
 select _perm=any(public.my_permissions())
$$;
create function shop_admin.rules() returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('roles',(select jsonb_object_agg(role,perms) from (
 select role,jsonb_agg(permission order by permission) filter(where enabled) perms from public.app_role_permissions
 where role<>'app_manager' and permission<>'roles.manage' group by role) q),
 'delegation',array(select permission from shop_admin.delegation order by permission))
$$;
insert into shop_admin.revisions(reason,rules) values('Existing global roles',shop_admin.rules());

create function public.my_workspaces() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('manager',shop_admin.manager(),'shops',coalesce((select jsonb_agg(jsonb_build_object(
 'id',h.id,'name',h.name,'organization',t.name,'role',shop_admin.member_role(auth.uid(),h.id),
 'last',h.id=(select shop_id from shop_admin.preferences where user_id=auth.uid())) order by t.name,h.name)
 from public.shops h join public.tenants t on t.id=h.tenant_id
 where shop_admin.member_role(auth.uid(),h.id) is not null or (shop_admin.manager() and
 (exists(select from public.profiles where id=auth.uid() and shop_id=h.id) or exists(select from public.branch_access where user_id=auth.uid() and shop_id=h.id)))),'[]'::jsonb))
$$;

create function public.admin_read(section text, target uuid default null) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare m boolean:=shop_admin.manager(); s uuid:=coalesce(target,current_shop_id()); result jsonb;
begin
 if auth.uid() is null then raise exception 'FORBIDDEN'; end if;
 if section='visit' then
   select to_jsonb(v) into result from shop_admin.visits v where v.actor=auth.uid() and v.id=target and m
   and v.login=shop_admin.login() and v.ended is null and v.expires>statement_timestamp();
   return result;
 end if;
 if not m and (s is distinct from current_shop_id() or s is null or workspace_role() not in ('owner','mso_admin') or not has_permission('staff.manage')) then raise exception 'FORBIDDEN'; end if;
 if section='access' then
  return jsonb_build_object('rules',shop_admin.rules(),
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'email',p.email,'role',shop_admin.member_role(p.id,s)))
      from profiles p where shop_admin.member_role(p.id,s) is not null),'[]'),
    'exceptions',coalesce((select jsonb_agg(e) from shop_admin.exceptions e where shop_id=s),'[]'));
 elsif section='history' then
   select jsonb_agg(q) into result from (select v.started,v.expires,v.ended,v.reason,p.email as administrator,
    (select count(*) from shop_admin.events e where e.details->>'visit'=v.id::text) activity
    from shop_admin.visits v join profiles p on p.id=v.actor where v.shop_id=s order by started desc) q;
   return coalesce(result,'[]');
 end if;
 if not m then raise exception 'FORBIDDEN'; end if;
 case section
 when 'overview' then
  return jsonb_build_object('organizations',(select count(*) from tenants),'shops',(select count(*) from shops),
  'users',(select count(*) from profiles where is_active),'drafts',(select count(*) from shop_admin.drafts),
  'sessions',(select count(*) from shop_admin.visits where ended is null and expires>now()),
  'invitations',(select count(*) from shop_admin.invitations where expires>now()));
 when 'organizations' then select jsonb_agg(q) into result from (select t.id,t.name,t.created_at,count(h.id) branches from tenants t left join shops h on h.tenant_id=t.id group by t.id order by t.name) q;
 when 'shops' then select jsonb_agg(q) into result from (select h.id,h.name,t.name organization,h.tenant_id,h.currency_code,h.timezone,h.setup_completed_at,h.created_at from shops h join tenants t on t.id=h.tenant_id order by h.name) q;
 when 'users' then select jsonb_agg(q) into result from (select p.id,p.email,concat_ws(' ',p.first_name,p.last_name) as name,p.is_active,r.role,p.shop_id,p.created_at from profiles p join user_roles r on r.user_id=p.id order by p.email) q;
 when 'memberships' then select jsonb_agg(q) into result from (select h.name,h.id shop_id,h.tenant_id,m.default_role,m.all_branches,m.suspended organization_suspended,a.role_override,a.suspended branch_suspended,a.user_id is not null assigned from shop_admin.members m join shops h using(tenant_id) left join shop_admin.assignments a on a.user_id=m.user_id and a.shop_id=h.id where m.user_id=target order by h.name) q;
 when 'support' then select jsonb_agg(q) into result from (select v.*,h.name,p.email from shop_admin.visits v join shops h on h.id=v.shop_id join profiles p on p.id=v.actor order by started desc limit 500) q;
 when 'audit' then select jsonb_agg(q) into result from (select e.*,p.email,h.name from shop_admin.events e left join profiles p on p.id=e.actor left join shops h on h.id=e.shop_id order by e.id desc limit 1000) q;
 when 'settings' then return coalesce((select jsonb_object_agg(category,value) from shop_admin.settings),'{}');
 when 'permissions' then return jsonb_build_object('rules',shop_admin.rules(),'base',(select max(id) from shop_admin.revisions),
 'draft',(select to_jsonb(d) from shop_admin.drafts d where actor=auth.uid()),
 'versions',(select jsonb_agg(v order by id desc) from shop_admin.revisions v),
 'exceptions',coalesce((select jsonb_agg(e) from shop_admin.exceptions e),'[]'));
 when 'analytics' then select jsonb_agg(q) into result from (select h.id,h.name,h.created_at,h.currency_code,
 (select count(*) from repair_orders where shop_id=h.id) orders,
 (select count(*) from profiles p where shop_admin.member_role(p.id,h.id) is not null) staff,
 (select count(*) from dvi_inspections where shop_id=h.id) inspections,
 (select coalesce(sum(extract(epoch from stopped_at-started_at)/3600),0) from labor_entries where shop_id=h.id) hours,
 (select jsonb_agg(l) from (select p.email,round(sum(extract(epoch from x.stopped_at-x.started_at)/3600),2) hours,count(distinct x.repair_order_id) orders from labor_entries x join profiles p on p.id=x.user_id where x.shop_id=h.id group by p.email) l) technicians,
 (select jsonb_agg(f) from (
 select i.currency,i.created_at::date AS transaction_day,sum(i.total_cents) invoiced,0 paid from invoices i where i.shop_id=h.id and i.state not in ('void','voided','draft') group by 1,2
 union all select i.currency,x.created_at::date,0,sum(case when x.kind='refund' then -x.amount_cents else x.amount_cents end)
 from payment_records x join invoices i on i.id=x.invoice_id where x.shop_id=h.id group by 1,2) f) financials
 from shops h order by h.name) q;
 else raise exception 'VALIDATION_FAILED';
 end case;
 return coalesce(result,'[]');
end $$;

create function public.admin_change(action_name text, payload jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 u uuid:=auth.uid(); m boolean:=shop_admin.manager(); s uuid:=(payload->>'shop')::uuid;
 who uuid:=(payload->>'user')::uuid; t uuid; r app_role:=(payload->>'role')::app_role;
 k text:=payload->>'key'; reason text:=trim(payload->>'reason'); v uuid; data jsonb:=payload->'value';
 result jsonb:='{}'; d shop_admin.drafts; nm text:=trim(payload->>'name'); flag boolean:=(payload->>'enabled')::boolean;
begin
 if u is null or payload is null then raise exception 'FORBIDDEN'; end if;
 select tenant_id into t from shops where id=s;
 if action_name='remember' then
   if not exists(select from jsonb_array_elements(my_workspaces()->'shops') x where x->>'id'=s::text) then raise exception 'FORBIDDEN'; end if;
   insert into shop_admin.preferences values(u,s) on conflict(user_id) do update set shop_id=s;
   return result;
 elsif action_name='override' then
   if s is null or r is null or r='app_manager' or k='roles.manage' or (who is not null and shop_admin.member_role(who,s) is distinct from r) then raise exception 'FORBIDDEN'; end if;
   if not m and (s is distinct from current_shop_id() or not has_permission('staff.manage') or workspace_role() not in ('owner','mso_admin')
     or r in ('owner','mso_admin') or who=u or not exists(select from shop_admin.delegation where permission=k)
     or exists(select from shop_admin.exceptions e where e.shop_id=s and e.role=r and e.permission=k and e.subject is not distinct from who and not e.delegated)) then raise exception 'FORBIDDEN'; end if;
   delete from shop_admin.exceptions e where e.shop_id=s and e.role=r and e.permission=k and e.subject is not distinct from who;
   if flag is not null then insert into shop_admin.exceptions values(s,r,k,who,flag,not m,u); end if;
 elsif not m then raise exception 'FORBIDDEN';
 elsif action_name='start' then
   insert into shop_admin.visits(shop_id,actor,login,reason,expires) values(s,u,shop_admin.login(),reason,now()+make_interval(mins=>coalesce((select (value->>'minutes')::int from shop_admin.settings where category='Support'),30))) returning id into v;
   result:=jsonb_build_object('id',v);
 elsif action_name in ('extend','exit','activity') then
   select id,shop_id into v,s from shop_admin.visits where actor=u and login=shop_admin.login() and id=(payload->>'visit')::uuid and ended is null and expires>clock_timestamp() for update;
   if not found then raise exception 'FORBIDDEN'; end if;
   if action_name='exit' then update shop_admin.visits set ended=now() where id=v;
   elsif action_name='extend' then update shop_admin.visits set expires=expires+interval '30 minutes' where id=v; end if;
 elsif action_name='organization' or action_name='branch' then
   if coalesce(length(nm),0) not between 2 and 100 then raise exception 'VALIDATION_FAILED'; end if;
   if action_name='organization' then insert into tenants(name) values(nm) returning id into t;
   else t:=(payload->>'organization')::uuid; end if;
   insert into shops(tenant_id,name,subdomain) values(t,nm,'shop-'||gen_random_uuid()) returning id into s;
   perform seed_shop(s,false);
   result:=jsonb_build_object('shop',s);
 elsif action_name='account' then
   update profiles set is_active=flag where id=who and id<>u and not exists(select from user_roles where user_id=who and role='app_manager');
   if not found then raise exception 'FORBIDDEN'; end if;
 elsif action_name='membership' then
   if who=u or r='app_manager' or exists(select from user_roles where user_id=who and role='app_manager') then raise exception 'FORBIDDEN'; end if;
   insert into shop_admin.members values(t,who,r,(payload->>'all')::boolean,(payload->>'suspended')::boolean)
    on conflict(tenant_id,user_id) do update set default_role=excluded.default_role,all_branches=excluded.all_branches,suspended=excluded.suspended;
   insert into shop_admin.assignments values(t,s,who,(payload->>'branchRole')::app_role,(payload->>'blocked')::boolean)
    on conflict(shop_id,user_id) do update set role_override=excluded.role_override,suspended=excluded.suspended;
 elsif action_name='settings' then
   if k not in ('General','Security','Organizations','Features','Communication','Financial','Support','Audit','Maintenance')
    or jsonb_typeof(data) is distinct from 'object' or (k='Support' and coalesce((data->>'minutes')::int,0) not between 5 and 240)
    then raise exception 'VALIDATION_FAILED'; end if;
   insert into shop_admin.settings values(k,data) on conflict(category) do update set value=excluded.value;
 elsif action_name='draft' then
   if jsonb_typeof(data->'roles') is distinct from 'object' or jsonb_typeof(data->'delegation') is distinct from 'array' then raise exception 'VALIDATION_FAILED'; end if;
   insert into shop_admin.drafts(actor,base,rules) values(u,(payload->>'base')::bigint,data)
    on conflict(actor) do update set base=excluded.base,rules=excluded.rules,updated=now();
 elsif action_name='publish' then
   lock table shop_admin.revisions in exclusive mode;
   select * into strict d from shop_admin.drafts where actor=u for update;
   if d.base<>(select max(id) from shop_admin.revisions) or d.rules is distinct from data then raise exception 'STALE_VERSION'; end if;
   if coalesce(length(reason),0)<3 then raise exception 'VALIDATION_FAILED'; end if;
   for r in select distinct role from app_role_permissions where role<>'app_manager' loop
    if jsonb_typeof(data->'roles'->r::text) is distinct from 'array' then raise exception 'VALIDATION_FAILED'; end if;
    perform set_role_permissions(r,array(select jsonb_array_elements_text(data->'roles'->r::text)));
   end loop;
   if exists(select from shop_admin.exceptions e where delegated and not ((data->'delegation') ? e.permission)) then
    if flag is null then raise exception 'REVIEW_REQUIRED'; end if;
    if flag then update shop_admin.exceptions e set delegated=false where delegated and not ((data->'delegation') ? e.permission);
    else delete from shop_admin.exceptions e where delegated and not ((data->'delegation') ? e.permission); end if;
   end if;
   delete from shop_admin.delegation;
   insert into shop_admin.delegation select jsonb_array_elements_text(data->'delegation');
   insert into shop_admin.revisions(reason,rules) values(reason,shop_admin.rules());
   delete from shop_admin.drafts where actor=u;
 else raise exception 'VALIDATION_FAILED'; end if;
 insert into shop_admin.events(shop_id,action,details) values(s,action_name,payload-'value');
 return result;
end $$;
revoke all on function public.admin_change(text,jsonb),public.admin_read(text,uuid),public.workspace_role(),public.my_workspaces() from public,anon;
grant execute on function public.admin_change(text,jsonb),public.admin_read(text,uuid),public.workspace_role(),public.my_workspaces() to authenticated;

