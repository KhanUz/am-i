# AGENTS.md

## Repo map

- npm workspaces: `backend/` (Express 5 + `ws` + TypeScript, ESM) and `frontend/` (Vite 6 + React 19 + TS). Node **22+** is required (`node:sqlite`; Docker uses `node:22-alpine`).
- `admin/` is **not** a workspace: a dependency-free `admin/server.mjs` serving a content-deck UI + JSON API (`/api/state`, `/api/questions`, `/api/roasts`, `/api/health`) over the same SQLite schema. Compose publishes it only on host `127.0.0.1:8083` (container listens on 8081); there is no auth.
- Rooms, players, scores and accumulated `facts` live in memory (`backend/src/rooms/`); only the content SQLite DB persists. Restarting the backend drops all live rooms.
- `.agents/skills/` contains vendored third-party skill bundles (tracked via `skills-lock.json`), not app code. `docs/html-in-canvas-overview.md` is a saved external spec copy; `temp/` is untracked scratch.

## Commands

- Install deps from repo root: `npm install`.
- Typecheck: `npm run typecheck` (backend `tsc --noEmit`, frontend `tsc -b --noEmit`). No lint, formatter, or unit-test suite is configured.
- Build: `npm run build` (backend `tsc` → `backend/dist`; frontend `tsc -b && vite build`).
- Dev: backend `:8080`, frontend `:5173` (Vite proxies `/api` and `/ws`). Root `npm run dev` uses POSIX `&`/`wait` and breaks in Windows cmd/PowerShell — run `npm run dev:backend` and `npm run dev:frontend` in separate shells.
- Smoke test: start the backend (or `docker compose up`), then `npm run smoke` from root. It targets `BASE` (default `http://localhost:8080`), creates a real room, plays one full round, and requires content from the DB; allow up to ~20s for the AI/forging step.
- Content CLI: defined only in `backend/` (`backend/scripts/db.mjs`). README's root `npm run db` is **not** defined at root — use `npm run db --workspace backend -- <args>` or run inside `backend/`. Commands: `add-question "..." [--day YYYY-MM-DD]`, `add-roast hit|miss "..."`, `ls questions|roasts`, `rm-question|rm-roast <id>`, `stats`. It auto-builds the backend if `dist/db/store.js` is missing.
- Docker: `docker compose up -d --build` exposes only nginx on host `:8080` (API/WS proxied internally); admin is on host loopback `:8083`. Compose's `env_file: ./backend/.env` must exist (create an empty file for decoy mode). Content DB persists in the `ami-db` volume. Host `8081` is used externally (metube).

## Architecture / gotchas

- Protocol types are duplicated in `backend/src/protocol.ts` and `frontend/src/protocol.ts` — change both together. `GamePhase` includes `forging` (while `impersonate()` is in flight), which is missing from the README/GAMEPLAY protocol tables.
- Backend flow: `server.ts` (REST + `/ws` upgrade) → `ws/handlers.ts` (messages, broadcasts, AI call) → `rooms/Room.ts` (per-room state, role/slot shuffles, scoring, 30-min seat restore by name) → `db/store.ts` (SQLite content, seeded on first boot). Content picking: today's questions first, then older ones, per-room no-repeat until exhausted; roasts rotate globally least-recently-used. `ai/client.ts` calls any OpenAI-compatible `/chat/completions`; missing `AI_API_KEY`/`AI_MODEL` or any failure returns `DECOY_BLUFF` so the round stays playable.
- Security invariant: answer slots are shuffled server-side; `candidates` go only to the asker's socket (others receive `null`) and must never be broadcast.
- Frontend: `useRoom.ts` owns WS connect/reconnect backoff and localStorage session (`ami:last`, 30-min rejoin); `App.tsx` renders phases/cards; `sfx.ts` synthesizes all WebAudio cues (no sound assets); `ShaderBackground.tsx` is the WebGL mood background.
- `frontend/src/ShaderFilter.tsx` wraps `<App />` in an experimental HTML-in-Canvas filter (verified on Chrome 159). Default-on: it boots a pass chain (`crtwave` — crt look with the dreamwave swell gated on `u_loading`) with no URL param; the pill's shaders on/off button persists via `localStorage["shaders:enabled"]`. Keep both `content="drawable"` and `layoutsubtree` on the capture canvas; early frames may throw "No cached paint record" and are retried; persistent capture failure/context loss ejects to plain DOM. `?nofilter` bypasses the engine; `?filter=<name>` previews a single `/shaders/filters/<name>.frag` (only `overlay-test` has a fallback fragment; `u_loading` is the engine-driven swell App raises while connecting/forging). Read `frontend/public/shaders/filters/README.md` before changing this pipeline.
- Env vars: `PORT` (default 8080), `MAX_PLAYERS_PER_ROOM` (default 5), `DB_PATH` (default `data/am-i.db`, relative to CWD), `AI_API_KEY`, `AI_MODEL`, `AI_BASE_URL` (default `https://api.openai.com/v1`).

## Conventions / docs

- UI copy and comments use poker-fiction language (caller/asker, hand/answerer, rail/spectator; "the house"), lowercase wording, and `F<number>` product-finding tags — preserve those tags when editing nearby.
- `GAMEPLAY.md` and `PRODUCT.md` lag the code on AI wiring and the `forging` phase; `KNOWN-ISSUES.md` records known races/operational gaps (notably stale AI responses after a mid-round abort, and an unbounded room `Map`). Trust code/config when docs differ. `PRODUCT.md` also notes the "am i" name is not binding.
- Backend TS is strict ESM (`NodeNext`) with `.js` extensions on relative imports. `frontend/tsconfig.tsbuildinfo` is tracked and can change after `tsc -b`/typecheck.
- Never commit `backend/.env` or `backend/data/` (both gitignored).
