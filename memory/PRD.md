# Credupe — Preview & Build

## Original Problem Statement
> `git@github.com:maheshmehta79/Credupe-july26.git` — please preview and build.
> (Resolved via public HTTPS: `https://github.com/maheshmehta79/Credupe-july26.git`)
>
> Follow-up: Take inspiration from the Urban Money mobile-app partner login /
> dashboard and add a similar experience to Credupe — OTP-based onboarding
> (mobile + email), partner-code creation, KYC document upload, partner
> earnings & commission transparency, and a leaderboard.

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
- **Frontend**: Next.js 15.3.9 (App Router) + Tailwind + Radix UI +
  framer-motion. BFF layer in `src/app/bff/*` proxies SPA → NestJS while
  managing httpOnly auth cookies.
- **External URL** (preview): `https://a1e4285d-ebc3-4f75-b186-393a24c16937.preview.emergentagent.com`

## What's been implemented

### Session 1 (2026-01) — Initial preview/build
- Cloned the public repo and copied into `/app`.
- Installed PostgreSQL 15 + Redis 7, created `credupe`/`credupe` DB.
- Installed backend yarn deps, Python deps, `emergentintegrations`.
- Wrote `/app/backend/.env` and `/app/frontend/.env`.
- `prisma db push` + seed (admin/employee/customer/partner + 5 lenders + 50 products).
- Built NestJS and Next.js. Verified health, lenders, login, homepage render.

### Session 2 (2026-01) — Urban-Money-inspired Partner experience
- **Schema additions** (`/app/backend/prisma/schema.prisma`):
  - `PartnerProfile`: added `partnerCode` (unique, `CRD-PAxxxxx`), `email`,
    `mobile`, `address`, `gstNumber`, `panNumber`, `bankAccount` (Json),
    `tier` (PartnerTier enum), `onboardingStep` (PartnerOnboardingStep enum),
    `mobileVerifiedAt`, `emailVerifiedAt`, `agreementSignedAt`, `activatedAt`.
  - New `CommissionRule` table (one row per `LoanType`, admin-editable
    `PERCENT` or `FLAT` payouts).
- **New backend modules** (all under `/api/v1/`):
  - `POST /partner-onboarding/start` — captures contact, returns 30-min
    onboarding token (JWT, audience-bound).
  - `POST /partner-onboarding/otp/request` — sends OTP via mobile or email
    (MOCKED — `devOtp` echoed in dev). Channel destination must match the
    onboarding token.
  - `POST /partner-onboarding/otp/verify` — flips `mobileVerified` /
    `emailVerified` flag inside a refreshed token.
  - `POST /partner-onboarding/finalize` — only succeeds when both channels
    are verified. Creates User+PartnerProfile, auto-generates
    `CRD-PAxxxxx`, creates Document rows from `kycDocuments[]`, returns
    JWT tokens.
  - `GET /partner-dashboard/home` — KPI tiles + funnel + rank.
  - `GET /partner-dashboard/earnings` — summary by status, monthly trend,
    recent commissions with lead info, transparent rate-card.
  - `GET /partner-dashboard/leaderboard?metric={disbursed|leads|commission}`
    — ranked partners, highlighted `me` row.
  - `GET /partner-dashboard/documents` — partner's KYC docs.
  - `GET/PUT/DELETE /commission-rules[/:loanType]` — admin CRUD (partners
    can read their rate card).
- **Seed updates**: 11 commission rules (PL 1.20%, HL 0.50%, LAP 0.80%,
  BL 1.50%, CL 0.70%, UCL 0.90%, TW 1.20%, EL 0.60%, GL 0.50%, ML 2.00%,
  CC ₹1,500). Demo partner `partner@credupe.local` now has full
  GST/PAN/bank-account/address. 7 demo leads + commissions seeded so the
  dashboard shows real numbers (₹1.36 L earned, 5 conversions, 71%
  conversion rate, rank #1).
- **Frontend rewrites**:
  - `/partner-gateway` → 7-step Urban-Money-style wizard
    (Contact → Mobile OTP → Email OTP → Business → KYC Docs → Bank →
    Success). Dev-OTP autofill banner. Hidden file inputs per KYC slot,
    metadata sent to `finalize` so wizard works unauthenticated.
  - `/partner-dashboard` → 5-tab layout (Overview, Earnings, Leaderboard,
    Documents, Profile). Tier badge (Bronze/Silver/Gold/Platinum), KYC
    pill, partner-code copy button, KPI tiles, recent commissions table
    with status pills, rate card grid, 3-metric leaderboard with rank #1-3
    trophies + "your rank" highlight card, masked bank account on Profile.
  - Login flow: PARTNER role now redirects to `/partner-dashboard` post-login.
  - New BFF route `/bff/auth/partner-onboarding-finalize` so finalize sets
    httpOnly cookies the same way login does.
  - Reusable `.input` utility class added to `globals.css`.

### Verification
- **Backend pytest**: 15/15 PASS (`/app/backend/tests/test_partner_onboarding_and_dashboard.py`).
- **UI end-to-end (testing agent iter 3)**: 100% — wizard creates
  CRD-PA00005, KYC docs end up in the new partner's `/partner-dashboard/documents`.
- **Live preview**: confirmed via screenshots — Overview/Earnings/Leaderboard
  tabs all render with real seeded data.

## Test Credentials
See `/app/memory/test_credentials.md`.

## Mocked / Disabled
- **SMS & email OTP delivery** — `devOtp` echoed in non-production responses.
  Wire Twilio + Resend/SendGrid later. **MOCKED**.
- **S3 / R2 storage** — wizard collects file metadata only; backend records
  a synthesized `storageKey` so admins can wire real uploads later. **MOCKED**.
- **Lender integrations** — all 5 lenders default to `integrationMode: "mock"`.
- **Supabase** — frontend has a graceful no-op client; auth uses NestJS.
- **Credu AI chat** — LIVE via Emergent LLM key (Claude Sonnet 4.5).

## Next Action Items / Backlog
- P1: Wire real SMS (Twilio) + email (Resend/SendGrid) so OTPs go out for production.
- P1: Provision Cloudflare R2 (per user's earlier note) and switch the
  KYC step to direct-PUT uploads. Backend already records storageKey shape.
- P2: Admin UI to edit `CommissionRule` rows from the existing
  `/admin-dashboard` (API ready at `PUT /api/v1/commission-rules/:loanType`).
- P2: Replace `generatePartnerCode` read-then-write loop with a Postgres
  SEQUENCE so we don't race under load.
- P3: Tier auto-promotion job (Bronze→Silver→Gold→Platinum) based on
  rolling-90-day disbursed amount + lead conversion.
- P3: Partner UTM-link generator + WhatsApp share (Urban Money Utility
  Tools parity).
- P3: Refactor PartnerGateway.tsx (892 lines) into smaller files
  (StepShell, OtpStep, DocSlot extracted).
