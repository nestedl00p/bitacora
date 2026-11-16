-- Feedback from the people testing the phone app: a bug, an idea or anything else, sent from the
-- website (/comentarios) or straight from the app. The platform team reads every org's feedback
-- with the service role (/admin/comentarios), sets its status and can write an answer.
create table public.app_feedback (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  -- Kept when the sender's account is deleted.
  user_id uuid default auth.uid() references auth.users (id) on delete set null,
  kind text not null check (kind in ('bug', 'idea', 'other')),
  message text not null check (char_length(btrim(message)) between 1 and 4000),
  -- Where in the app it happened, in the sender's words or as the app names the screen.
  screen text check (char_length(screen) <= 120),
  app_version text check (char_length(app_version) <= 40),
  -- The phone and its system: what the app reports, or the browser's user agent.
  device text check (char_length(device) <= 300),
  status text not null default 'new' check (status in ('new', 'seen', 'done')),
  reply text check (char_length(reply) <= 2000),
  replied_at timestamptz,
  created_at timestamptz not null default now()
);

create index app_feedback_status_idx on public.app_feedback (status, created_at desc);
create index app_feedback_user_idx on public.app_feedback (user_id, created_at desc);

alter table public.app_feedback enable row level security;

-- Senders see what they sent (with its status and answer); owners see their whole team's.
create policy app_feedback_select on public.app_feedback for select to authenticated
  using (user_id = (select auth.uid()) or private.is_owner(org_id));

-- Any member sends feedback, as themselves, for their own org.
create policy app_feedback_insert on public.app_feedback for insert to authenticated
  with check (private.is_member(org_id) and user_id = (select auth.uid()));

-- Members can't set the status or the answer, nor change or delete what was sent.
revoke all on public.app_feedback from authenticated;
grant select on public.app_feedback to authenticated;
grant insert (org_id, user_id, kind, message, screen, app_version, device) on public.app_feedback to authenticated;
