# CableEasy - Cable Operator Recharge Portal

A multi-tenant recharge portal for cable TV operators. Each operator is served on its own subdomain (e.g. `ccn.atyant.in`); customers recharge plans online, operators manage everything from an admin panel, and a super-admin manages operators.

## Tech Stack

- **Framework**: Next.js 16 (App Router, `proxy.ts` for request handling), React 18, TypeScript, Tailwind CSS
- **Database**: PostgreSQL (Supabase) with Drizzle ORM
- **Auth**: JWT in httpOnly cookies, bcrypt for PINs/passwords
- **Payments**: PayU, with a manual UPI + UTR fallback (toggleable globally or per customer)
- **Notifications**: Web push (VAPID), Telegram, email via Resend

## Features

**Customers** — register/login with mobile + 4-digit PIN, buy plans and à-la-carte channels, multiple connections (STBs), pay dues, autopay, accessories, recharge history and receipts, Hindi/English UI. Guests can recharge by STB/mobile without logging in.

**Operator admin** (`/admin`) — pending activations, recharges, customers (price overrides, discounts, dues, notes, PIN reset), plans and channels, expiring plans, revenue and expenses, accessories and deliveries, advertisements and stream ads, autopay, employees, recharge pause per MSO, settings, and a **daily coupon** (`/admin/coupon`): an auto-generated code that changes at midnight IST, shown on the operator's local channel, giving customers a configurable % off a plan or Quick Recharge once per calendar month. **Telegram availability** (Pending page): online recharge stays open only while the admin confirms on the Telegram bot that they're around; otherwise customers see the admin's maintenance message. Needs `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` and a one-time "Connect Telegram replies" click.

**Super admin** (`/superadmin`) — manage operators and branding, PayU toggle, trash/restore, run pending schema migrations from the browser.

## Project Layout

```
app/              Pages and API routes (app/api/**)
components/       Shared React components
lib/              Auth, DB (lib/db), payments (lib/payments), push, receipts, i18n
proxy.ts          Resolves operator subdomain, bearer-token fallback, route guards
scripts/
  migrations/     One-off, idempotent schema/data scripts (run via npm scripts)
  tools/          Admin utilities (create/check admin, change password, DB check)
docs/             Historical setup, deployment and feature notes
```

## Environment Variables

Copy `.env.example` to `.env` and fill in:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres connection string (Supabase pooler on `:6543` is supported) |
| `JWT_SECRET` | Long random string for signing auth tokens |
| `NEXT_PUBLIC_APP_URL` | Public base URL |
| `PAYU_MERCHANT_KEY`, `PAYU_SALT` | PayU credentials (leave empty to use UPI only) |
| `RESEND_API_KEY`, `PAYMENT_ALERT_EMAIL`, `EMAIL_FROM` | Payment alert emails (optional) |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Telegram admin alerts (optional) |
| `CRON_SECRET` | Auth for `/api/cron/*` (expiry reminders) |
| `VAPID_PRIVATE_KEY` | Web push (optional) |
| `ANTHROPIC_API_KEY` | Reads UPI payment screenshots (Claude) to check amount, date and UTR (optional — without it screenshots are stored but not auto-checked) |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | WhatsApp recharge bot (Meta Cloud API); webhook at `/api/whatsapp/webhook`. Optional `WHATSAPP_OPERATOR_SUBDOMAIN` picks the operator for unknown numbers |
| `DEFAULT_OPERATOR_SUBDOMAIN` | Operator used on `localhost` / bare domains (default `ccn`) |

## Setup

```bash
npm install
npm run db:generate
npm run db:migrate
npm run db:seed      # sample plans + an admin user — change its password immediately
npm run dev
```

Open http://localhost:3000. Admin panel: `/admin/login`. Super admin: `/superadmin/login` (create one with `npm run create-super-admin`).

## Scripts

- `dev`, `build`, `start`, `lint` — standard Next.js
- `db:generate`, `db:migrate`, `db:seed`, `db:studio` — Drizzle
- `add-*`, `fix-*`, `backfill-*` — idempotent one-off migrations in `scripts/migrations/`. Most are also bundled into the super-admin "Run migrations" action.
- `create-admin`, `check-admin`, `change-admin-password`, `create-super-admin`, `delete-super-admin` — tools in `scripts/tools/`

## Payment Flow

1. Customer picks a plan; the create-order route makes a `pending` recharge.
2. If PayU is enabled, the customer is sent to PayU; the callback/webhook verifies the hash and marks it `paid`. Otherwise the customer pays by UPI and submits the UTR.
3. The admin verifies the payment and activates the recharge from `/admin/pending`, which sets the expiry (chained after any still-active plan).

## Deployment

Runs on Vercel (`vercel.json`) or self-hosted via Docker / Dokploy (`Dockerfile`, `docker-compose.yml`, `nginx.conf`). See `docs/` for detailed deployment notes.

## License

MIT
