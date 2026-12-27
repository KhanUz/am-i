<div align="center"><img src="assets/icon.svg" width="64" height="64" alt=""></div>

# am i

Talk in a room with friends; an AI quietly builds a profile of each player from
everything they type and reads its guesses back into the chat.

## Layout

```
backend/    Express + TypeScript + ws (REST for room create/inspect, WS for play)
frontend/   Vite + React + TypeScript (lobby + room UI)
```

Game rules, roles and the round flow live in [GAMEPLAY.md](GAMEPLAY.md).

## Run (dev)

```sh
npm install        # root, installs both workspaces
npm run dev        # backend :8080, frontend :5173 (proxies /api and /ws)
```

Open http://localhost:5173 in two tabs/windows:

1. Enter a name → **create room** → note the 4-letter code.
2. Second tab: enter a name → type the code → **join** (max 5 players).
3. Send messages — everyone sees the chat, and an `ai_response` follows each
   message (a growing read on the sender, based on everything they've typed).

## Run (docker)

```sh
docker compose up -d --build
```

One exposed port: **http://localhost:8080** — nginx serves the UI and proxies
`/api` + `/ws` to the backend, which stays internal. AI settings come from
`backend/.env` via `env_file`; edit it and rerun `docker compose up -d` to
apply. Logs: `docker compose logs -f backend`.

> Port note: 8081 is taken by metube on this machine; am-i uses 8080.

## AI config

`backend/.env` (see `.env.example`):

```
AI_API_KEY=...      # any OpenAI-compatible key
AI_MODEL=...        # e.g. gpt-4o-mini
AI_BASE_URL=https://api.openai.com/v1
```

With no key/model set the backend runs in **decoy mode**: instead of calling
out, each message gets a placeholder `[decoy]` response, flagged with
`decoy: true` in the protocol and badged in the UI.

## Protocol

Shared shape lives in `backend/src/protocol.ts` and `frontend/src/protocol.ts`
(duplicated for the prototype — move to a shared package if it grows).

REST:

- `POST /api/rooms` → `{ code, maxPlayers }`
- `GET /api/rooms/:code` → `{ code, players, maxPlayers }` | 404

WebSocket (`/ws`), JSON frames:

| direction | type | payload |
|---|---|---|
| c → s | `join` | `{ room, name }` |
| c → s | `submit_answer` | `{ text }` (answerer, while a question is open) |
| c → s | `submit_guess` | `{ choice: "a" \| "b" }` (asker, while guessing) |
| c → s | `next_round` | `{}` |
| s → c | `joined` | `{ room, you, players, maxPlayers }` |
| s → c | `player_joined` / `player_left` | `{ player, players }` |
| s → c | `state` | full snapshot (on join / after a mid-round abort) |
| s → c | `round_start` | `{ round, asker, answerer, question, yourRole }` |
| s → c | `awaiting_guess` | `{ candidates: [string, string] \| null }` |
| s → c | `reveal` | `{ round, asker, answerer, reveal: { …, roast } }` |
| s → c | `error` | `{ message }` |

## Daily content (DB)

Questions and reveal roasts come from a small SQLite DB — the backend only
reads it; you fill it daily:

```sh
npm run db add-question "What's the most embarrassing song on your playlist?"
npm run db add-roast miss "Do you even know that person?"
npm run db add-roast hit  "I guess you are lucky."
npm run db ls questions
npm run db stats
```

File: `backend/data/am-i.db` (`DB_PATH` to override; seeded with starter
content on first boot). In docker it lives in the `ami-db` volume.

## Verify without a browser

```sh
npm run smoke      # starts nothing; run against a dev server
                   # (backend must be up: npm run dev:backend)
```

Creates a room, connects two players, plays a full round off the content DB
and asserts the `reveal` carries a roast from the DB.

## Next phase

- AI-generated questions related to each other (questions are currently DB-served).
- AI impersonation of the answerer (currently the placeholder fake).
- Prompt compaction once a player's `facts` history grows large.
- Persistence (rooms/players are in-memory and die with the process).
