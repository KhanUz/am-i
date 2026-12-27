import type { WebSocket } from "ws";
import type { ClientMessage, Lang, PlayerPublic, Role, ServerMessage } from "../protocol.js";
import type { Player } from "../rooms/Room.js";
import { Room } from "../rooms/Room.js";
import { roomManager } from "../rooms/RoomManager.js";
import { impersonate } from "../ai/client.js";
import { store } from "../db/store.js";

interface Connection {
  ws: WebSocket;
  playerId?: string;
  room?: Room;
  /** the room's language, echoed to late joiners whose client guessed wrong */
  lang?: Lang;
}

// TODO(phase 3): questions could be AI-generated too — related to earlier
// rounds, sharpening as facts accumulate. For now they come from the SQLite
// content DB (store.ts). Placeholder stays as DB-empty fallback only.
const AI_QUESTION_PLACEHOLDER: Record<Lang, string> = {
  en: "Nobody's asked you this yet — what's the last thing that made you cringe?",
  zh: "还没人问过你这个——最近一次让你脚趾抠地的事是什么？",
};

type JoinMsg = Extract<ClientMessage, { type: "join" }>;
type AnswerMsg = Extract<ClientMessage, { type: "submit_answer" }>;
type GuessMsg = Extract<ClientMessage, { type: "submit_guess" }>;

function send(ws: WebSocket, message: ServerMessage): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
}

function sendError(ws: WebSocket, message: string, fatal = false): void {
  // fatal = the socket is about to close (join rejections); everything else
  // is a transient rejection the player sees as a dismissible banner
  send(ws, { type: "error", message, fatal });
}

function safeParse(raw: unknown): ClientMessage | null {
  try {
    return JSON.parse(String(raw)) as ClientMessage;
  } catch {
    return null;
  }
}

function roleFor(room: Room, playerId: string): Role {
  if (playerId === room.askerId) return "asker";
  if (playerId === room.answererId) return "answerer";
  return "spectator";
}

function publicPlayer(p: Player): PlayerPublic {
  return { id: p.id, name: p.name, score: p.score, facts: p.facts.length };
}

/** Full snapshot for one connection — role-aware (candidates go to the asker only). */
function stateFor(conn: Connection): ServerMessage {
  const room = conn.room!;
  const asker = room.asker();
  const answerer = room.answerer();
  const isAsker = conn.playerId === room.askerId && room.phase === "guessing";
  return {
    type: "state",
    phase: room.phase,
    round: room.round,
    asker: asker ? publicPlayer(asker) : null,
    answerer: answerer ? publicPlayer(answerer) : null,
    question: room.question,
    candidates: isAsker ? room.candidates() : null,
    reveal: null,
  };
}

/** Kick off a round: question comes from the content DB when available. */
function startRound(room: Room): void {
  const question = store.pickQuestion(room.lang, room.playedQuestions) ?? AI_QUESTION_PLACEHOLDER[room.lang];
  const { asker, answerer } = room.beginRound(question);
  room.trackQuestion(question);
  room.clearRoundLaunching();

  for (const p of room.publicList) {
    const conn = { room } as Connection;
    const target = room.player(p.id);
    if (!target) continue;
    send(target.ws, {
      type: "round_start",
      round: room.round,
      asker: publicPlayer(asker),
      answerer: publicPlayer(answerer),
      question,
      yourRole: roleFor(room, p.id),
    });
  }
}

export function handleConnection(ws: WebSocket): void {
  const conn: Connection = { ws };

  ws.on("message", (raw) => {
    const msg = safeParse(raw);
    if (!msg || typeof msg.type !== "string") {
      sendError(ws, "invalid message");
      return;
    }
    switch (msg.type) {
      case "join":
        join(conn, msg as JoinMsg);
        break;
      case "submit_answer":
        submitAnswer(conn, msg as AnswerMsg);
        break;
      case "submit_guess":
        submitGuess(conn, msg as GuessMsg);
        break;
      case "next_round":
        nextRound(conn);
        break;
      default:
        sendError(ws, "unknown message type");
    }
  });

  ws.on("close", () => leave(conn));
  ws.on("error", () => leave(conn));
}

// ---------------------------------------------------------------------------
// message handlers
// ---------------------------------------------------------------------------

function join(conn: Connection, msg: JoinMsg): void {
  if (conn.room) {
    sendError(conn.ws, "already in a room");
    return;
  }
  const name = String(msg.name ?? "").trim().slice(0, 24) || "player";
  const room = roomManager.get(String(msg.room ?? ""));

  if (!room) {
    sendError(conn.ws, `room ${msg.room} not found`, true);
    conn.ws.close();
    return;
  }
  if (room.isFull) {
    sendError(conn.ws, `room ${room.code} is full (${room.maxPlayers} players max)`, true);
    conn.ws.close();
    return;
  }

  // language locks on the first joiner — rooms stay monolingual so the
  // question, the AI bluffs and the roasts all come in one voice.
  // Checked BEFORE addPlayer: once seated, "first" is already gone.
  const isFirst = room.isFirstJoiner;
  const requested = msg.lang === "zh" ? "zh" : "en";
  const player = room.addPlayer(name, conn.ws);
  conn.playerId = player.id;
  conn.room = room;

  if (isFirst) room.lang = requested;

  send(conn.ws, {
    type: "joined",
    room: room.code,
    you: publicPlayer(player),
    players: room.publicList,
    maxPlayers: room.maxPlayers,
    lang: room.lang,
  });
  send(conn.ws, stateFor(conn));
  room.broadcast(
    {
      type: "player_joined",
      player: publicPlayer(player),
      players: room.publicList,
    },
    player.id,
  );

  // The table starts the round manually once enough players are seated.
}

function submitAnswer(conn: Connection, msg: AnswerMsg): void {
  const { room, playerId } = conn;
  if (!room || !playerId) return sendError(conn.ws, "join a room first");
  if (room.phase !== "question") return sendError(conn.ws, "no question is open");
  if (playerId !== room.answererId) return sendError(conn.ws, "only the answerer replies");

  const text = String(msg.text ?? "").trim().slice(0, 500);
  if (!text) return sendError(conn.ws, "empty answer");

  const answerer = room.answerer()!;
  answerer.facts.push(text); // growing profile for AI impersonation

  // The house writes its bluffs while the table watches — phase: forging.
  room.phase = "forging";
  room.broadcast({ type: "forging" });

  void impersonate(room.question ?? "", answerer.name, answerer.facts, text, room.lang).then((forged) => {
    // Round died while the AI was thinking (answerer left) → drop the bluffs.
    if (room.phase !== "forging" || room.answererId !== answerer.id) return;
    room.lockAnswer(text, forged.texts);
    // Asker gets the shuffled candidates; everyone else is told to sit tight —
    // the slot layout must never reach the other seats.
    for (const p of room.publicList) {
      const target = room.player(p.id);
      if (!target) continue;
      const isAsker = p.id === room.askerId;
      send(target.ws, {
        type: "awaiting_guess",
        candidates: isAsker ? room.candidates() : null,
      });
    }
  });
}

function submitGuess(conn: Connection, msg: GuessMsg): void {
  const { room, playerId } = conn;
  if (!room || !playerId) return sendError(conn.ws, "join a room first");
  const choice = msg.choice;
  if (!Number.isInteger(choice)) return sendError(conn.ws, "pick a card");

  const reveal = room.submitGuess(playerId, choice);
  if (!reveal) {
    // A guess already accepted this round makes a repeat submit_guess a
    // no-op, not an error — the asker's double-click second message lands
    // here and must not disturb the table. Anything else stays a real
    // rejection (banner, not a kick).
    if (!room.guessLocked || playerId !== room.askerId) {
      sendError(conn.ws, "no guess is allowed right now");
    }
    return;
  }

  const asker = room.asker();
  const answerer = room.answerer();
  if (!asker || !answerer) return;

  // asker scores by calling the forgery; answerer scores by fooling them
  room.award(reveal.correct ? asker.id : answerer.id);

  room.broadcast({
    type: "reveal",
    round: room.round,
    asker: publicPlayer(asker),
    answerer: publicPlayer(answerer),
    reveal,
    players: room.publicList,
  });
}

function nextRound(conn: Connection): void {
  const { room, playerId } = conn;
  if (!room || !playerId) return sendError(conn.ws, "join a room first");

  if (room.needsRoundStart) {
    room.markRoundLaunching(playerId);
    startRound(room);
    return;
  }
  if (room.phase === "reveal") {
    room.markRoundLaunching(playerId);
    room.resetRound();
    room.phase = "waiting";
    room.clearRoundLaunching();
    // Everyone gets a fresh snapshot (asker/answerer cleared).
    for (const p of room.publicList) {
      const target = room.player(p.id);
      if (target) send(target.ws, stateFor({ room, playerId: p.id, ws: target.ws }));
    }
    // Then immediately launch the next round.
    room.markRoundLaunching(playerId);
    startRound(room);
    return;
  }
  sendError(conn.ws, "round in progress");
}

function leave(conn: Connection): void {
  const { room, playerId } = conn;
  if (room && playerId) {
    // pass the dying socket: if the seat was taken over by a reconnect, this
    // close is a no-op — the seat (and the running round) stays intact
    const removed = room.removePlayer(playerId, conn.ws);
    if (removed) {
      room.broadcast({
        type: "player_left",
        playerId: removed.id,
        player: publicPlayer(removed),
        players: room.publicList,
      });
      // Asker/answerer bailed mid-round → abort and send fresh state.
      if (room.abortIfMidRound(playerId)) {
        for (const p of room.publicList) {
          const target = room.player(p.id);
          if (target) send(target.ws, stateFor({ room, playerId: p.id, ws: target.ws }));
        }
      }
    }
  }
  conn.room = undefined;
  conn.playerId = undefined;
}
