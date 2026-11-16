-- Feedback on the phone app: members send it, and only the platform team answers it.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Seed: org A has Carlos (owner a0…01) and Miguel (staff a0…02); org B has Ana (owner b0…01).

set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';

select lives_ok(
  $$insert into public.app_feedback (org_id, kind, message, screen, app_version)
    values ('a1000000-0000-4000-a000-000000000001', 'bug', 'La foto no sube', 'Lectura', '1.0.3')$$,
  'a member sends feedback'
);
select is(
  (select user_id from public.app_feedback),
  'a0000000-0000-4000-a000-000000000002'::uuid,
  'under their own name'
);
select is((select status from public.app_feedback), 'new', 'and it starts as new');

select throws_ok(
  $$insert into public.app_feedback (org_id, user_id, kind, message)
    values ('a1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000001', 'idea', 'x')$$,
  '42501', null, 'not under someone else''s name'
);
select throws_ok(
  $$insert into public.app_feedback (org_id, kind, message) values ('b1000000-0000-4000-a000-000000000001', 'idea', 'x')$$,
  '42501', null, 'nor for an org they aren''t in'
);
select throws_ok(
  $$insert into public.app_feedback (org_id, kind, message, status) values ('a1000000-0000-4000-a000-000000000001', 'idea', 'x', 'done')$$,
  '42501', null, 'nor with a status'
);
select throws_ok(
  $$insert into public.app_feedback (org_id, kind, message) values ('a1000000-0000-4000-a000-000000000001', 'idea', '   ')$$,
  '23514', null, 'nor empty'
);
select throws_ok(
  $$update public.app_feedback set reply = 'listo'$$,
  '42501', null, 'a member can''t answer feedback'
);
select throws_ok(
  $$delete from public.app_feedback$$,
  '42501', null, 'nor delete it'
);

set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select is((select count(*) from public.app_feedback), 1::bigint, 'the owner sees the team''s feedback');

set local request.jwt.claims to '{"sub":"b0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select is((select count(*) from public.app_feedback), 0::bigint, 'another org sees none of it');

reset role;
update public.org_members set role = 'owner'
  where user_id = 'a0000000-0000-4000-a000-000000000002' and org_id = 'a1000000-0000-4000-a000-000000000001';
update public.org_members set role = 'operator'
  where user_id = 'a0000000-0000-4000-a000-000000000001' and org_id = 'a1000000-0000-4000-a000-000000000001';
set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select is((select count(*) from public.app_feedback), 0::bigint, 'an operator sees only their own');

select * from finish();
rollback;
