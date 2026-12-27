import { config } from "../config.js";

export interface AiReply {
  /** the forged bluffs, in generation order (never includes the real answer) */
  texts: string[];
  /** true when these are fallback strings (no AI configured / call failed) */
  decoy: boolean;
}

/** In-game neutral fallback: never mentions AI/machine, keeps the round playable. */
const DECOY_BLUFF = "honestly? i'd rather not say, but… probably that.";

const SYSTEM_PROMPT =
  "You are impersonating a player in a party bluff game. You are given a " +
  "question, everything that player has typed before (their profile), and " +
  "the REAL answer they just gave. Write SEVERAL alternative answers THEY " +
  "could have given, designed so that even their friends cannot tell them " +
  "apart by style. Each variant must be clearly different from the real " +
  "answer and from the other variants in CONTENT (different memory, " +
  "different detail — never a rewording) — but IDENTICAL in FORM: " +
  "copy the real answer's length closely, and mirror the player's writing " +
  "habits exactly — same capitalization (lowercase if they write lowercase), " +
  "same punctuation style (or absence of it), same slang, abbreviations, " +
  "emoji use, and a similar rate of typos and grammar slips: if the real " +
  "answer is sloppy, be sloppy the same way; if it is clean, be clean. " +
  "First person, in their voice, inventing plausible details. Never repeat " +
  "their earlier lines verbatim. Never mention AI, machines, models, or the " +
  "game itself. No preamble, no quotes, no numbering.";

/** How many bluffs to forge per round. */
export const BLUFF_COUNT = 3;

/**
 * The house's bluffs: invented answers to `question`, written in the
 * answerer's voice from their profile AND their real answer this round.
 * Falls back to neutral decoy strings when no AI is configured or the call
 * fails — the round stays playable either way.
 */
export async function impersonate(
  question: string,
  playerName: string,
  facts: string[],
  realAnswer: string,
): Promise<AiReply> {
  const { apiKey, model, baseUrl } = config.ai;
  if (!apiKey || !model) {
    return { texts: Array(BLUFF_COUNT).fill(DECOY_BLUFF), decoy: true };
  }

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: 900,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content:
              `Question: ${question}\n` +
              `Player: ${playerName}\n` +
              `Everything they have said so far (oldest first):\n` +
              (facts.length
                ? facts.map((f, i) => `${i + 1}. ${f}`).join("\n")
                : "(nothing yet — this is their first answer)") +
              `\n\nTheir REAL answer this round:\n"${realAnswer}"\n\n` +
              `Write ${BLUFF_COUNT} alternative answers they could have given, ` +
              `one per line, in their voice. Match the real answer's length and ` +
              `typing style (capitals, punctuation, slang, typo rate) so the ` +
              `variants are indistinguishable in form — but each variant is ` +
              `about something different.`,
          },
        ],
      }),
      signal: AbortSignal.timeout(20_000),
    });

    if (!res.ok) throw new Error(`ai endpoint returned ${res.status}`);

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = data.choices?.[0]?.message?.content?.trim();
    if (!raw) throw new Error("empty ai response");

    // one bluff per line; drop numbering/empties; enforce the count
    const texts = raw
      .split("\n")
      .map((line) =>
        line
          .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "") // strip bullets/numbering
          .replace(/^["'“”]+|["'“”]+$/g, "") // strip wrapping quotes
          .trim(),
      )
      .filter((line) => line.length > 0 && line !== realAnswer.trim())
      .slice(0, BLUFF_COUNT);

    // pad with the decoy if the model returned fewer than asked
    while (texts.length < BLUFF_COUNT) texts.push(DECOY_BLUFF);

    return { texts, decoy: false };
  } catch (err) {
    console.warn("[ai] impersonation failed, serving decoy:", (err as Error).message);
    return { texts: Array(BLUFF_COUNT).fill(DECOY_BLUFF), decoy: true };
  }
}
