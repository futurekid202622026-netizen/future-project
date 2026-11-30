> **Legacy system only (ADR-020).** These steps concern the old MongoDB/Vercel site and matter only while it stays online. The new platform generates its own secrets (see docs/runbooks/database.md). If the old site is still online with real data, taking it offline is the safe option.

# Secret Rotation — actions only you can take

I cannot access Vercel, MongoDB Atlas or GitHub settings, so nothing below has been done yet.
Do these **before or together with** deploying the Phase 0 branch. Tick each item when done.

## 1. Check production for known passwords (do this first)

Until Phase 0, every **empty** database created a super admin `admin@futurekid.local` / `Admin123!`
on first boot — including production, unless `SEED_ADMIN_PASSWORD` was set. Demo accounts with
published passwords (`manager@…`, `teacher@…`, `accountant@…`, parent `0501111111`) were created
whenever the API ran with `NODE_ENV` ≠ `production` and `SEED_DEMO=true` against that database.

- [ ] Try signing in to production as `admin@futurekid.local` with `Admin123!`. If it works, change the
      password immediately (or deactivate the account after creating a new admin with the CLI below).
- [ ] Search production `users` for `@futurekid.local` emails and phone `0501111111`; deactivate or
      delete any demo account that exists.
- [ ] Review `auditlogs` for unexpected logins/changes since the accounts existed (logins were not
      audited before Phase 0, so also check user/payment changes).

## 2. Rotate application secrets (Vercel → API project → Environment Variables)

| Secret               | Why                                                                                                      | How                                          |
| -------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `JWT_ACCESS_SECRET`  | Code fell back to `dev-access-secret` when unset; it also signed contract share links. Treat as exposed. | New random value, ≥ 32 bytes.                |
| `JWT_REFRESH_SECRET` | Same fallback (`dev-refresh-secret`).                                                                    | New random value, different from the others. |
| `SHARE_LINK_SECRET`  | **New** in Phase 0; the API will not start without it.                                                   | New random value, different from the others. |

Generate each value separately:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Also set these **new/changed** variables, or the API refuses to start:

- [ ] `APP_ENV=production`
- [ ] `CORS_ORIGIN` = the exact dashboard origin(s), comma-separated (wildcard `*.vercel.app` is no longer accepted — Vercel preview URLs will be blocked unless listed)
- [ ] `PUBLIC_BASE_URL` = public API origin (used for share links; request headers are no longer trusted)

Effects of rotation: every user is signed out once, and every previously shared contract link stops
working (links now expire after 7 days anyway).

## 3. Database

- [ ] **MongoDB Atlas → Database Access:** rotate the password of the user in `MONGODB_URI`
      (it has been in Vercel env and possibly in local `.env` files), then update `MONGODB_URI` in Vercel.
- [ ] Make that database user least-privilege (`readWrite` on the app database only).
- [ ] **Atlas → Network Access:** remove `0.0.0.0/0` (the old README told you to add it). Vercel does not
      offer fixed egress IPs on all plans; options are Vercel Secure Compute, Atlas Private Endpoint, or
      accepting the open rule temporarily until the Phase 1+ platform (fixed-egress hosting) replaces
      Vercel. Record the choice in `docs/DECISIONS.md`.

## 4. Documents and repository

- [ ] The demo-credentials PDF `حسابات-تجربة-فيوتشر-كيد.pdf` was deleted from this working copy. It was
      **never committed** to this repository's history (checked: `git log --all` has one commit and the file
      was git-ignored), so no history purge is needed here. However, this repo is an "initial import" —
      check the **original upstream repository** and any place the PDF was shared (WhatsApp, email, Drive)
      and delete it there.
- [ ] Two other PDFs are git-ignored in `.gitignore` (`تحديثات-داشبورد-طفل-المستقبل.pdf`,
      `السيد المهندس أحمد أشرف.pdf`); confirm they contain no credentials.
- [ ] Confirm the GitHub repository `hossam2100us-star/future-kid` is **private**.

## 5. Local development

Your local `backend/.env` still contains the old placeholder secrets and no `APP_ENV`. After pulling
Phase 0 the API will refuse to start until you:

- [ ] add `APP_ENV=local`
- [ ] replace `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` and add `SHARE_LINK_SECRET` (three different random values)
- [ ] remove `SEED_ADMIN_PASSWORD=Admin123!`; if you want a local admin, set your own `SEED_ADMIN_EMAIL`/`SEED_ADMIN_PASSWORD`

## 6. First admin on a new database

```bash
npm run create-super-admin --workspace=@future-kid/backend -- owner@your-domain.com "الاسم"
```

Prints a one-time password once; the account can do nothing except change it until it is changed.
(2FA for super admins and branch managers arrives in Phase 3.)
