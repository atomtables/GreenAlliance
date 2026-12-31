# AGENTS.md

Persistent administrative rules, local environment conventions, and development workflows for **The Green Alliance** (`frcteamalliance`).

## Administrative & Environment Configuration

### Runtime Mode (Dev Build Only)
- Always run the Vite dev server (`npm run dev`, which runs `vite dev --host` on port `5173`).
- **Never** run or serve the production build (`node -r dotenv/config build/index.js`, `npm run preview`, or anything under `build/`) for live local sessions.

### External / mDNS / LAN Access
The live dev server must be reachable from hostnames outside `localhost`, including the host's mDNS domain and LAN IP:
- **mDNS:** `http://adiths-sacrificial-lamb.local:5173`
- **LAN IP:** `http://192.168.1.22:5173`
- **Local:** `http://localhost:5173`

Requirements to keep external access and login working:
- Keep `server: { host: true, allowedHosts: true }` in `vite.config.js` so Vite 6 accepts non-`localhost` `Host` headers.
- Keep session cookie `secure` flags in `src/lib/server/auth.ts` (`setSessionTokenCookie`, `deleteSessionTokenCookie`) conditional on HTTPS (`event.url.protocol === 'https:'` or `x-forwarded-proto === 'https'`). SvelteKit defaults cookies to `Secure` for every hostname except `localhost`, which breaks login over HTTP on `.local` and LAN domains.
- Avoid hardcoding `localhost` URLs in application code or tests when a relative URL or `event.url.origin` can be used.

### Standard Dev Credentials (`.env`)
- **Admin (`Role.administrator`):** `MOD_USER=atomtables`, `MOD_PASS=password`
- **Regular user (`Role.member`):** `REG_USER=abominablepug`, `REG_PASS=password`

### Database & Local Setup Procedure
1. Create `.env` from `.env.example` with:
   - `DATABASE_URL=postgresql://postgres:password@localhost:5432/postgres`
   - `MOD_USER=atomtables` / `MOD_PASS=password`
   - `REG_USER=abominablepug` / `REG_PASS=password`
   - `NODE_ENV=development`
   - `UPLOAD_DIR` set to an existing writable absolute directory (e.g. `/home/atomtables/GreenAlliance/public`)
2. Start PostgreSQL via Docker Compose:
   ```bash
   docker compose up -d
   ```
   This starts container `greenalliance-db-1` on port `5432` (defined in `docker-compose.yml`).
3. Install dependencies, migrate, and seed:
   ```bash
   npm install
   npm run db:migrate
   npm run db:seed
   ```
4. **Re-seeding an existing dev database:** Clear seeded tables first because `seed.mts` inserts subteams without `onConflictDoNothing()`. Never run `seed.mts` in production.
   ```bash
   docker exec greenalliance-db-1 psql -U postgres -c "TRUNCATE TABLE session, users, subteams CASCADE;"
   npm run db:seed
   ```
5. Start the dev server:
   ```bash
   npm run dev
   ```

## Procedure to Add On (Feature Development)

### Database Schema & Migrations
- Define or edit tables in `src/lib/server/db/schema/` and re-export them from `src/lib/server/db/schema.ts`.
- Generate and apply migrations with:
  ```bash
  npm run db:generate
  npm run db:migrate
  ```
- Update `seed.mts` if default dev data is needed for the new schema.

### Roles, Permissions, and Routes
- Add any new roles or permissions in `src/lib/types/types.ts` (`Role`, `Permission`).
- Register route access rules in `src/sitemap.ts` (`routeRules`, enforced by `src/hooks.server.ts`).
- Place authenticated pages under `src/routes/(protected)/` so they inherit auth and Terms of Service checks from `src/routes/(protected)/+layout.server.ts`.
- Place backend endpoints under `src/routes/api/`.
- Note: administrators (`Role.administrator`) are granted all permissions dynamically in `src/hooks.server.ts`.

### Auth & Session Handling
- Use the helpers in `src/lib/server/auth.ts` (`validateSessionToken`, `setSessionTokenCookie`, `deleteSessionTokenCookie`, `cleanUserFromDatabase`).
- Do not set `auth-session` cookies manually or return raw database user rows to the client.

### Frontend / UI
- Use Svelte 5 runes (`$props`, `$state`, `$derived`, `$effect`).
- Reuse shared UI components from `src/lib/components/`.
- Add navigation entries in `src/routes/+layout.svelte` when introducing top-level sections.

### Testing & Verification
- Add UI tests under `tests/page/` and API/server tests under `tests/server/`.
- Run the Playwright test suite with `npm run tests` (`npx playwright test`).
- Verify interactive and authentication flows over `http://adiths-sacrificial-lamb.local:5173` — not only `http://localhost:5173`.

## Procedure to Add On to `AGENTS.md`

Treat this file as the persistent source of truth for administrative rules, environment conventions, and workflows. When updating it:
1. Place new directives in the matching section (or add a concise new section if the topic is distinct).
2. Replace or update any superseded rule so there are no contradictions.
3. Reference the exact config files, source paths, or npm scripts that enforce each rule.
4. Keep entries short, actionable, and verifiable.
