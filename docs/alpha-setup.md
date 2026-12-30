# Hosted setup

The alpha runs on three free accounts: **GitHub** (this repo), **Supabase** (database and sign-in) and **Render** (the web server). Claude is called from the server with your own Anthropic API key. Allow about 30 minutes the first time.

Nothing secret ever goes in this repo. Keys live in Render's settings.

## 1. Connect Supabase to this repo

Supabase applies database changes straight from GitHub: every push or merge to `main` runs any new files in [`supabase/migrations/`](../supabase/migrations). This works on the free plan.

1. In your Supabase project, open **Project Settings → Integrations** and choose **Authorize GitHub**.
2. Pick the repository `nwgardner/life_in_design`.
3. Set **Working directory** to `.` (the `supabase` folder is at the top of the repo) and the **production branch** to `main`.
4. Turn on **Deploy to production**. Leave automatic preview branches off: those are a paid feature this alpha doesn't need.
5. **Enable integration.**

The first migration creates everything: the tables, an "only your own rows" rule on every table, the sign-up switch, account deletion, and the function the server uses to load a person's design. If `main` already holds it when you connect, push any small change (or re-run the latest deployment from the integration's page) to trigger it. You can also paste [`supabase/schema.sql`](../supabase/schema.sql) into **SQL Editor → New query → Run**; it's safe to run alongside the migrations.

Sign-up is open to anyone. To close it (only emails in `public.invites` can then join), run in **SQL Editor → New query**:
```sql
update public.signup_settings set invite_only = true;
insert into public.invites (email) values ('person@example.com');
```
Set it back to `false` to open sign-up again. Invites are data, not code, so they never live in the repo.

### Changing the database later

The schema is generated from `framework.json`. After a change there, run `npm run db:migration -- short_name`. It writes a new dated file in `supabase/migrations/`, which Supabase applies when the change reaches `main`. `npm test` fails if the schema changed without a migration, so nothing slips through.

## 2. Configure sign-in in Supabase

1. **Authentication → Sign In / Providers → Email:** make sure Email is enabled. The app signs people in with a one-time code from their email (and, on the web, the link in the same email). Add `{{ .Token }}` to the **Magic Link** and **Confirm signup** templates so the code is in the email: see [app-store.md](app-store.md#2-ready-for-anyone-to-sign-up).
2. **Authentication → URL Configuration:** after step 4 below, set **Site URL** to your Render address (for example `https://life-in-design.onrender.com`) and add the same address under **Redirect URLs**. Sign-in links only return to addresses listed here.
3. **Email sender.** Supabase's built-in email only sends to members of your Supabase team, and only 2 per hour. That's enough for you to test alone. Before you invite testers, add a custom email sender under **Authentication → Emails → SMTP Settings**. Without a domain of your own, the simplest options are:
   - **Brevo** (free plan): verify a single sender email address, then use Brevo's SMTP host, port and key.
   - **Gmail**: with 2-step verification on, create an app password and use `smtp.gmail.com`, port 587, your address, and the app password. Fine for a handful of testers.

   Once you have a domain, a sender like Resend or Postmark on that domain is more reliable.
4. **Authentication → Emails → Templates:** put the code in the **Magic Link** and **Confirm signup** emails, as above.

## 3. Get an Anthropic API key with a spending limit

In the Anthropic Console, create a key just for this app, and set a monthly spend limit for the workspace it belongs to. The server also caps each person at 60 coaching calls an hour (`COACH_CALLS_PER_HOUR`).

## 4. Deploy on Render

1. Sign in to Render with GitHub and allow it to access `nwgardner/life_in_design`.
2. **New → Blueprint**, pick this repo. Render reads [`render.yaml`](../render.yaml) and asks for three values:
   - `SUPABASE_URL`: the Project URL, like `https://abcd1234.supabase.co`. The **Connect** button at the top of your Supabase project shows it.
   - `SUPABASE_ANON_KEY`: the **publishable** key (`sb_publishable_…`), shown in the same Connect dialog and under **Project Settings → API Keys**. A legacy `anon` key also works, but Supabase is retiring those.
   - `ANTHROPIC_API_KEY`: the key from step 3.
3. Deploy. When it's live, open the `onrender.com` address, then go back and finish step 2.2 with that address.
4. Every merge to `main` redeploys automatically.

Never use Supabase's **secret** or `service_role` key here. The app doesn't need it: every request runs as the signed-in person, under the row-level security rules.

## 5. Try it

Open your Render address, enter your email, type the code from your inbox (or open the link), and you're in. On the free plan Render sleeps after 15 minutes without visitors; the next visit takes about a minute to wake. Upgrade the Render service to a paid instance before real testers arrive if that matters.

## What's in this alpha and what isn't

- **In:** everything in the app today (the Exploration, the nine elements, inputs, iteration, nudges) with real accounts, data in Postgres, and each person able to see only their own design.
- **Also in:** open sign-up (with a switch to close it), a permission screen before anything reaches the AI, deleting your account from inside the app, and privacy, terms and support pages.
- **Not yet:** the weekly email (it needs a mail sender wired to the server), and Google sign-in and the calendar (they need Google's app verification).

For your own domain and the iPhone app, see [app-store.md](app-store.md).

## When something goes wrong

| What you see | Likely cause |
|---|---|
| "This app isn't connected to its database yet" | `SUPABASE_URL` or `SUPABASE_ANON_KEY` missing in Render |
| "isn't taking new sign-ups just now" | `signup_settings.invite_only` is on and the email isn't in `public.invites` |
| The email has a link but no code | Add `{{ .Token }}` to the Magic Link and Confirm signup templates |
| "Maia needs your permission…" | The person hasn't allowed AI replies yet (or withdrew it): the app shows the permission screen |
| "Sign-in emails can't be sent to this address yet" | Supabase's built-in email: add a custom SMTP sender |
| "Too many sign-in emails just now" | The built-in sender's 2-per-hour limit |
| The link opens the app but you're still signed out | The Render address isn't in Supabase's Redirect URLs |
| "Maia could not sign in to Claude" | `ANTHROPIC_API_KEY` is wrong or missing |
| "Loading your design failed (404)" | The first migration hasn't run: check **Project Settings → Integrations → GitHub** in Supabase |
