# GDAS Operations Platform

Internal web app for Green Development and Agro-Allied Services Limited. Read `CLAUDE.md` and `docs/README.md` first;
current status is in `docs/PROGRESS.md`.

## Quick start

Needs Node 24 (22.19+ to run integration tests), pnpm, and Docker for the dev services.

```
cp .env.example .env
pnpm install
docker compose up -d      # postgres, redis, minio, mailpit
pnpm dev                  # api :3000, worker, web http://localhost:5173
```

Mailpit inbox: http://localhost:8025 · MinIO console: http://localhost:9001 (minioadmin / minioadmin)

## Commands

| Command | What it does |
|---|---|
| `pnpm lint` / `pnpm format:check` / `pnpm typecheck` | Static checks (zero warnings) |
| `pnpm test` | Unit and component tests (Vitest) |
| `pnpm test:int` | Integration tests against real Postgres and Redis (Testcontainers, needs Docker) |
| `pnpm test:e2e` | Playwright smoke tests (first time: `pnpm exec playwright install chromium`) |
| `pnpm build` | Build shared, api and web |
| `pnpm db:validate` / `pnpm db:migrate` | Prisma |
