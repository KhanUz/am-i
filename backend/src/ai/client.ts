import { config } from "../config.js";

export interface AiReply {
  text: string;
  /** true when this is the fallback string (no AI configured / call failed) */
  decoy: boolean;
}

/** In-game neutral fallback: never mentions AI/machine, keeps the round playable. */
const DECOY_BLUFF = "honestly? i'd rather not say, but… probably that.";

const SYSTEM_PROMPT =
  "You are impersonating a player in a party bluff game. You are given a " +
  "question and everything that player has typed before. Write the answer " +
  "THEY would give: one short sentence (max ~25 words), first person, " +
  "matching their tone and vocabulary. Invent plausible details — never " +
  "repeat their earlier lines verbatim. Never mention AI, machines, models, " +
  "or the game itself. No preamble, no quotes.";

/**
 * The house's bluff: an invented answer to `question`, written in the
 * answerer's voice from their accumulated `facts` profile. Falls back to a
 * neutral decoy string when no AI is configured or the call fails — the round
 * stays playable either way.
 */
export async function impersonate(
  question: string,
  playerName: string,
  facts: string[],
): Promise<AiReply> {
  const { apiKey, model, baseUrl } = config.ai;
  if (!apiKey || !model) return { text: DECOY_BLUFF, decoy: true };

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: 600,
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
              `\n\nWrite their answer to the question, in their voice.`,
          },
        ],
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) throw new Error(`ai endpoint returned ${res.status}`);

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error("empty ai response");

    return { text, decoy: false };
  } catch (err) {
    console.warn("[ai] impersonation failed, serving decoy:", (err as Error).message);
    return { text: DECOY_BLUFF, decoy: true };
  }
}
