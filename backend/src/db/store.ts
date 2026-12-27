// SQLite content store (node:sqlite, zero deps) for daily game content.
//
// The backend never generates questions or roasts itself — a human (or a
// nightly script) drops them into the DB via `npm run db` (scripts/db.mjs),
// and the game reads from here at round/reveal time.
//
// Tables:
//   questions(day, text)   — one or more questions per day; today's are served first
//   roasts(id, kind, text) — reveal quips, kind = 'hit' (asker was right) | 'miss' (fooled)

import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "../config.js";

/** YYYY-MM-DD in the server's local timezone — matches how content is dated. */
function localDay(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const SEED_QUESTIONS = [
  "What's the most embarrassing song on your playlist?",
  "What's one habit of yours your friends would roast you for?",
  "What's the last small thing you lied about?",
  "What's your most irrational fear?",
  "What's something you pretend to understand but don't?",
];

const SEED_ROASTS: { hit: string[]; miss: string[] } = {
  hit: [
    "I guess you are lucky.",
    "Lucky pick. Don't get cocky.",
    "Correct — so you've met them at least once.",
    "Right call. Don't let it go to your head.",
  ],
  miss: [
    "Do you even know that person?",
    "We know them better than you do.",
    "Bold pick. Wrong, but bold.",
    "That was us. You've been friends with one of us this whole time.",
  ],
};

type QuestionRow = { id: number; day: string; text: string };
type RoastRow = { id: number; kind: string; text: string; used_at: number | null };

class Store {
  private db: DatabaseSync;

  constructor(path: string) {
    if (path === ":memory:") {
      this.db = new DatabaseSync(":memory:");
    } else {
      const abs = resolve(path);
      mkdirSync(dirname(abs), { recursive: true });
      this.db = new DatabaseSync(abs);
    }

    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS questions (
        id   INTEGER PRIMARY KEY AUTOINCREMENT,
        day  TEXT NOT NULL,
        text TEXT NOT NULL,
        UNIQUE (day, text)
      );
      CREATE TABLE IF NOT EXISTS roasts (
        id      INTEGER PRIMARY KEY AUTOINCREMENT,
        kind    TEXT NOT NULL CHECK (kind IN ('hit', 'miss')),
        text    TEXT NOT NULL UNIQUE,
        used_at INTEGER
      );
    `);

    this.seedIfEmpty();
  }

  /**
   * Question for the next round: today's not-yet-played questions first
   * (random), then any older question not yet played in this room. Null when
   * the DB has nothing left to offer — the caller falls back to a placeholder.
   */
  pickQuestion(exclude: readonly string[] = []): string | null {
    const all = (sql: string, ...params: (string | number)[]) =>
      this.db.prepare(sql).all(...params) as QuestionRow[];

    const fresh = (rows: QuestionRow[]) =>
      rows.map((r) => r.text).filter((t) => !exclude.includes(t));

    const todays = fresh(all(`SELECT text FROM questions WHERE day = ?`, localDay()));
    if (todays.length > 0) return todays[Math.floor(Math.random() * todays.length)];

    const older = fresh(all(`SELECT text FROM questions`));
    if (older.length > 0) return older[Math.floor(Math.random() * older.length)];

    return null;
  }

  /**
   * True when the DB has no question left that isn't already in `played` —
   * the room's avoid-repeat list resets so old questions can cycle back.
   */
  exhausted(played: readonly string[]): boolean {
    const n = (this.db.prepare(`SELECT COUNT(*) AS n FROM questions`).get() as { n: number }).n;
    return played.length >= n && n > 0;
  }

  /**
   * Roast for a reveal, rotating least-recently-used first so the same line
   * doesn't repeat back-to-back across rooms. Null when the DB has none.
   */
  pickRoast(kind: "hit" | "miss"): string | null {
    const row = this.db
      .prepare(
        `SELECT id, text FROM roasts
         WHERE kind = ?
         ORDER BY COALESCE(used_at, 0) ASC, RANDOM()
         LIMIT 1`,
      )
      .get(kind) as RoastRow | undefined;
    if (!row) return null;

    this.db.prepare(`UPDATE roasts SET used_at = ? WHERE id = ?`).run(Date.now(), row.id);
    return row.text;
  }

  // ---- admin (used by scripts/db.mjs, not by the game) ---------------------

  addQuestion(text: string, day: string): void {
    this.db
      .prepare(`INSERT OR IGNORE INTO questions (day, text) VALUES (?, ?)`)
      .run(day, text.trim());
  }

  listQuestions(): QuestionRow[] {
    return this.db.prepare(`SELECT id, day, text FROM questions ORDER BY day DESC, id DESC`).all() as QuestionRow[];
  }

  removeQuestion(id: number): boolean {
    const r = this.db.prepare(`DELETE FROM questions WHERE id = ?`).run(id);
    return r.changes > 0;
  }

  addRoast(kind: "hit" | "miss", text: string): void {
    this.db
      .prepare(`INSERT OR IGNORE INTO roasts (kind, text) VALUES (?, ?)`)
      .run(kind, text.trim());
  }

  listRoasts(): RoastRow[] {
    return this.db
      .prepare(`SELECT id, kind, text, used_at FROM roasts ORDER BY kind, id`)
      .all() as RoastRow[];
  }

  removeRoast(id: number): boolean {
    const r = this.db.prepare(`DELETE FROM roasts WHERE id = ?`).run(id);
    return r.changes > 0;
  }

  stats(): { questions: number; today: number; roasts: { hit: number; miss: number } } {
    const one = (sql: string, ...p: (string | number)[]) =>
      (this.db.prepare(sql).get(...p) as { n: number }).n;
    return {
      questions: one(`SELECT COUNT(*) AS n FROM questions`),
      today: one(`SELECT COUNT(*) AS n FROM questions WHERE day = ?`, localDay()),
      roasts: {
        hit: one(`SELECT COUNT(*) AS n FROM roasts WHERE kind = 'hit'`),
        miss: one(`SELECT COUNT(*) AS n FROM roasts WHERE kind = 'miss'`),
      },
    };
  }

  /** First boot only: starter content so the game is playable immediately. */
  private seedIfEmpty(): void {
    const count = (table: string) =>
      (this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

    if (count("questions") === 0) {
      const ins = this.db.prepare(`INSERT OR IGNORE INTO questions (day, text) VALUES (?, ?)`);
      for (const text of SEED_QUESTIONS) ins.run(localDay(), text);
      console.log(`[db] seeded ${SEED_QUESTIONS.length} starter questions for ${localDay()}`);
    }

    if (count("roasts") === 0) {
      const ins = this.db.prepare(`INSERT OR IGNORE INTO roasts (kind, text) VALUES (?, ?)`);
      let n = 0;
      for (const text of SEED_ROASTS.hit) { ins.run("hit", text); n += 1; }
      for (const text of SEED_ROASTS.miss) { ins.run("miss", text); n += 1; }
      console.log(`[db] seeded ${n} starter roasts`);
    }
  }
}

export const store = new Store(config.db.path);
