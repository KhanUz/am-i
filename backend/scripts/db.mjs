#!/usr/bin/env node
// Content CLI for the am-i SQLite DB — the backend only reads; you write here.
//
//   npm run db add-question "Why do you..."            # question for today
//   npm run db add-question "..." --day 2026-12-27     # backdated
//   npm run db add-roast miss "Do you even know..."    # kind: hit | miss
//   npm run db ls [questions|roasts]                   # list (today marked)
//   npm run db rm-question <id>
//   npm run db rm-roast <id>
//   npm run db stats
//
// Run from repo root or backend/. Uses DB_PATH from backend/.env (default
// data/am-i.db, relative to the backend dir). The DB is created/seeded on
// first use, same as the server does.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const cmd = args[0];

const usage = (code = 1) => {
  console.log(`usage: npm run db <command> [args]

  add-question "<text>" [--zh "<中文>"] [--day YYYY-MM-DD]   add a question (default day: today)
  add-roast <hit|miss> "<text>" [--zh "<中文>"]              add a reveal quip ('hit' = asker was right)
  set-zh question <id> "<中文>"                              fill in a question's zh translation
  set-zh roast <id> "<中文>"                                 fill in a roast's zh translation
  ls [questions|roasts]                                      list content (today's questions marked)
  rm-question <id>                                           remove a question by id
  rm-roast <id>                                              remove a roast by id
  stats                                                      counts per day / per kind`);
  process.exit(code);
};

if (!cmd || cmd === "help" || cmd === "--help") usage(0);

// --- locate the compiled store (dist), building once if missing -------------

const backendDir = new URL("..", import.meta.url).pathname;

// Load backend/.env manually (the CLI runs outside the workspace dotenv chain).
if (existsSync(resolve(backendDir, ".env"))) {
  for (const line of (await import("node:fs")).readFileSync(resolve(backendDir, ".env"), "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

async function loadStore() {
  const distFile = resolve(backendDir, "dist/db/store.js");
  if (existsSync(distFile)) {
    return (await import(pathToFileURL(distFile).href)).store;
  }
  // No build yet — build once, then import. (Keeps the CLI dependency-free.)
  const { execSync } = await import("node:child_process");
  console.error("[db] dist build missing — building backend first…");
  execSync("npm run build --workspace backend", { cwd: resolve(backendDir, ".."), stdio: "inherit" });
  return (await import(pathToFileURL(distFile).href)).store;
}

const store = await loadStore();

// --- day handling -----------------------------------------------------------

const today = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

let day = today();
{
  const i = args.indexOf("--day");
  if (i !== -1) {
    if (!args[i + 1]) usage();
    day = args[i + 1];
    args.splice(i, 2);
  }
}

// --zh "<中文>" — optional translation on add-commands
let zh;
{
  const i = args.indexOf("--zh");
  if (i !== -1) {
    if (!args[i + 1]) usage();
    zh = args[i + 1];
    args.splice(i, 2);
  }
}
const rest = args.slice(1).filter((a) => a !== "");

// --- commands ----------------------------------------------------------------

switch (cmd) {
  case "add-question": {
    const text = rest.join(" ").trim();
    if (!text) usage();
    store.addQuestion(text, day, zh);
    console.log(`added question for ${day}: ${text}${zh ? ` / ${zh}` : ""}`);
    break;
  }
  case "add-roast": {
    const kind = rest[0];
    const text = rest.slice(1).join(" ").trim();
    if (kind !== "hit" && kind !== "miss") usage();
    if (!text) usage();
    store.addRoast(kind, text, zh);
    console.log(`added ${kind} roast: ${text}${zh ? ` / ${zh}` : ""}`);
    break;
  }
  case "set-zh": {
    const what = rest[0];
    const id = Number(rest[1]);
    const textZh = rest.slice(2).join(" ").trim();
    if ((what !== "question" && what !== "roast") || !Number.isInteger(id) || !textZh) usage();
    const ok = what === "question" ? store.setQuestionZh(id, textZh) : store.setRoastZh(id, textZh);
    console.log(ok ? `zh set on ${what} ${id}: ${textZh}` : `no ${what} ${id}`);
    break;
  }
  case "ls": {
    const what = rest[0] ?? "questions";
    if (what === "questions") {
      const t = today();
      for (const q of store.listQuestions()) {
        console.log(`${String(q.id).padStart(4)}  ${q.day === t ? "*" : " "} ${q.day}  ${q.text}`);
        if (q.text_zh) console.log(`                          ↳ ${q.text_zh}`);
      }
      console.log("\n(* = today)  add: npm run db add-question \"text\"");
    } else if (what === "roasts") {
      for (const r of store.listRoasts()) {
        console.log(`${String(r.id).padStart(4)}  ${r.kind.padEnd(4)}  ${r.text}`);
        if (r.text_zh) console.log(`                    ↳ ${r.text_zh}`);
      }
      console.log("\nadd: npm run db add-roast <hit|miss> \"text\"");
    } else {
      usage();
    }
    break;
  }
  case "rm-question": {
    const id = Number(rest[0]);
    if (!Number.isInteger(id)) usage();
    console.log(store.removeQuestion(id) ? `removed question ${id}` : `no question ${id}`);
    break;
  }
  case "rm-roast": {
    const id = Number(rest[0]);
    if (!Number.isInteger(id)) usage();
    console.log(store.removeRoast(id) ? `removed roast ${id}` : `no roast ${id}`);
    break;
  }
  case "stats": {
    const s = store.stats();
    console.log(
      `questions: ${s.questions} total, ${s.today} for today\nroasts: ${s.roasts.hit} hit, ${s.roasts.miss} miss`,
    );
    break;
  }
  default:
    usage();
}
