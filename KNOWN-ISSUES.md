# KNOWN ISSUES

Honest list of known weaknesses, ordered by how likely they are to bite.
Everything here is cosmetic or edge-case for a demo; nothing blocks play.

## Race conditions

### Stale AI response can leak into a new round

- **Where**: `backend/src/ws/handlers.ts` (the `.then()` guard after `impersonate`).
- **What happens**: the AI call can take up to 15 s. If the answerer leaves
  mid-forging, the round aborts and the room returns to `waiting`. If players
  start a *new* round within that 15 s window and the RNG picks the **same
  person as answerer again**, the stale response passes both checks
  (`phase === "forging"` + `answererId === answerer.id`) and the old question's
  forged text gets shuffled into the **new** round's slots.
- **Impact**: players see a bluff that answers the previous question. Self-heals
  at the reveal (the round still scores normally). Low probability, low damage.
- **Fix**: capture `const roundAtLaunch = room.round` before the await and also
  require `room.round === roundAtLaunch` in the guard. ~2-line change.

## Resource growth

### Rooms are never deleted

- **Where**: `backend/src/rooms/RoomManager.ts` — `this.rooms` is an unbounded
  `Map`; nothing sweeps empty/old rooms.
- **What happens**: every room ever created (plus its `departed` seat memory
  and `playedQuestions` history) stays in RAM until process restart.
- **Impact**: a room is a few KB, so a demo or a weekend is invisible. Months
  of uptime with many rooms would slowly grow memory.
- **Fix**: `lastActivity` timestamp on `Room`, swept by a `setInterval` that
  deletes rooms idle > 2 h (guard: skip rooms with live players).

## Shared-state quirks (by design, but worth knowing)

### Rooms can draw the same question at the same time

- **Where**: `backend/src/db/store.ts` `pickQuestion()` — the avoid-repeat list
  (`playedQuestions`) is **per room**, passed as `exclude`, but there is no
  global reservation.
- **Impact**: two concurrent rooms can show the same question. Different
  players, so nobody notices. Not worth fixing.

### Roasts rotate globally, not per room

- **Where**: `store.ts` `pickRoast()` — LRU by `used_at` across all rooms.
- **Impact**: the same quip will not repeat back-to-back anywhere, but two
  rooms can still reveal the same roast in the same minute. Cosmetic.

## Operational (demo-day awareness)

### A backend restart destroys all live rooms

- Game state is memory-only (by design — no persistence of rooms/scores).
- Redeploying `docker compose up -d --build` mid-session kicks every player
  out with "room not found" on reconnect (room codes are RNG, not recreated).
- **Rule**: don't rebuild/restart while anyone is playing. The 30-min seat
  memory only helps if the *room* survives — it does not survive restarts.

### AI provider hiccups degrade to the decoy

- Any AI timeout/HTTP error serves `DECOY_BLUFF` ("honestly? i'd rather not
  say, but… probably that.") and the round stays playable.
- Many rooms forging simultaneously = parallel API calls with **no local rate
  limiter**; a provider-side 429 would surface as a wave of decoys, not errors.

### Funnel path adds rLim as a dependency

- Internet players go down when rLim reboots (LAN play unaffected).
- The `amifwd` socat forwarder on rLim and the funnel config both persist
  across reboots, so recovery is automatic — just wait for rLim to come back.
- The admin panel (`127.0.0.1:8083` on sLim) is not reachable through the
  funnel, by design.

## Verified OK (no action needed)

- **Room isolation**: all game state (players, phase, slots, real answer,
  facts) is per-`Room` instance; handlers only ever touch `conn.room`.
- **Secret-slot integrity**: `candidates` are sent only to the asker's socket;
  broadcast channels never include slot layout.
- **Mid-round disconnect**: `abortIfMidRound` resets cleanly and the in-flight
  AI result is discarded when the room state no longer matches (except the
  stale-round race above).
- **WS message hygiene**: unparsable input → `error` message, no crash; answers
  and names are length-capped.
