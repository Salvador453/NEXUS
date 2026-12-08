# NEXUS 4.0 — Personal Finance

NEXUS 4.0 is the next version of the existing React + Vite + Capacitor client and Express + PostgreSQL API.

## Stack
- Client: React, TypeScript, Vite, Capacitor 6
- Server: Express, TypeScript, PostgreSQL
- Android build: GitHub Actions workflow in `.github/workflows/android.yml`

## Build
```bash
npm install --include=dev
npm run build
```

## Run server
```bash
npm start
```

## Important deployment notes
- Keep the existing Render PostgreSQL database and all current environment variables.
- Do not delete or recreate the database. NEXUS 4.0 database changes are additive (`CREATE TABLE IF NOT EXISTS` and `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`). Existing user accounts, transactions, wallets and shifts are retained.
- Keep `DATABASE_URL`, `JWT_SECRET`, `OPENAI_API_KEY`, and `NODE_ENV` configured in Render. Never put secrets in the repository.
- Render build command: `npm install --include=dev && npm run build`
- Render start command: `npm start`

## Current implementation scope
The first NEXUS 4.0 foundation includes the five-section UI, custom accounts, transactions, internal transfers, workplaces, calendar month view, shift entry, goals, category budgets, analytics summaries, server-side persistence and JSON export. Salary payout records are stored separately and also create a real income transaction on the selected account.

Some approved items still require a dedicated follow-up implementation before calling the product complete: custom cycle-template editor and preview/overlap validation, week/day calendar views, email verification and password-reset mail delivery, Android biometric plugin wiring with secure PIN fallback, scheduled cloud backups and restore/import validation, native local notifications, and the full category-budget warning workflow.
