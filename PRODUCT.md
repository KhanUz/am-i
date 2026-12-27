# Product

## Platform

web

## Users

Remote friends playing together across the internet, usually with voice chat
running alongside. Each player opens the app in their own browser window;
rooms are shared as a short code. Secondary audience: none confirmed.

## Product Purpose

A social-deduction party game. The AI asks a question, one player answers
honestly and privately, the AI then writes a fake answer impersonating that
player, and another player must spot the real one. Success = players being
fooled (or seeing through the forgery) often enough that each round is fun
and the AI's "read" on each person visibly sharpens over time.

## Positioning

The AI builds a growing profile of each player from everything they type
(their accumulated answers) and impersonates them with it — not a fixed
question bank with canned wrong answers. The deception is personalized,
which a plain trivia/quiz clone could not truthfully copy.

## Operating Context

- Played in voice chat (Discord/calls) while the app handles the game state.
- Rooms are created ad-hoc and shared by 4-letter code; no accounts.
- Hosted on the public internet; players arrive by link or code only.

## Capabilities and Constraints

- 2–5 players per room (server-enforced); roles per round: asker, answerer,
  spectators; roles re-shuffle every round.
- Full round loop shipped: waiting → question → guessing (anonymous slots
  A/B) → reveal → next round; scoring: asker +1 for spotting, answerer +1
  for fooling.
- Questions and reveal roasts come from a SQLite content bank
  (backend/src/db/store.ts, `npm run db` admin script); AI question/answer
  generation is the next phase — currently a placeholder AI answer string is
  used and no external AI key is wired.
- Rooms are in-memory: a backend restart drops running games (accepted for
  now).
- Deployed via docker compose on the home server (port 8080) behind an
  nginx proxy; intended to be reachable publicly later.

## Brand Commitments

- Current wordmark "am i" is **not binding** — the user is open to renaming
  and has not decided (explicitly undecided fact).
- Snarky reveal quips ("roasts") exist and are liked, but the voice is not
  confirmed as a binding commitment.

## Evidence on Hand

- Working deployed app (docker compose, http://localhost:8080) — full game
  verified end-to-end via automated browser runs.
- GAMEPLAY.md (rules, protocol), README.md (stack, run/deploy docs).

## Product Principles

1. The room is the product — joining by code must be friction-free; no
   accounts, no setup beyond a name.
2. Deception is personal — the AI's fake answers must sound like the
   specific player, sharpening with everything they've typed.
3. Readable at a glance in voice chat — one glance while talking should
   tell a player whose turn it is and what they must do.
4. Content is supply, not code — questions/roasts are data the host feeds
   the game, so play stays fresh without redeploying.

## Accessibility & Inclusion

No established standard yet. Noted needs: readable contrast in the dark
theme, keyboard-reachable controls (already using focus-visible), and text
that survives long sessions in small windows (players often share screen).
