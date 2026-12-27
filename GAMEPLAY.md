# am i — gameplay

A room game for **2–5 players**. The AI asks a question about one player; that
player answers honestly; the AI writes a fake answer impersonating them; and
another player has to call the bluff.

> Prototype note: the AI question and AI answer are **placeholder strings**
> in this phase. The state machine, roles and reveal are fully wired so the
> AI calls (next phase) can be dropped into `ai/client.ts` without touching
> the game flow.

## Roles

| role (UI name) | internal name | who | what they do |
|---|---|---|---|
| **the caller** | `asker` | picked at random each round | two answers, one is the house's bluff — call it |
| **the hand** | `answerer` | picked at random (≠ caller) | answers the question **honestly**; the house then bluffs in their voice — only they + the server see the answer |
| **the rail** | `spectator` | everyone else (rooms of 3–5) | watches the action |

Poker vocabulary, because the game *is* a bluff: the house deals the
question, the hand plays it straight, the house raises with a fake, and the
caller has to know which is real. Roles re-shuffle every round — in a
2-player room the same two players keep trading seats, but the swap is
random, so nobody settles into a fixed role.

## Scoring

One point per reveal: **the caller** earns it by calling the bluff, **the
hand** by getting their bluff through. Scores ride along on every
`player_joined` / `player_left` / `reveal` payload (`players` is sorted,
highest first). There is no persistent scoreboard in the header — the
standings show on the verdict card after each round (`you 2 · sam 1`).

## Round flow

```
waiting → question → guessing → reveal → (next round) → waiting …
```

1. **waiting** — players join by room code. A round starts automatically once
   2 players are seated (or anyone presses *start round / next round*).

2. **question** — the AI produces a question (served from the SQLite content
   DB — `backend/data/am-i.db`, one `questions` row per day; falls back to the
   placeholder string when the DB is empty). Everyone sees it. Only the
   the hand gets an input card; their typed answer is locked in and stored in
   their growing `facts` profile (used later for AI impersonation).

3. **guessing** — the server shuffles the real answer and the house's bluff
   (currently `"placeholder ai answer"`) into anonymous slots **A / B**.
   Only the caller sees the slot cards; everyone else gets a waiting card.
   The slot layout lives only on the server — clients can't peek.

4. **reveal** — the caller picks a slot. Everyone learns:
   - which slot was real,
   - whether the caller called it (`correct: true/false`),
   - the real answer vs the house's bluff, side by side,
   - an AI quip on the result (`roast`) — pulled from the DB's `roasts` table:
     a `hit` line when the caller saw through the bluff ("I guess you are
     lucky."), a `miss` line when they got fooled ("Do you even know that
     person?"). Rotated least-recently-used so lines don't repeat back-to-back.

5. **next round** — anyone can trigger it; roles re-shuffle, `round` increments.

## Edge cases

- **The hand or caller disconnects mid-round** → the round aborts, everyone is
  sent a fresh `state` snapshot, back to *waiting*. A new round can start once
  two players are seated again.
- **Duplicate `next_round` clicks** → guarded server-side; only one round
  launch goes through.
- **Room full** → join is refused (limit from `MAX_PLAYERS_PER_ROOM`, default 5).

## Protocol additions

New client → server:

| type | from | payload |
|---|---|---|
| `submit_answer` | answerer | `{ text }` |
| `submit_guess` | asker | `{ choice: "a" \| "b" }` |
| `next_round` | anyone | `{}` |

New server → client:

| type | when | payload |
|---|---|---|
| `state` | on join / after abort | full snapshot: `{ phase, round, asker, answerer, question, candidates?, reveal }` |
| `round_start` | round launches | `{ round, asker, answerer, question, yourRole }` |
| `awaiting_guess` | answer locked | `{ candidates: [string, string] \| null }` — two texts for the asker only, `null` for others |
| `reveal` | asker picked | `{ round, asker, answerer, reveal: { realSlot, chosenSlot, correct, realText, aiText, roast } }` |

## Daily content (questions + roasts)

Questions and reveal quips live in a small SQLite DB (`node:sqlite`, no
dependency): `backend/data/am-i.db` by default (`DB_PATH` to override;
created and seeded on first boot). The backend only **reads** — you fill it:

```sh
npm run db add-question "What's a hill you'd die on?"
npm run db add-roast miss "Do you even know that person?"
npm run db add-roast hit  "I guess you are lucky."
npm run db ls questions   # * marks today's
npm run db stats
```

- `questions(day, text)` — today's rows are served first (random), then older
  ones; a room never sees the same question twice until the pool is exhausted.
- `roasts(kind, text)` — `hit` (caller was right) / `miss` (played), rotated
  least-recently-used across all rooms.
- In docker the DB lives in the `ami-db` volume, so daily content survives
  rebuilds; manage it from inside the container or via `DB_PATH`.

## UI shape

Card-based, not chat. Per phase:

- **waiting** — a centered card with seat count and *start round*.
- **question** — question card (kicker: *the ai asks*), then either the
  the hand's textarea card or a waiting card.
- **guessing** — question card + two big slot cards (A/B) for the caller;
  waiting card for everyone else.
- **reveal** — verdict card (green = saw through it, red = fooled), two
  answer cards side by side (real vs bluff), *next round* button.

The header keeps the room code as a click-to-copy pill plus dedicated
*copy code* / *copy link* buttons.

## Next phase (AI)

1. Replace the placeholder question in `ws/handlers.ts` with
   `generateQuestion(room)` — questions should relate to earlier rounds and
   sharpen as `facts` accumulate.
2. Replace `AI_ANSWER_PLACEHOLDER` with `impersonate(answerer.facts, question)`
   (protocol names stay `asker`/`answerer` — only the UI wording changed).
3. Both live in `ai/client.ts`, behind the same decoy fallback used before.
