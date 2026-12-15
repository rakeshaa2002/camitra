# CA Firm OS — backend

Companies (CA firms), their staff and client sign-ins, and all their work and files. Node.js (Express), Prisma and PostgreSQL. Sign-in uses JWT.

One super admin adds companies. Each company's managing partner adds their own staff. A company never sees another company's people or work.

**Every module is saved here:** leads, clients, tasks, HRMS, compliance, accounting, documents, billing, communication, queries, e-signature, knowledge, reports and settings. A change shows for colleagues within a few seconds.

**Email:** fill in `SMTP_HOST`, `SMTP_USER` and `SMTP_PASS` in `.env` (for Gmail, an App Password) and a client gets their portal sign-in link by email when you onboard them or click **Portal sign-in**. Without it, the app shows the link to send yourself.

**Not connected yet:** WhatsApp, SMS and other emails (messages are saved and shown in the client portal, not sent), online payments, a live e-signature provider, calls between different computers, and a virus scanner (files are checked by type and content only). Role permissions are fixed.

## First time

Written in TypeScript, which Node runs directly (no build step). Needs Node 22.18 or newer and Docker Desktop, running. In `backend/`:

```bash
npm install
npm run setup     # creates .env, starts PostgreSQL in Docker, then your super admin and their sign-in link
```

It is safe to run again. To use a PostgreSQL installed on this computer instead of Docker, set its port in `DB_PORT` and empty `DB_ADMIN_PASSWORD` in `.env`, then run it again: it asks for the PostgreSQL admin password once and does not save it.

## Every day

```bash
cd backend  && docker compose up -d   # the databases; they also start by themselves with Docker Desktop
cd backend  && npm run dev      # API on http://localhost:4000; each request shows on one line here
cd frontend && npm run dev      # app on http://localhost:5173 (second terminal)
```

1. Open the super admin link and choose a password.
2. **Add company**: enter the company, its managing partner's email and a password, then send them the credentials shown. They sign in with those.
3. The partner signs in and adds staff under **Settings → Staff**. Each person gets their own link. Set **Reports to** for each: juniors to their senior, seniors to their manager. Finished work goes up that line, then to the partner of the client's file.
4. For a client, the partner opens the client's page and clicks **Portal sign-in**. Clients use the same login page and see only their own portal.

| Task | Command |
|---|---|
| Tests (they use a separate `ca_firm_test` database) | `npm test` |
| Check the types | `npm run typecheck` |
| See the tables in a browser (Prisma Studio) | `npm run db:view` |
| Change the tables: edit `prisma/schema.prisma`, then | `npm run db:change -- what_changed` |
| Create the super admin, if setup did not | `npm run cli -- create-admin --name "Your name" --email you@company.com` |
| Super admin locked out (add `--mfa` for a lost phone) | `npm run cli -- reset-access --email you@company.com` |
| A separate demo company with the app's sample data and a sign-in for each sample person (one password, default `IyerMenon@2026`, `.demo` emails) | `npm run cli -- demo-firm [--name "…"] [--password "…"]` |
| Start or stop the databases (PostgreSQL and the Assistant's Qdrant) | `docker compose up -d` / `docker compose stop` (root `npm run dev` starts them) |
| Fill that demo company again with today's sample data (after a seed change, or before a demo); sign-ins and passwords stay, `--password` changes them all | `npm run cli -- demo-firm --refresh [--name "…"] [--password "…"]` |

Back up `.env`: without `APP_ENCRYPTION_KEY`, everyone must set up their authenticator again. `JWT_SECRET` signs the sign-in tokens; `npm run setup` adds it to an older `.env`.

## Who can do what

| | Super admin | Managing partner | HR, Admin | Manager | Others |
|---|---|---|---|---|---|
| Add, edit, pause companies; plans, payments, announcements, activity log | Yes | | | | |
| Reset a managing partner's sign-in | Yes | Other partners | | | |
| Add staff, change roles, turn sign-in off | | Everyone | Everyone except partners | Off only, own team | |
| Create client portal sign-ins | | Yes | | | |
| Authenticator app | Optional | Optional | Optional | Optional | Optional |

On **Settings → Roles & permissions** the managing partner switches modules on or off for each role. This applies to their company only. A partner always keeps Staff & roles and the Audit log. Nobody can change their own role or access. The super admin cannot open a company's workspace or see its clients. The authenticator is off for every role at the moment (`mfa: false` in `src/rbac.ts`); set it to `true` for `superadmin`, `partner` and `ca` before going live. The full permission lists are in `src/rbac.ts`, copied from the React app; a test fails if the two differ.

## API

All paths start with `/api/v1`. Send and receive JSON. Signing in sets two HttpOnly cookies: an access token (JWT, 15 minutes) and a refresh token. Errors look like `{ "error": { "code", "message", "details" } }`.

| Endpoint | Body | Notes |
|---|---|---|
| `POST /auth/login` | `email, password` | Returns `stage`: `active` (signed in), `mfa` or `mfa_setup` |
| `POST /auth/mfa/setup` | `password` (only if already signed in) | Returns `secret` and `otpauthUrl` for a QR code |
| `POST /auth/mfa/enable` | `code` | Finishes set-up; returns 10 recovery codes once |
| `POST /auth/mfa/verify` | `code` or `recoveryCode` | Finishes sign-in |
| `POST /auth/accept-invite` | `token, password` | Sets the password and returns the email; then sign in |
| `POST /auth/refresh` | | A new access token. The refresh token is replaced each time; an old one used again later ends the session |
| `GET /auth/me` | | The signed-in person, their permissions and their company |
| `POST /auth/change-password` | `password, newPassword` | Signs out other devices |
| `POST /auth/logout`, `/auth/logout-all` | | |
| `GET /platform/firms` | | Super admin only, like all `/platform` paths |
| `POST /platform/firms` | `name, stateCode, ownerName, ownerEmail, ownerPhone, password`, and any plan field | Without `password`, returns the partner's invite token once |
| `PATCH /platform/firms/:id` | `name, active, note`, plan fields `plan, pricePaise, validUntil, staffLimit` | `active: false` pauses the company and signs everyone out |
| `GET /platform/firms/:id/staff` | | Staff accounts and last sign-in |
| `POST /platform/firms/:id/sign-out` | | Signs out everyone in the company |
| `GET /platform/payments` | | |
| `POST /platform/firms/:id/payments` | `amountPaise, paidOn, method, reference, plan, validUntil` | Also sets the company's plan and end date |
| `POST /platform/payments/:id/cancel` | | Keeps the entry, marked cancelled |
| `GET`, `POST /platform/announcements` | `message, firmId, endsOn` | Staff get live ones from `GET /auth/me` |
| `POST /platform/announcements/:id/end` | | |
| `GET /platform/activity?firm=&before=<id>` | | 50 per page, newest first; nothing that names a company's clients |
| `POST /platform/firms/:id/partners/:userId/reset-access` | `resetMfa, password` | Without `password`, returns a new invite token |
| `GET /staff` | | Staff directory, for everyone in the company |
| `GET /users`, `GET /users/:id` | | Accounts you may manage or supervise |
| `POST /users` | `name, email, role, title, phone, team, branchId, managerId, mfaRequired, candidateId` | Returns an invite token once. With `candidateId` (a joiner whose form is verified) the sign-in link is also emailed to them |
| `POST /joining/send` | `candidateId, ops` | HR emails a new joiner the joining form. Returns its token once; it works for 14 days and replaces the last one |
| `GET /joining/form`, `POST /joining/form`, `POST /joining/form/files/:key?name=` | header `X-Join-Token` | The joiner's side, without an account: read the form, send the details, upload one document |
| `PATCH /users/:id` | any of those except `email`, plus `active` | |
| `POST /users/:id/deactivate` | | For exits; managers can use it for their own team |
| `POST /users/:id/reset-access` | `resetMfa` | Returns a new invite token |
| `GET /clients` | | All clients with a sign-in (managing partner), or only itself (a client) |
| `POST /clients` | `name, type, stateCode, contactName, email, phone, entityId` | `entityId` is the client in the app. Returns an invite token once |
| `POST /clients/:id/sign-in` | `contactName, email, phone` | New link, also for a new contact or to turn it back on |
| `POST /clients/:id/sign-in/off` | | Signs the client out and blocks sign-in |
| `POST /workspace/sync` | `tab, seq, ops` | Runs the changes in `ops` and returns what changed for this person |
| `POST /files?name=` | the file itself, up to 25 MB | PDF, photos, Excel, Word, CSV; `voice=1` for a voice message |
| `GET /files/:id` | | Only if a record this person can see uses the file |
| `POST /files/:id/remove` | | Your own file, when nothing uses it |
| `GET /roles` | | |
| `GET /audit?before=<id>` | | 50 per page, newest first |

## How a company's work is saved

The server runs the app's own rules from `frontend/src`, so **deploy `frontend/src` next to `backend/`**. Each record is a row in `records`, and files are in `files`.

- `src/workspace/view.ts`: what each role or client may receive. A part of the data without a rule is never sent.
- `src/workspace/guard.ts`: which methods a person may call.
- `src/workspace/spaces.ts`: one change at a time per company, saved in one transaction. It also runs reminders and scheduled messages every minute.

Open companies are kept in memory, and the time zone is India unless `TZ` is set.

## Practice Assistant: answers from the knowledge base

Staff ask the Assistant how the firm does something, and it answers from the firm's own knowledge base (Knowledge & Training), naming the articles it used.

1. **Vector database:** Qdrant in Docker (`docker-compose.yml`, `127.0.0.1:6333`). Its data stays in the `qdrant` Docker volume.
2. **Indexing:** before each question, the firm's articles are cut into chunks and compared with what Qdrant holds. Only new or changed chunks are sent to Gemini for embeddings (`gemini-embedding-001`), and deleted ones are removed.
3. **Answering:** the question is embedded, the closest chunks that this person may see in this firm are found, and Gemini writes the answer from those chunks only. When nothing is close enough, the reply says the knowledge base does not cover it, and Gemini is not called.

| Setting in `.env` | |
|---|---|
| `GEMINI_API_KEY` | Key from Google AI Studio. Without it the Assistant answers only from live data. |
| `GEMINI_MODELS` | Chat models, tried in order when one is busy or retired. Default: `gemini-3.5-flash-lite`, then two other Flash-Lite models, then `gemini-3.5-flash`. |
| `QDRANT_URL` | Default `http://127.0.0.1:6333`. Set `QDRANT_API_KEY` too when Qdrant is not on the same computer. |

On the free tier Google may keep and use what it is sent. So PAN, GSTIN, Aadhaar, IFSC, account and mobile numbers and email addresses are replaced with placeholders first (`src/rag/redact.ts`), and client records and firm memory are not sent at all. Each person can ask 30 questions in 15 minutes.

## On Render

`render.yaml` in the project root sets up the free plan: one web service that serves the website and the API at the same address, and a PostgreSQL database. Docker is not used there: free services have no disk, so a database in a container would lose its data at every restart.

**The free plan is for demos only.** The database stops after 30 days, is deleted 14 days later and has no backups. The site sleeps after 15 minutes without visitors and takes about a minute to wake, so open it before a demo. Free services cannot send email: the app shows each sign-in link to pass on yourself.

1. In Render: **New → Blueprint** and choose this repository.
2. Render asks for three values: `ADMIN_EMAIL` and `ADMIN_PASSWORD` for your own sign-in as super admin, and `DEMO_PASSWORD` for every sign-in of the demo company. Use at least 12 characters, and not the demo password in this README, which is public.
3. **Apply.** The first start makes the tables, your sign-in and the demo company (`src/firststart.ts`), so it takes a few minutes. When the service is **Live**, open its address and sign in, for example as `rajiv@iyermenon.demo`.

The log says `[setup] … not made` with the reason if a value was refused: correct it in the service's Environment tab, and the next start tries again. Once made, changing these values changes nothing; change passwords in the app.

**The command line for Render.** The sample dates are those of the day it was deployed. To fill the demo company with today's, copy the database's **External Database URL** from Render, put it in `backend/.env.render` on your own computer (git ignores it) and run the command in `backend/`:

```
DATABASE_URL=the External Database URL
APP_URL=https://your-service.onrender.com
```
```bash
npm run cli:render -- demo-firm --refresh
```

For the Assistant's knowledge answers, add `GEMINI_API_KEY`, `QDRANT_URL` and `QDRANT_API_KEY` (Qdrant Cloud) in the Environment tab.

For real clients, change both `plan: free` lines to paid plans first. Then email works too.

## Security rules

- Passwords: at least 12 characters, stored with scrypt.
- 5 wrong attempts lock an email, or its authenticator step, for up to 15 minutes. One IP address gets 60 attempts in that time.
- Sessions end after 30 minutes idle or 12 hours. Invites last 72 hours and work once.
- The database holds only hashes of session, invite and recovery codes. Authenticator secrets are encrypted.
- The audit log is append-only.
- A plan past its end date only shows warnings. The company keeps working until the super admin pauses it. The staff limit is enforced when someone is added or switched back on.

## Before going live

- Serve it over https and set `COOKIE_SECURE=true`, `CORS_ORIGINS` to the app's address and `TRUST_PROXY` to the number of proxies in front. Without `TRUST_PROXY`, everyone behind the proxy shares one attempt limit.
- The cookies are SameSite=Strict, so the app and API must share a domain, such as `app.firm.com` and `api.firm.com`. The GitHub Pages copy stays the demo.
- Staff who join through the joining form get their email and a first password by email (`firstPassword()`); they can change it after signing in. For staff added in Settings, pass the link to the person yourself. Client invites are emailed once SMTP is set.
- Move the Gemini key to a paid Google Cloud project before real firms use the Assistant: paid-tier requests are not used to train Google's models. Give Qdrant an API key (`QDRANT__SERVICE__API_KEY` in docker-compose.yml and `QDRANT_API_KEY` here) if it runs on another machine.
- Set up database backups: PostgreSQL holds all client data and files. From Docker: `docker compose exec -T db pg_dump -U postgres -Fc ca_firm > backup.dump`. `docker compose down -v` deletes everything.
