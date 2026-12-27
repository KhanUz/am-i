import { config } from "../config.js";
import type { Lang } from "../db/store.js";

export interface AiReply {
  /** the forged bluffs, in generation order (never includes the real answer) */
  texts: string[];
  /** true when these are fallback strings (no AI configured / call failed) */
  decoy: boolean;
}

/** In-game neutral fallback per language: never mentions AI, keeps the round playable. */
const DECOY_BLUFF: Record<Lang, string> = {
  en: "honestly? i'd rather not say, but… probably that.",
  zh: "说实话？不太想说……大概就是那样吧。",
};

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
  "game itself. No preamble, no quotes, no numbering. " +
  "LANGUAGE RULE: write the variants in the same language the real answer " +
  "was written in (Chinese real answer → Chinese variants; English → English), " +
  "regardless of the question's language.";

/** Per-language housekeeping layered over the shared rules. */
const LANG_PROMPT: Record<Lang, string> = {
  en: "The table's language is English: unless the real answer is in another language, write the variants in natural, casual English.",
  zh: "牌桌语言是中文：除非真实回答本身是英文，否则用简体中文写变体——自然的口语，可以用网络用语，像真实玩家打字。不要夹杂英文。",
};

/** How many bluffs to forge per round. */
export const BLUFF_COUNT = 3;

/**
 * The house's bluffs: invented answers to `question`, written in the
 * answerer's voice from their profile AND their real answer this round,
 * in the room's language. Falls back to neutral decoy strings when no AI
 * is configured or the call fails — the round stays playable either way.
 */
export async function impersonate(
  question: string,
  playerName: string,
  facts: string[],
  realAnswer: string,
  lang: Lang = "en",
): Promise<AiReply> {
  const { apiKey, model, baseUrl } = config.ai;
  if (!apiKey || !model) {
    return { texts: Array(BLUFF_COUNT).fill(DECOY_BLUFF[lang]), decoy: true };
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
        max_tokens: 1200,
        messages: [
          { role: "system", content: `${SYSTEM_PROMPT}\n\n${LANG_PROMPT[lang]}` },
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
              `variants are indistinguishable in form — but make each about ` +
              `something different.`,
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
    while (texts.length < BLUFF_COUNT) texts.push(DECOY_BLUFF[lang]);

    return { texts, decoy: false };
  } catch (err) {
    console.warn("[ai] impersonation failed, serving decoy:", (err as Error).message);
    return { texts: Array(BLUFF_COUNT).fill(DECOY_BLUFF[lang]), decoy: true };
  }
}
