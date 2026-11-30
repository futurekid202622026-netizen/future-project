# Accounts, sign-in and sessions

How people get into the platform, and what an operator does when something goes
wrong. Background and reasoning: ADR-032 … ADR-036 in [DECISIONS.md](../DECISIONS.md).
Delivery configuration and operational checks: [notifications.md](notifications.md).

## How sign-in works (short version)

| Step                       | What happens                                                                                                                                                                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account created            | Staff creation offers a temporary password (the UI default) or the existing activation link. The operator hands over a temporary password directly; it is always changed on first sign-in. The API retains activation links when `temporaryPassword` is omitted. Existing role and branch limits apply. |
| Activation                 | The person opens the link and chooses a password (10+ characters, not a common one, not containing their name, e-mail or phone).                                                                                                                                                                        |
| Sign-in                    | E-mail **or** phone number (any common format) + password.                                                                                                                                                                                                                                              |
| Two-factor (TOTP)          | **Mandatory** for super admins and branch managers: the first sign-in asks them to scan a QR code with an authenticator app and gives 10 recovery codes, shown once.                                                                                                                                    |
| Session                    | A 10-minute access token in memory + a refresh token in an `httpOnly`, `SameSite=Strict` cookie, rotated on every use. A session lasts at most 30 days, then the person signs in again.                                                                                                                 |
| Password change / reset    | Ends **every** session of that person immediately, on every device.                                                                                                                                                                                                                                     |
| Deactivation / role change | Takes effect on the person's very next request.                                                                                                                                                                                                                                                         |

Limits: 5 wrong passwords for one account from one address → that pair waits
15 minutes; 20 for one account from anywhere, or 30 from one address against any
account → 15 minutes. 5 wrong two-factor codes → 10 minutes. The owner of an
account can still sign in from another place while an attacker is blocked.

## First installation

```bash
# inside the api container in production:  node dist/cli.js bootstrap ...
pnpm --filter @fk/api run admin:bootstrap \
  --org-name "Future Kid Academy" --slug futurekid \
  --admin-name "Full Name" --admin-email owner@example.com
```

Needs `DATABASE_URL` (app_user) and `MIGRATION_DATABASE_URL` (app_owner). It
prints a one-time activation link — send it to the owner through a private
channel. The link is valid 72 hours and works once.

Opening the link shows the activation page: the owner chooses a password (the
page shows the rules as they type), then signs in at `/login`. Super admins and
branch managers set up two-step verification on that first sign-in (scan the
QR code with an authenticator app, or type the key shown under "enter the key
manually"), and must save the 10 recovery codes before continuing.

Parent accounts are created from the child's file (_Parent account_ button);
the parent receives a one-time link by SMTP when configured and their email is
present, or by explicit operator handover, and signs in with their phone
number. Parents land in the portal (`/portal`); they can never open staff
screens.

Account/link actions report `delivery: queued` when the email job is accepted,
or `delivery: manual` when operator handover is needed. Queued does not imply
inbox delivery. The API never logs secret link URLs. For phone-only accounts,
issue a manual activation or reset link with `--phone` or `--user-id`:

```bash
pnpm --filter @fk/api admin:activation-link --phone +201000000000
pnpm --filter @fk/api admin:password-reset-link --user-id <account UUID>
```

These operator commands display the secret once for private handover; do not
save it in logs or tickets. A fresh link invalidates the previous link.

## Common operator tasks

| Situation                                                       | What to do                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Someone lost or let their activation link expire                | Staff with access: _Users → send activation link_ (`POST /api/users/:id/links {"kind":"activation"}`). Operator: `pnpm --filter @fk/api run admin:activation-link --email person@example.com`.                                                                                                                                                                                                                                                           |
| Someone forgot their password                                   | They use "forgot password" (`POST /api/auth/password-reset/request`); the answer never reveals whether the account exists. Staff can also send a reset link.                                                                                                                                                                                                                                                                                             |
| An operator needs to hand a staff member a replacement password | Open **Staff → employee → Account security → Set temporary password**, or `PUT /api/users/:id/temporary-password {"temporaryPassword":"…"}`. Staff-management permissions and RLS limit the target; self-reset uses the normal change-password flow. The replacement invalidates existing session families and earlier links, requires a new password before using protected features, and preserves the authenticator enrollment. No email is required. |
| A manager lost their phone (two-factor)                         | They use one of their recovery codes. If they have none: a **super admin** resets their two-factor (`POST /api/users/:id/reset-2fa`); they enrol again at next sign-in. Audited.                                                                                                                                                                                                                                                                         |
| The only super admin lost their two-factor                      | Create a second super admin beforehand — this is the reason to have two. As a last resort an operator with database owner access deletes the row in `user_totp` for that user (audited).                                                                                                                                                                                                                                                                 |
| A device was stolen                                             | `POST /api/users/:id/revoke-sessions` (or change that person's password). All their sessions end at once.                                                                                                                                                                                                                                                                                                                                                |
| Someone leaves                                                  | Set their status to `inactive` (or delete the account). Their sessions end on the next request.                                                                                                                                                                                                                                                                                                                                                          |
| Suspected stolen refresh token                                  | Nothing to do: reusing an old refresh token automatically ends the whole session family and is written to the audit log (`auth.refresh_reuse_detected`).                                                                                                                                                                                                                                                                                                 |

## Secrets this relies on

| Setting               | What it protects                                                                    | Rotation                                                                                                                                                          |
| --------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `JWT_ACCESS_SECRET`   | Access tokens (10 min) and the short-lived two-factor tokens; local file-link MACs. | Change it and restart all API instances: everyone's access token expires at once and is silently renewed from the refresh cookie. No data is lost.                |
| `DATA_ENCRYPTION_KEY` | National id numbers, health notes, two-factor secrets (AES-256-GCM).                | **Never just replace it** — the data becomes unreadable. Key versions are supported (`v1:` prefix); rotation adds a v2 key and re-encrypts. Keep an offline copy. |

## Where to look

- **Audit log** (`GET /api/audit`, super admin and managers): every sign-in,
  failed sign-in, lockout, password change, link issued, two-factor event,
  permission change, money movement, sensitive-document access and export.
- **Redis down** → sign-in answers 503 by design (no brute-force protection =
  no sign-in). Already signed-in people are also refused until Redis is back,
  because revoked sessions could otherwise slip through.
