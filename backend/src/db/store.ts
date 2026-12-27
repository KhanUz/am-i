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

/** zh translations of SEED_QUESTIONS, same order — seeded alongside. */
const SEED_QUESTIONS_ZH = [
  "你的歌单里最让你尴尬的歌是哪首？",
  "你有什么习惯是朋友们总会拿来吐槽的？",
  "你最近一次撒的小谎是关于什么的？",
  "你最没有道理的恐惧是什么？",
  "有什么事你假装很懂但其实完全不懂？",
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

/** zh translations of SEED_ROASTS, same order. */
const SEED_ROASTS_ZH: { hit: string[]; miss: string[] } = {
  hit: [
    "看来你运气不错。",
    "运气好而已，别得意。",
    "答对了——看来你至少还算认识 ta。",
    "判断正确，别飘。",
  ],
  miss: [
    "你真的认识那个人吗？",
    "我们比你更懂 ta。",
    "选得大胆。错了，但够勇。",
    "那是我们。你从头到尾都在和我们中间的一位做朋友。",
  ],
};

type QuestionRow = { id: number; day: string; text: string; text_zh: string | null };
type RoastRow = { id: number; kind: string; text: string; text_zh?: string | null; used_at: number | null };

/** UI/content language. "zh" falls back to English text where no translation exists. */
export type Lang = "en" | "zh";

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
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        day       TEXT NOT NULL,
        text      TEXT NOT NULL,
        text_zh   TEXT,
        UNIQUE (day, text)
      );
      CREATE TABLE IF NOT EXISTS roasts (
        id       INTEGER PRIMARY KEY AUTOINCREMENT,
        kind     TEXT NOT NULL CHECK (kind IN ('hit', 'miss')),
        text     TEXT NOT NULL UNIQUE,
        text_zh  TEXT,
        used_at  INTEGER
      );
    `);
    // older DBs: add the zh column if a previous schema shipped without it
    const qCols = this.db.prepare(`PRAGMA table_info(questions)`).all() as { name: string }[];
    if (!qCols.some((c) => c.name === "text_zh")) {
      this.db.exec(`ALTER TABLE questions ADD COLUMN text_zh TEXT`);
    }
    const rCols = this.db.prepare(`PRAGMA table_info(roasts)`).all() as { name: string }[];
    if (!rCols.some((c) => c.name === "text_zh")) {
      this.db.exec(`ALTER TABLE roasts ADD COLUMN text_zh TEXT`);
    }

    this.seedIfEmpty();
  }

  /**
   * Question for the next round, in the room's language: today's not-yet-played
   * questions first (random), then any older question not yet played in this
   * room. Null when the DB has nothing left — the caller falls back to a
   * placeholder. Falls back to the English text when a row lacks a zh column.
   */
  pickQuestion(lang: Lang, exclude: readonly string[] = []): string | null {
    const all = (sql: string, ...params: (string | number)[]) =>
      this.db.prepare(sql).all(...params) as QuestionRow[];

    const col = lang === "zh" ? "COALESCE(text_zh, text)" : "text";
    const fresh = (rows: QuestionRow[]) =>
      rows.map((r) => (lang === "zh" ? (r.text_zh ?? r.text) : r.text)).filter((t) => !exclude.includes(t));

    const todays = fresh(all(`SELECT text, text_zh FROM questions WHERE day = ?`, localDay()));
    if (todays.length > 0) return todays[Math.floor(Math.random() * todays.length)];

    const older = fresh(all(`SELECT text, text_zh FROM questions`));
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
  pickRoast(kind: "hit" | "miss", lang: Lang = "en"): string | null {
    const col = lang === "zh" ? "COALESCE(text_zh, text) AS text" : "text";
    const row = this.db
      .prepare(
        `SELECT id, ${col} FROM roasts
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

  addQuestion(text: string, day: string, textZh?: string | null): void {
    this.db
      .prepare(`INSERT OR IGNORE INTO questions (day, text, text_zh) VALUES (?, ?, ?)`)
      .run(day, text.trim(), textZh?.trim() || null);
  }

  listQuestions(): QuestionRow[] {
    return this.db
      .prepare(`SELECT id, day, text, text_zh FROM questions ORDER BY day DESC, id DESC`)
      .all() as QuestionRow[];
  }

  /** Fill in / update the zh translation of one question. */
  setQuestionZh(id: number, textZh: string): boolean {
    const r = this.db
      .prepare(`UPDATE questions SET text_zh = ? WHERE id = ?`)
      .run(textZh.trim(), id);
    return r.changes > 0;
  }

  removeQuestion(id: number): boolean {
    const r = this.db.prepare(`DELETE FROM questions WHERE id = ?`).run(id);
    return r.changes > 0;
  }

  addRoast(kind: "hit" | "miss", text: string, textZh?: string | null): void {
    this.db
      .prepare(`INSERT OR IGNORE INTO roasts (kind, text, text_zh) VALUES (?, ?, ?)`)
      .run(kind, text.trim(), textZh?.trim() || null);
  }

  listRoasts(): RoastRow[] {
    return this.db
      .prepare(`SELECT id, kind, text, text_zh, used_at FROM roasts ORDER BY kind, id`)
      .all() as RoastRow[];
  }

  /** Fill in / update the zh translation of one roast. */
  setRoastZh(id: number, textZh: string): boolean {
    const r = this.db
      .prepare(`UPDATE roasts SET text_zh = ? WHERE id = ?`)
      .run(textZh.trim(), id);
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
      const ins = this.db.prepare(
        `INSERT OR IGNORE INTO questions (day, text, text_zh) VALUES (?, ?, ?)`,
      );
      SEED_QUESTIONS.forEach((text, i) => ins.run(localDay(), text, SEED_QUESTIONS_ZH[i]));
      console.log(`[db] seeded ${SEED_QUESTIONS.length} starter questions (en+zh) for ${localDay()}`);
    } else {
      // backfill: translate English seed rows that predate the zh column
      const backfill = this.db.prepare(`UPDATE questions SET text_zh = ? WHERE text = ? AND text_zh IS NULL`);
      SEED_QUESTIONS.forEach((text, i) => backfill.run(SEED_QUESTIONS_ZH[i], text));
    }

    if (count("roasts") === 0) {
      const ins = this.db.prepare(
        `INSERT OR IGNORE INTO roasts (kind, text, text_zh) VALUES (?, ?, ?)`,
      );
      let n = 0;
      SEED_ROASTS.hit.forEach((text, i) => { ins.run("hit", text, SEED_ROASTS_ZH.hit[i]); n += 1; });
      SEED_ROASTS.miss.forEach((text, i) => { ins.run("miss", text, SEED_ROASTS_ZH.miss[i]); n += 1; });
      console.log(`[db] seeded ${n} starter roasts (en+zh)`);
    } else {
      const backfill = this.db.prepare(`UPDATE roasts SET text_zh = ? WHERE text = ? AND text_zh IS NULL`);
      SEED_ROASTS.hit.forEach((text, i) => backfill.run(SEED_ROASTS_ZH.hit[i], text));
      SEED_ROASTS.miss.forEach((text, i) => backfill.run(SEED_ROASTS_ZH.miss[i], text));
    }
  }
}

export const store = new Store(config.db.path);
