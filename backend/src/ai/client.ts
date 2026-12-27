import { readFile } from "node:fs/promises";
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

/** Glue line for a player with no history — lives here, not in the prompt files. */
const NO_FACTS: Record<Lang, string> = {
  en: "(nothing yet — this is their first answer)",
  zh: "（还没有任何记录——这是 ta 的第一次回答）",
};

/**
 * Prompts live in ./prompts/ as `<kind>.<lang>.txt` — one system prompt and
 * one user template per language (see prompts/README.md). Read on EVERY call,
 * never cached: prompt edits go live without a rebuild or restart, in dev
 * (tsx reads src/) and in the container (dist/ gets a copy at build time).
 * Falls back to the .en file when a language's file is missing.
 */
const PROMPTS_DIR = new URL("./prompts/", import.meta.url);

async function loadPrompt(kind: "system" | "user", lang: Lang): Promise<string> {
  for (const l of [lang, "en"] as Lang[]) {
    try {
      return await readFile(new URL(`${kind}.${l}.txt`, PROMPTS_DIR), "utf8");
    } catch {
      /* missing — try the next candidate */
    }
  }
  throw new Error(`no ${kind} prompt file for lang "${lang}"`);
}

/** Fill a template's placeholders in one pass, so user text containing {{…}} survives. */
function fillTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{(\w+)\}\}/g, (_, key: string) => vars[key] ?? `{{${key}}}`);
}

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
    const [system, userTpl] = await Promise.all([
      loadPrompt("system", lang),
      loadPrompt("user", lang),
    ]);
    const user = fillTemplate(userTpl, {
      QUESTION: question,
      PLAYER: playerName,
      FACTS: facts.length
        ? facts.map((f, i) => `${i + 1}. ${f}`).join("\n")
        : NO_FACTS[lang],
      REAL_ANSWER: realAnswer,
      BLUFF_COUNT: String(BLUFF_COUNT),
    });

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
          { role: "system", content: system },
          { role: "user", content: user },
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
