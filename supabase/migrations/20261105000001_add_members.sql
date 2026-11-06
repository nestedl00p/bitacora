-- Owners add people to their org by email (Ajustes). Someone who already has an account is added
-- straight away; anyone else gets an invitation email first. The server looks the account up with
-- the service role, so members can't use this to find out who has an account.
create function public.auth_user_id_by_email(p_email text) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from auth.users where lower(email) = lower(trim(p_email)) limit 1;
$$;

revoke all on function public.auth_user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.auth_user_id_by_email(text) to service_role;
