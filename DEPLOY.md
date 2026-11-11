# Deploying the demo

This puts Bitácora online on Supabase (database, logins, photo storage) and Vercel (the web app), with the demo data, so it can be shown on a phone and a laptop. Both free plans are enough. WhatsApp stays in dry-run mode: messages are logged, not sent. Plan on about 20 minutes.

You need Node 22 or newer, this repo cloned with `npm install` done, and an Anthropic API key. Docker isn't needed.

## 1. Supabase project

1. At [supabase.com](https://supabase.com), create a project. Region: **East US (North Virginia)** is the closest to El Salvador. Save the database password it asks for.
   - Leave **Data API** on and **Automatically expose new tables** ticked (the defaults). The app reads tables through the Data API, and row-level security on every table keeps orgs apart.
2. From the repo root, link it and push the schema:

   ```bash
   npx supabase login
   npx supabase link --project-ref <project-ref>   # the id in the project's URL; asks for the database password
   npx supabase db push                            # applies the migrations in supabase/migrations
   ```

3. Make the demo data with a password only you know (12 characters or more, no single quotes):

   ```bash
   DEMO_PASSWORD='<your demo password>' npm run demo:seed
   ```

   This writes `demo-seed.sql` (gitignored). Open the project's **SQL Editor**, paste the whole file and click **Run**. Run it only once: a second run fails on duplicate rows. To start over, run `npx supabase db reset --linked --no-seed` (it wipes the database and re-applies the migrations; without `--no-seed` it would also load `supabase/seed.sql` and its public password), then run the seed again.

   Don't use `supabase/seed.sql` as it is: its password, `demo-password-123`, is published in this repo.

4. Copy these three values from **Project Settings**:
   - **Data API**: the project URL (`https://<project-ref>.supabase.co`)
   - **API Keys**: the **publishable** key (`sb_publishable_…`) and a **secret** key (`sb_secret_…`). The secret key bypasses row-level security; it only goes into Vercel's settings, never into the browser or the repo.

## 2. Vercel project

1. At [vercel.com](https://vercel.com), **Add New → Project** and import `nestedl00p/bitacora` from GitHub.
2. Set **Root Directory** to `apps/web`. Vercel detects Next.js and installs the npm workspaces from the repo root. Leave the build and install commands as they are.
3. Under **Environment Variables**, add:

   | Name | Value |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | the Supabase project URL |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | the publishable key |
   | `SUPABASE_SECRET_KEY` | the secret key |
   | `ANTHROPIC_API_KEY` | your Anthropic API key |
   | `CRON_SECRET` | a random string, e.g. the output of `openssl rand -hex 32` |
   | `WHATSAPP_DRY_RUN` | `1` |
   | `ADMIN_EMAILS` | `owner@demo.test` (who can open the backoffice at `/admin`) |
   | `APP_MODE` | optional: `maintenance` shows only fleet, downtime, readings, maintenance, parts, payments and costs (no contracts, billing, WhatsApp or agents) |

4. Click **Deploy**. When it finishes, note the address (`https://<name>.vercel.app`).
5. In **Settings → Environment Variables**, add `APP_URL` = that address. It's printed on the QR labels. Then **Deployments → ⋯ → Redeploy** so it takes effect.

In the Anthropic Console, set a monthly spend limit on the key. The app also stops each org at its plan's monthly token cap, but the key's limit covers everything.

## 3. Supabase Auth settings

In Supabase, **Authentication → URL Configuration**: set **Site URL** to the Vercel address. Confirmation emails for new sign-ups link there.

The login page lets anyone create an account and an org of their own. That's useful if he wants to try a fresh org. If you'd rather keep the demo to the seeded logins, turn off **Authentication → Sign In / Providers → Allow new users to sign up**. Supabase's built-in email sender only sends a few emails an hour, which is fine for a demo.

## 4. Check it

Log in at the Vercel address. The password is the one you chose:

| Login | Who | What it shows |
| --- | --- | --- |
| `owner@demo.test` | Carlos, owner of Alquileres Demo (Flota plan, every agent on) | Everything |
| `staff@demo.test` | Miguel, staff | What a mechanic sees |
| `owner@otra.test` | Ana, owner of Otra Empresa (Básico) | A second org that can't see the first |

A quick run-through:

1. **Mantenimiento**: the four excavators and their next service (250/500/1000/4000 h). Open Excavadora 3: its repair with parts, how long the machine was stopped, fuel with liters per hour, and its costs this year. **Repuestos** has the stock and a late order; **Pagos** has Miguel's balance and the expenses with their CCF; **Costos** is the yearly report with its CSV.
2. **Flota**: open a machine and its label PDF, and scan the QR code with a phone. On the reporter page, report a downtime with Carlos's PIN **1470** (Miguel's is **2580**). Back in **Paros**, the event is there, and the contract's draft bill changes.
3. **Contratos**: open a contract and its draft bill. In **Ajustes → Políticas**, change a rule and watch the live preview.
4. **Cobros**: save a draft run, ask for its AI review on the run's page, issue it, open the PDF summary and record a payment.
5. **Copiloto**: ask something like "¿Qué máquinas han parado más este mes?".
6. **Ajustes → Asistentes**: AI usage and cost so far. `/admin/ia` shows it across orgs.

Steps 3–6 aren't there with `APP_MODE=maintenance`.

The seeded data is dated October 2026.

## Updating a demo that's already online

New migrations and new demo data go up the same way. This wipes the demo database, including anything typed into it during earlier demos:

```bash
git pull
npx supabase link --project-ref <project-ref>
npx supabase db reset --linked --no-seed   # wipes the database and applies every migration again
DEMO_PASSWORD='<your demo password>' npm run demo:seed
```

Then paste the new `demo-seed.sql` into the SQL Editor and run it once. Vercel redeploys on its own when the branch it builds from is pushed; otherwise **Deployments → ⋯ → Redeploy**.

## What the demo doesn't do

- **WhatsApp** isn't sent. Confirmations, reminders and the digest land in the outbox and show in **Vercel → Logs** when the outbox job runs. The field reporter and customer assistant agents need WhatsApp to receive messages, so they can't be tried on the demo. Going live is in [README.md](README.md#phase-6-whatsapp).
- **Scheduled jobs run once a day**, because Vercel Hobby doesn't allow more often. `apps/web/vercel.json` runs them at 6:20–7:15 El Salvador time (12:20–13:15 UTC): reviews first, then reminders and the digest, the outbox, and the agents' leftovers. Hobby may start a job any time within its hour. To trigger one by hand:

  ```bash
  curl -H "Authorization: Bearer <CRON_SECRET>" https://<name>.vercel.app/api/cron/reminders
  ```

  Other jobs: `/api/cron/outbox`, `/api/cron/agents`, `/api/cron/reviews`.
- **Photo check on readings** is off unless you turn it on for the org in Ajustes. It uses the Anthropic key, and its accuracy hasn't been tested on real photos yet (Phase 5).

## Going live later

When WhatsApp is set up, move to Vercel Pro and put the live schedules back in `apps/web/vercel.json`:

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "crons": [
    { "path": "/api/cron/outbox", "schedule": "* * * * *" },
    { "path": "/api/cron/reminders", "schedule": "5 * * * *" },
    { "path": "/api/cron/agents", "schedule": "* * * * *" },
    { "path": "/api/cron/reviews", "schedule": "20 * * * *" }
  ]
}
```

Supabase `pg_cron` + `pg_net` calling the same URLs with the bearer token works too and stays on Vercel Hobby. Then remove `WHATSAPP_DRY_RUN` and set the WhatsApp variables in [README.md](README.md#phase-6-whatsapp).

A real customer's org shouldn't share a database with the demo logins. Either create a fresh Supabase project for production (migrations only, no seed) or delete the `.test` users and their orgs first.
