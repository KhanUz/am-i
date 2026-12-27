// End-to-end smoke test for the backend (game flow).
// Start the server first (docker compose up / npm run dev:backend), then: npm run smoke
import { WebSocket } from "ws";

const BASE = process.env.BASE ?? "http://localhost:8080";
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

const fail = (m) => {
  console.error("FAIL:", m);
  process.exit(1);
};

function connect(name, code) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(BASE.replace(/^http/, "ws") + "/ws");
    const inbox = [];
    ws.on("open", () => ws.send(JSON.stringify({ type: "join", room: code, name })));
    ws.on("message", (raw) => {
      const msg = JSON.parse(String(raw));
      inbox.push(msg);
      if (msg.type === "error") reject(new Error(`${name}: ${msg.message}`));
    });
    ws.on("error", reject);
    resolve({ ws, inbox, name });
  });
}

const waitFor = (conn, type, predicate, timeoutMs = 3000) =>
  new Promise((resolve, reject) => {
    const match = (m) => m.type === type && (!predicate || predicate(m));
    const found = conn.inbox.find(match);
    if (found) return resolve(found);
    const t = setTimeout(
      () => reject(new Error(`${conn.name}: no "${type}" within ${timeoutMs}ms`)),
      timeoutMs,
    );
    const iv = setInterval(() => {
      const m = conn.inbox.find(match);
      if (m) {
        clearTimeout(t);
        clearInterval(iv);
        resolve(m);
      }
    }, 50);
  });

async function main() {
  // 1. create a room
  const res = await fetch(`${BASE}/api/rooms`, { method: "POST" });
  if (!res.ok) fail(`POST /api/rooms → ${res.status}`);
  const { code, maxPlayers } = await res.json();
  console.log(`created room ${code} (max ${maxPlayers})`);

  // 2. two players join → a seated player starts round 1
  const alice = await connect("alice", code);
  await delay(300);
  const bob = await connect("bob", code);
  // rounds are started manually once both players are seated
  await waitFor(alice, "player_joined", (m) => m.player.name === "bob");
  alice.ws.send(JSON.stringify({ type: "next_round" }));

  const aStart = await waitFor(alice, "round_start", (m) => m.round === 1);
  const bStart = await waitFor(bob, "round_start", (m) => m.round === 1);
  if (aStart.round !== 1 || bStart.round !== 1) fail("expected round 1");
  if (!["asker", "answerer", "spectator"].includes(aStart.yourRole)) fail("bad role");
  if (!aStart.question || aStart.question.startsWith("placeholder")) {
    fail(`question should come from the content db, got "${aStart.question}"`);
  }
  console.log(`round 1: asker=${aStart.asker.name} answerer=${aStart.answerer.name} q="${aStart.question}"`);

  // identify who is who from the server's assignment
  const joinedA = alice.inbox.find((m) => m.type === "joined");
  const joinedB = bob.inbox.find((m) => m.type === "joined");
  const aIsAsker = aStart.asker.id === joinedA.you.id;
  const askerConn = aIsAsker ? alice : bob;
  const answererConn = aIsAsker ? bob : alice;
  if (answererConn.inbox.find((m) => m.type === "round_start").yourRole !== "answerer") {
    fail("answerer role mismatch");
  }

  // 3. answerer locks in → table sees forging, then asker gets candidates.
  // AI latency is real now (1–20s), so give the forge generous head-room.
  answererConn.ws.send(JSON.stringify({ type: "submit_answer", text: "honest human answer here" }));
  const forgeState = await waitFor(answererConn, "forging", null, 2000);
  if (forgeState.type !== "forging") fail("no forging notice");
  const wait = await waitFor(askerConn, "awaiting_guess", null, 25000);
  if (!Array.isArray(wait.candidates) || wait.candidates.length < 3) {
    fail(`asker got no candidates (expected ≥3: 1 real + 2+ bluffs), got ${JSON.stringify(wait.candidates)}`);
  }
  if (!wait.candidates.includes("honest human answer here")) {
    fail("the real answer is missing from the candidate list");
  }
  const others = await waitFor(answererConn, "awaiting_guess", null, 2000);
  if (others.candidates !== null) fail("non-asker must not receive candidates");
  console.log(`candidates (${wait.candidates.length}):`, wait.candidates.map((c) => JSON.stringify(c)).join(" | "));

  // 4. asker picks the first card → reveal on both sockets, with a roast
  askerConn.ws.send(JSON.stringify({ type: "submit_guess", choice: 0 }));
  const aRev = await waitFor(alice, "reveal");
  const bRev = await waitFor(bob, "reveal");
  const texts = [aRev.reveal.realText, ...aRev.reveal.aiTexts];
  if (!texts.includes("honest human answer here")) fail("real answer missing from reveal");
  if (!Array.isArray(aRev.reveal.aiTexts) || aRev.reveal.aiTexts.length < 2) {
    fail("ai answers missing from reveal");
  }
  if (aRev.reveal.correct !== (aRev.reveal.realSlot === 0)) fail("correct flag wrong");
  if (typeof aRev.reveal.roast !== "string" || aRev.reveal.roast.length === 0) {
    fail("reveal.roast missing — content db has no roasts?");
  }
  if (aRev.reveal.roast !== bRev.reveal.roast) fail("roast differs between clients");
  console.log(`reveal: ${aRev.reveal.aiTexts.length} fakes on the table — asker was ${aRev.reveal.correct ? "right" : "fooled"} — roast: "${aRev.reveal.roast}"`);

  // 5. next round → round 2 starts
  alice.ws.send(JSON.stringify({ type: "next_round" }));
  const a2 = await waitFor(alice, "round_start", (m) => m.round === 2);
  const b2 = await waitFor(bob, "round_start", (m) => m.round === 2);
  if (a2.round !== 2 || b2.round !== 2) fail("expected round 2");

  alice.ws.close();
  bob.ws.close();
  console.log("\nSMOKE OK");
  process.exit(0);
}

main().catch((e) => fail(e.message));
