# AI prompts

`client.ts` reads these files at runtime — one **system** prompt (the
impersonation rules) and one **user** template (the round's content) per
language. No restart needed after an edit: files are re-read on every
forging call, in dev (tsx reads `src/`) and in the container (`dist/`).

## Files

| file            | role                                            |
| --------------- | ----------------------------------------------- |
| `system.<lang>.txt` | full system prompt for that language         |
| `user.<lang>.txt`   | user-message template, placeholders filled in code |

## Placeholders (user templates only)

- `{{QUESTION}}` — this round's question
- `{{PLAYER}}` — the answerer's name
- `{{FACTS}}` — numbered list of everything the player has said so far;
  filled with a localized "(nothing yet…)" line when empty (that one
  string lives in `client.ts` — it's glue, not prompt copy)
- `{{REAL_ANSWER}}` — the answerer's real answer this round
- `{{BLUFF_COUNT}}` — how many bluffs to write

Replaced in a single pass, so an answer containing `{{…}}` stays intact.

## Adding a language

1. Add `system.xx.txt` + `user.xx.txt` here.
2. Add the code to the `Lang` union in `backend/src/db/store.ts`
   (and `frontend/src/protocol.ts` + the frontend `i18n.ts` pack).
3. Add `DECOY_BLUFF` / `NO_FACTS` entries in `client.ts`.

A missing `<lang>` file falls back to the `.en` file; if that is missing
too, the round falls back to decoy bluffs and stays playable.
