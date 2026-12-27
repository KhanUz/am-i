import "dotenv/config";

function intEnv(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export const config = {
  port: intEnv(process.env.PORT, 8080),
  maxPlayersPerRoom: intEnv(process.env.MAX_PLAYERS_PER_ROOM, 5),
  ai: {
    apiKey: process.env.AI_API_KEY ?? "",
    model: process.env.AI_MODEL ?? "",
    baseUrl: process.env.AI_BASE_URL ?? "https://api.openai.com/v1",
  },
  db: {
    path: process.env.DB_PATH ?? "data/am-i.db",
  },
};
