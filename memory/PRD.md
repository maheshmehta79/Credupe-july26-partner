# Credupe — Preview & Build

## Original Problem Statement
> `git@github.com:maheshmehta79/Credupe-july26.git` — please preview and build.
> (Resolved via public HTTPS: `https://github.com/maheshmehta79/Credupe-july26.git`)

## Project Overview
Credupe is an India-focused multi-loan marketplace — personal, home, business,
car/two-wheeler/used-car, gold, education loans, credit cards, credit scores,
and an EMI/eligibility engine — with a Customer / Partner / Admin / Employee
RBAC model.

## Architecture
- **Backend**: NestJS 10 + TypeScript + Prisma 5 + PostgreSQL 15 + Redis 7
  + BullMQ. JWT auth (access + rotating refresh), Swagger at `/api/v1/docs`.
- **Launcher**: `/app/backend/server.py` (Starlette) — boots Postgres/Redis,
  spawns NestJS (`node dist/main.js`) on `127.0.0.1:4000`, reverse-proxies
  every request from supervisor's uvicorn `:8001`. Also serves
  `POST /api/v1/ai/chat` directly (Credu AI streaming via Emergent LLM key →
  Claude Sonnet 4.5).
- **Frontend**: Next.js 15.3.9 (App Router) + Tailwind + Radix UI + framer-motion
  + Supabase (graceful no-op fallback when env vars absent).
- **External URL** (preview): `https://a1e4285d-ebc3-4f75-b186-393a24c16937.preview.emergentagent.com`

## What was done in this session (2026-01)
- Cloned the public repo and copied into `/app`.
- Installed PostgreSQL 15 + Redis 7 (apt), created `credupe`/`credupe`
  superuser + `credupe` database.
- Installed backend yarn deps (NestJS, Prisma, BullMQ, etc.), Python deps,
  and `emergentintegrations`.
- Created `/app/backend/.env` with DATABASE_URL, REDIS_URL, JWT secrets,
  CORS, throttling, EMERGENT_LLM_KEY.
- Created `/app/frontend/.env` with REACT_APP_BACKEND_URL +
  NEXT_PUBLIC_BACKEND_URL pointing to the preview ingress.
- Ran `prisma generate` + `prisma db push` (schema in sync, no prior
  migrations).
- Ran `yarn prisma:seed` — seeded admin / employee / customer / partner /
  5 lenders / 50 products.
- `yarn build` succeeded for both NestJS (`dist/main.js`) and Next.js
  (`.next/`).
- Restarted supervisor (`backend` + `frontend`). Verified:
  - `GET /api/v1/health` → `{success:true, data:{status:"ok", db:"ok", cache:"ok"}}`
  - `GET /api/v1/lenders` → 5 seeded lenders.
  - `POST /api/v1/auth/login` (admin) → returns JWT access + refresh tokens.
  - Frontend homepage renders correctly (Credupe branding, hero, credit-score
    section, Credu AI chat widget).

## Test Credentials
See `/app/memory/test_credentials.md`.

## Mocked / Disabled
- **SMS & email providers** — OTP returns `devOtp` in response when
  `NODE_ENV !== production`. **MOCKED**.
- **S3 / R2 storage** — falls back to `/api/v1/documents/mock-upload/:key`
  until `S3_*` env vars set. **MOCKED**.
- **Lender integrations** — all 5 lenders default to `integrationMode: "mock"`.
- **Supabase** — frontend has a graceful no-op client; auth uses the NestJS
  `/api/v1/auth/*` endpoints, not Supabase.
- **Credu AI chat** — LIVE via Emergent LLM key (Claude Sonnet 4.5).

## Next Action Items / Backlog
- P1: Wire real SMS/email provider (Twilio + SendGrid / Resend) and remove
  the dev-OTP echo.
- P1: Set up real S3/R2 bucket and populate `S3_*` env vars to enable
  document uploads end-to-end.
- P2: Add a dedicated `prisma/migrations/` history (currently we use
  `db push`; production needs versioned migrations).
- P2: End-to-end testing pass (loan application state machine, partner
  bulk-lead upload, analytics endpoints).
- P3: Cloudflare Workers backend (`/app/cloudflare-backend`) is a
  parallel implementation — decide which one to ship and remove the other,
  or keep both behind a feature flag.
