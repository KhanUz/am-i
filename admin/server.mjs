// am-i admin — content deck manager (standalone service)
//
// Self-contained: node:22-alpine, ZERO npm dependencies. Shares the game's
// SQLite file (read/write on questions + roasts only). Binds 127.0.0.1 in
// the container network namespace; compose publishes it to the host's
// loopback, so only this machine can reach it.
//
//   GET  /api/state                  → { questions, roasts, stats }
//   POST /api/questions {text,day?}  → { ok, state }
//   DELETE /api/questions/:id
//   POST /api/roasts {kind,text}
//   DELETE /api/roasts/:id
//   GET  /api/health
//
// WAL mode on both sides means the game's process and this one can hold the
// file concurrently without blocking each other.

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { mkdirSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { DatabaseSync } from "node:sqlite";

const PORT = Number(process.env.PORT || 8081);
const DB_PATH = process.env.DB_PATH || "/data/am-i.db";
const PUBLIC_DIR = new URL("./public/", import.meta.url).pathname;

// ---- db ------------------------------------------------------------------

mkdirSync(dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL;");
db.exec(`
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
const hasCol = (table, col) =>
  db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
if (!hasCol("questions", "text_zh")) db.exec(`ALTER TABLE questions ADD COLUMN text_zh TEXT`);
if (!hasCol("roasts", "text_zh")) db.exec(`ALTER TABLE roasts ADD COLUMN text_zh TEXT`);

const localDay = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// Same shape as the game's store.ts — one schema, two processes.
const state = () => ({
  questions: db.prepare("SELECT id, day, text, text_zh FROM questions ORDER BY day DESC, id DESC").all(),
  roasts: db.prepare("SELECT id, kind, text, text_zh, used_at FROM roasts ORDER BY kind, id").all(),
  stats: {
    questions: db.prepare("SELECT COUNT(*) n FROM questions").get().n,
    today: db.prepare("SELECT COUNT(*) n FROM questions WHERE day = ?").get(localDay()).n,
    roasts: {
      hit: db.prepare("SELECT COUNT(*) n FROM roasts WHERE kind = 'hit'").get().n,
      miss: db.prepare("SELECT COUNT(*) n FROM roasts WHERE kind = 'miss'").get().n,
    },
  },
});

// ---- helpers --------------------------------------------------------------

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

function sendJson(res, status, body) {
  const raw = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(raw),
    "cache-control": "no-store",
  });
  res.end(raw);
}

async function serveStatic(res, urlPath) {
  const rel = urlPath === "/" ? "index.html" : urlPath.slice(1);
  const file = normalize(join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      "content-type": MIME[file.slice(file.lastIndexOf("."))] ?? "application/octet-stream",
      "cache-control": "no-store",
    }).end(data);
  } catch {
    res.writeHead(404, { "content-type": "text/plain" }).end("not found");
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
      if (raw.length > 10_000) reject(new Error("body too large"));
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("invalid json"));
      }
    });
    req.on("error", reject);
  });
}

// ---- routes ---------------------------------------------------------------

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  const method = req.method ?? "GET";

  try {
    if (pathname === "/api/health") {
      // a REAL probe: read the deck, not just the process — 200 only when
      // the sqlite file is actually readable
      try {
        db.prepare("SELECT COUNT(*) n FROM questions").get();
        return sendJson(res, 200, { ok: true, db: "up" });
      } catch {
        return sendJson(res, 503, { ok: false, db: "down" });
      }
    }

    if (pathname === "/api/state" && method === "GET") {
      return sendJson(res, 200, state());
    }

    if (pathname === "/api/questions" && method === "POST") {
      const body = await readBody(req);
      const text = String(body.text ?? "").trim().slice(0, 300);
      if (!text) return sendJson(res, 400, { error: "text is required" });
      const textZh = body.text_zh ? String(body.text_zh).trim().slice(0, 300) : null;
      const day =
        typeof body.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.day) ? body.day : localDay();
      db.prepare("INSERT OR IGNORE INTO questions (day, text, text_zh) VALUES (?, ?, ?)").run(day, text, textZh);
      return sendJson(res, 200, { ok: true, ...state() });
    }

    // fill in / update the zh translation of an existing question
    const qZh = pathname.match(/^\/api\/questions\/(\d+)\/zh$/);
    if (qZh && method === "POST") {
      const body = await readBody(req);
      const textZh = String(body.text_zh ?? "").trim().slice(0, 300);
      if (!textZh) return sendJson(res, 400, { error: "text_zh is required" });
      const r = db.prepare("UPDATE questions SET text_zh = ? WHERE id = ?").run(textZh, Number(qZh[1]));
      if (r.changes === 0) return sendJson(res, 404, { error: "no such question" });
      return sendJson(res, 200, { ok: true, ...state() });
    }

    const qDel = pathname.match(/^\/api\/questions\/(\d+)$/);
    if (qDel && method === "DELETE") {
      const r = db.prepare("DELETE FROM questions WHERE id = ?").run(Number(qDel[1]));
      if (r.changes === 0) return sendJson(res, 404, { error: "no such question" });
      return sendJson(res, 200, { ok: true, ...state() });
    }

    if (pathname === "/api/roasts" && method === "POST") {
      const body = await readBody(req);
      const kind = body.kind === "hit" ? "hit" : body.kind === "miss" ? "miss" : null;
      const text = String(body.text ?? "").trim().slice(0, 300);
      if (!kind || !text) return sendJson(res, 400, { error: "kind (hit|miss) and text are required" });
      const textZh = body.text_zh ? String(body.text_zh).trim().slice(0, 300) : null;
      db.prepare("INSERT OR IGNORE INTO roasts (kind, text, text_zh) VALUES (?, ?, ?)").run(kind, text, textZh);
      return sendJson(res, 200, { ok: true, ...state() });
    }

    // fill in / update the zh translation of an existing roast
    const rZh = pathname.match(/^\/api\/roasts\/(\d+)\/zh$/);
    if (rZh && method === "POST") {
      const body = await readBody(req);
      const textZh = String(body.text_zh ?? "").trim().slice(0, 300);
      if (!textZh) return sendJson(res, 400, { error: "text_zh is required" });
      const r = db.prepare("UPDATE roasts SET text_zh = ? WHERE id = ?").run(textZh, Number(rZh[1]));
      if (r.changes === 0) return sendJson(res, 404, { error: "no such roast" });
      return sendJson(res, 200, { ok: true, ...state() });
    }

    const rDel = pathname.match(/^\/api\/roasts\/(\d+)$/);
    if (rDel && method === "DELETE") {
      const r = db.prepare("DELETE FROM roasts WHERE id = ?").run(Number(rDel[1]));
      if (r.changes === 0) return sendJson(res, 404, { error: "no such roast" });
      return sendJson(res, 200, { ok: true, ...state() });
    }

    if (pathname.startsWith("/api/")) return sendJson(res, 404, { error: "no such endpoint" });

    return await serveStatic(res, pathname);
  } catch (err) {
    return sendJson(res, 400, { error: err?.message ?? "bad request" });
  }
});

// Bind 0.0.0.0 inside the container (docker's port publishing can only
// reach a container-side wildcard listener). The LOCAL-ONLY guarantee lives
// in compose.yaml: the port is published to the HOST's 127.0.0.1, so nothing
// outside this machine can connect.
server.listen(PORT, "0.0.0.0", () => {
  console.log(`[am-i-admin] listening on http://127.0.0.1:${PORT} (host-side, db: ${DB_PATH})`);
});
