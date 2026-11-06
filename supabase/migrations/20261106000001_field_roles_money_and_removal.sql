-- Field roles see only their own petty-cash spending, as they already see only the money sent to
-- them. Without this, fund_balances showed every other holder's spending with nothing received.
drop policy expenses_select on public.expenses;
create policy expenses_select on public.expenses for select to authenticated
  using (
    private.can_see_money(org_id)
    or (private.is_member(org_id) and (select auth.uid()) in (holder_user_id, created_by))
  );

-- Taking someone off the team keeps their petty cash: the money they received and spent moves to
-- their name, as for someone outside the app. Without this, the foreign keys from fund_transfers
-- and expenses blocked removing anyone who ever held petty cash. Not when the org itself is being
-- deleted (its rows go with it).
create function private.keep_fund_history() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  holder text;
begin
  if not exists (select 1 from public.orgs where id = old.org_id) then
    return old;
  end if;
  holder := coalesce(
    nullif(trim(old.display_name), ''),
    (select u.email from auth.users u where u.id = old.user_id),
    'Ex miembro'
  );
  update public.fund_transfers set holder_user_id = null, holder_name = holder
    where org_id = old.org_id and holder_user_id = old.user_id;
  update public.expenses set holder_user_id = null, holder_name = holder
    where org_id = old.org_id and holder_user_id = old.user_id;
  return old;
end $$;

-- Runs after guard_last_owner (triggers fire in name order), so a refused removal changes nothing.
create trigger keep_fund_history before delete on public.org_members
  for each row execute function private.keep_fund_history();
