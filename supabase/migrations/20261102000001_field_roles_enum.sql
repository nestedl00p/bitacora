-- Field roles: mechanics and operators work at jobsites, often without signal (docs/offline-plan.md).
-- New enum values can't be used in the transaction that adds them, so the rules that use them
-- are in the next migration.
alter type public.member_role add value if not exists 'mechanic';
alter type public.member_role add value if not exists 'operator';
