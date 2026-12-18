\set ON_ERROR_STOP on
begin;
create function pg_temp.check_console(ok boolean, label text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'FAIL: %',label; end if; end $$;
insert into auth.users(id,email,raw_user_meta_data) values
('11000000-0000-4000-8100-000000000001','console@example.invalid','{}'),
('12000000-0000-4000-8100-000000000002','staff@example.invalid','{}'),
('13000000-0000-4000-8100-000000000003','other@example.invalid','{}');
select grant_app_manager('11000000-0000-4000-8100-000000000001');
select shop_id home from profiles where id='12000000-0000-4000-8100-000000000002' \gset
select shop_id other from profiles where id='13000000-0000-4000-8100-000000000003' \gset
set local role authenticated;
set local request.jwt.claim.sub='11000000-0000-4000-8100-000000000001';
select admin_read(x) from unnest(array['organizations','users','analytics','performance','growth','usage','shops','settings','overview','support','audit','permissions','invitations','dependencies']) x;
select admin_change('settings','{"key":"Organizations","value":{"timezone":"UTC","currency":"USD","country":"US"}}');
select admin_change('organization','{"name":"Test network"}')->>'shop' network \gset
select admin_change('invite',jsonb_build_object('shop',:'network','role','owner','email','owner@example.invalid'));
select pg_temp.check_console(jsonb_array_length(admin_read('invitations'))=1,'pending invitation');
select admin_change('settings','{"key":"Features","value":{"scheduling":false}}');
select pg_temp.check_console(admin_read('runtime')->'features'->>'scheduling'='false','runtime feature');
select admin_change('membership',jsonb_build_object('user','12000000-0000-4000-8100-000000000002','shop',:'other','role','technician','all',false,'suspended',false,'blocked',false));
select admin_change('override',jsonb_build_object('shop',:'other','role','technician','key','board.view','enabled',false));
select admin_change('override',jsonb_build_object('shop',:'other','role','technician','key','board.view','enabled',true,'user','12000000-0000-4000-8100-000000000002'));
select admin_change('draft',jsonb_build_object('base',admin_read('permissions')->'base','value',admin_read('permissions')->'rules'));
do $$ begin
 begin
  perform admin_change('publish',jsonb_build_object('value',admin_read('permissions')->'rules','impact','[{}]'::jsonb,'reason','stale','enabled',true));
  raise exception 'stale preview accepted';
 exception when others then if sqlerrm<>'STALE_PREVIEW' then raise; end if; end;
end $$;
select admin_change('publish',jsonb_build_object('value',admin_read('permissions')->'rules','impact',admin_read('impact'),'reason','Regression check','enabled',true));
select admin_change('start',jsonb_build_object('shop',:'other','reason','Regression check'))->>'id' visit \gset
select set_config('request.headers',jsonb_build_object('x-shop-id',:'other','x-support-id',:'visit')::text,true);
select pg_temp.check_console(current_shop_id()=:'other','support session');
select admin_change('activity',jsonb_build_object('visit',:'visit','resource','orders','operation','GET'));
select pg_temp.check_console(jsonb_array_length(admin_read('history',:'other'))=1,'visit history');
select admin_change('exit',jsonb_build_object('visit',:'visit'));
select pg_temp.check_console(current_shop_id() is null,'expired support must fail closed');
set local request.jwt.claim.sub='12000000-0000-4000-8100-000000000002';
select set_config('request.headers',jsonb_build_object('x-shop-id',:'other')::text,true);
select pg_temp.check_console(workspace_role()='technician' and has_permission('board.view') and not has_permission('roles.manage'),'individual role precedence');
select set_config('request.headers',jsonb_build_object('x-shop-id',:'home')::text,true);
select pg_temp.check_console(workspace_role()='owner','home retained');
do $$begin
 begin perform admin_read('users');exception when others then if sqlerrm='FORBIDDEN' then return; end if; raise; end;
 raise exception 'user list exposed';
end $$;
set local request.jwt.claim.sub='11000000-0000-4000-8100-000000000001';
select set_config('request.headers','{}',true);
select admin_change('membership',jsonb_build_object('user','12000000-0000-4000-8100-000000000002','shop',:'other','role','technician','all',true,'suspended',false,'blocked',true));
set local request.jwt.claim.sub='12000000-0000-4000-8100-000000000002';
select set_config('request.headers',jsonb_build_object('x-shop-id',:'other')::text,true);
select pg_temp.check_console(current_shop_id() is null and not has_permission('board.view'),'branch suspension blocks individual and inherited access');
select set_config('request.headers',jsonb_build_object('x-shop-id',:'home')::text,true);
select pg_temp.check_console(workspace_role()='owner','other organization is unaffected');
reset role;
do $$begin
 begin
  insert into appointments(shop_id,title,phone,kind,starts_at,ends_at) values(current_shop_id(),'Disabled','123456','service',now(),now()+interval '1 hour');
  raise exception 'disabled module accepted appointment';
 exception when others then if sqlerrm<>'MODULE_DISABLED' then raise;end if;end;
end $$;
rollback;
