import { useCallback, useEffect, useRef, useState } from "react";
import type {
  GamePhase,
  Lang,
  PlayerPublic,
  Reveal,
  Role,
  ServerMessage,
} from "./protocol.js";
import { play } from "./sfx";
import { loadLang, saveLang } from "./i18n";

export interface PlayerInfo {
  id: string;
  name: string;
  score: number;
  /** facts the machine has on file for this player (F11) */
  facts: number;
}

export interface Candidates {
  /** shuffled candidates: one real answer + N bluffs; indices are slot ids */
  texts: string[];
}

export type Slot = number;

export type RoomPhase = "idle" | "connecting" | "in_room" | "error";

export function useRoom() {
  const wsRef = useRef<WebSocket | null>(null);
  const [phase, setPhase] = useState<RoomPhase>("idle");
  /** lobby language choice — sent with every join, remembered in localStorage */
  const [uiLang, setUiLang] = useState<Lang>(() => loadLang());
  const [error, setError] = useState<string | null>(null);
  /** set when the server rejects the join — onclose then skips reconnecting */
  const fatalRef = useRef(false);

  // double-submit latch: a guess message is in flight (F19's arm→confirm
  // protects against stray clicks; this covers a fast double-click on the
  // confirm tap, whose second submit_guess would land after the reveal and
  // bounce as "no guess is allowed right now")
  const guessSentRef = useRef(false);
  /** {code, name} of the join currently in flight — saved only on "joined" */
  const pendingSessionRef = useRef<{ code: string; name: string } | null>(null);
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [you, setYou] = useState<PlayerInfo | null>(null);
  const [players, setPlayers] = useState<PlayerInfo[]>([]);
  const [history, setHistory] = useState<{ round: number; correct: boolean }[]>([]);
  const [gamePhase, setGamePhase] = useState<GamePhase>("waiting");
  const [round, setRound] = useState(0);
  const [role, setRole] = useState<Role>("spectator");
  const [asker, setAsker] = useState<PlayerInfo | null>(null);
  const [answerer, setAnswerer] = useState<PlayerInfo | null>(null);
  const [question, setQuestion] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<Candidates | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  /** the room's language — locked server-side on first join, echoed in "joined" */
  const [lang, setLang] = useState<Lang>("en");

  const handle = useCallback((msg: ServerMessage) => {
    switch (msg.type) {      case "joined": {
        setPhase("in_room");
        setRoomCode(msg.room);
        setYou(msg.you);
        setPlayers(msg.players);
        setLang(msg.lang);
        // session memory (F27): only a *successful* join is remembered, so a
        // typo'd or dead code never becomes a fake "rejoin" offer
        if (pendingSessionRef.current) {
          try {
            localStorage.setItem(
              "ami:last",
              JSON.stringify({ code: msg.room, name: pendingSessionRef.current.name, at: Date.now() }),
            );
          } catch {
            /* private mode */
          }
          pendingSessionRef.current = null;
        }
        // back online: clear the transient "reconnecting…" banner (F2)
        setError(null);
        break;
      }
      case "state": {
        // Full snapshot — also used when a mid-round round aborts.
        setGamePhase(msg.phase);
        setRound(msg.round);
        setAsker(msg.asker);
        setAnswerer(msg.answerer);
        setQuestion(msg.question);
        setRole("spectator");
        setCandidates(msg.candidates ? { texts: msg.candidates } : null);
        setReveal(msg.reveal);
        break;
      }
      case "round_start": {
        setGamePhase("question");
        setRound(msg.round);
        setAsker(msg.asker);
        setAnswerer(msg.answerer);
        setQuestion(msg.question);
        setRole(msg.yourRole);
        setCandidates(null);
        setReveal(null);
        guessSentRef.current = false; // new round, guessing opens again
        play("deal"); // cards leaving the deck
        break;
      }
      case "forging": {
        // answer locked — the house is composing; swap the answer form out
        // for the waiting card immediately (AI latency is 1–20s)
        setGamePhase("forging");
        break;
      }
      case "awaiting_guess": {
        setGamePhase("guessing");
        // Candidates are addressed to the asker only; slot order is server-shuffled.
        if (msg.candidates) {
          setCandidates({ texts: msg.candidates });
        } else {
          setCandidates(null);
        }
        guessSentRef.current = false; // the asker may now guess — once
        break;
      }
      case "reveal": {
        setGamePhase("reveal");
        setRound(msg.round);
        setAsker(msg.asker);
        setAnswerer(msg.answerer);
        setReveal(msg.reveal);
        setPlayers(msg.players);
        setCandidates(null);
        // round log (gamified HUD): one outcome per round — caller right = win
        setHistory((h) => [...h.filter((x) => x.round !== msg.round), { round: msg.round, correct: msg.reveal.correct }]);
        // the sting follows the verdict
        play(msg.reveal.correct ? "win" : "lose");
        break;
      }
      case "player_joined":
        setPlayers(msg.players);
        break;
      case "player_left":
        setPlayers(msg.players);
        break;
      case "error":
        // fatal = the server rejected the join and is closing the socket
        // ("room not found", "room is full") — go to the error screen.
        // Everything else ("no guess is allowed right now", …) is a
        // transient rejection: show the banner, the connection stays.
        if (msg.fatal) {
          fatalRef.current = true;
          setPhase("error");
          setError(msg.message);
        } else {
          setError(msg.message);
        }
        break;
    }
  }, []);

  // --- connection lifecycle --------------------------------------------------

  /**
   * Session memory (F27): the last join survives a refresh so the lobby can
   * offer one-tap rejoin. URL ?room=CODE (F1) prefills the code.
   */
  const connect = useCallback(
    (code: string, name: string, opts: { isReconnect?: boolean; lang?: Lang } = {}) => {
      setError(null);
      fatalRef.current = false;
      const lang = opts.lang ?? uiLang;

      if (!opts.isReconnect) {
        // A fresh join flips the UI to the connecting screen; a reconnect
        // must NOT — the player stays in-room and watches the banner (F2).
        setPhase("connecting");
        // remembered only after the server confirms the join (see "joined")
        pendingSessionRef.current = { code, name };
      }

      const url = `${location.origin.replace(/^http/, "ws")}/ws`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => ws.send(JSON.stringify({ type: "join", room: code, name, lang }));
      ws.onmessage = (ev) => {
        try {
          handle(JSON.parse(String(ev.data)));
        } catch {
          /* ignore malformed frames */
        }
      };
      ws.onclose = () => {
        if (wsRef.current !== ws) return; // deliberate close (reset/leave)
        // The server refused the join (bad code / full room): show its
        // message and stop — reconnecting can never succeed (F1 link fix).
        if (fatalRef.current) {
          setPhase("error");
          return;
        }
        // Auto-reconnect with backoff (F2): backgrounded phone tabs kill the
        // socket routinely; the seat is restored server-side by name.
        setError(
          opts.isReconnect
            ? "reconnecting…"
            : "connection lost — reconnecting…",
        );
        const attempts = reconnectAttemptsRef.current;
        if (attempts >= 5) {
          // give up: bounce to the lobby with a rejoin offer ready (F27)
          setPhase("error");
          setError("lost the room — your seat is kept for 30 min, tap rejoin.");
          return;
        }
        reconnectAttemptsRef.current = attempts + 1;
        const delay = Math.min(500 * 2 ** attempts, 4000);
        reconnectTimerRef.current = window.setTimeout(() => {
          connectRef.current?.(code, name, { isReconnect: true });
        }, delay);
      };
      return ws;
    },
    [handle, uiLang],
  );

  // Refs so reconnect closures see the latest callbacks without re-subscribing.
  const connectRef = useRef(connect);
  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);
  const reconnectAttemptsRef = useRef(0);
  const reconnectTimerRef = useRef<number | undefined>(undefined);

  const joinedCodeRef = useRef<string | null>(null);
  useEffect(() => {
    // successful (re)join resets the backoff — the error itself is cleared in
    // the "joined" handler (clearing it here would eat the transient banner)
    if (phase === "in_room" && roomCode) {
      reconnectAttemptsRef.current = 0;
      joinedCodeRef.current = roomCode;
    }
  }, [phase, roomCode]);

  /** Creates a room via REST, then joins over WS. */
  const createAndJoin = useCallback(
    async (name: string, lang?: Lang) => {
      setError(null);
      try {
        const res = await fetch("/api/rooms", { method: "POST" });
        if (!res.ok) throw new Error("couldn't create a room — try again");
        const { code } = (await res.json()) as { code: string };
        reconnectAttemptsRef.current = 0;
        connect(code, name, { lang });
      } catch (e) {
        setError((e as Error).message);
        setPhase("error");
      }
    },
    [connect, uiLang],
  );

  /** One-tap rejoin from the lobby: seat kept server-side for 30 min. */
  const lastSession = useCallback((): { code: string; name: string } | null => {
    try {
      const raw = localStorage.getItem("ami:last");
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { code: string; name: string; at: number };
      if (!parsed.code || !parsed.name) return null;
      if (Date.now() - parsed.at > 30 * 60_000) return null;
      return { code: parsed.code, name: parsed.name };
    } catch {
      return null;
    }
  }, []);

  const submitAnswer = useCallback((text: string) => {
    wsRef.current?.send(JSON.stringify({ type: "submit_answer", text }));
  }, []);

  const submitGuess = useCallback((choice: Slot) => {
    // one guess per round: the latch closes on send, reopens when the
    // server opens the next guessing window (awaiting_guess / round_start)
    if (guessSentRef.current) return;
    guessSentRef.current = true;
    wsRef.current?.send(JSON.stringify({ type: "submit_guess", choice }));
  }, []);

  const nextRound = useCallback(() => {
    wsRef.current?.send(JSON.stringify({ type: "next_round" }));
  }, []);

  /** Clear a transient (non-fatal) error banner. */
  const dismissError = useCallback(() => setError(null), []);

  /** Leave / back to lobby. Detach handlers so onclose doesn't flag an error. */
  const reset = useCallback(() => {
    if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = undefined;
    reconnectAttemptsRef.current = 0;
    const ws = wsRef.current;
    if (ws) {
      ws.onclose = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.close();
    }
    wsRef.current = null;
    setPhase("idle");
    setError(null);
    setRoomCode(null);
    setYou(null);
    setPlayers([]);
    setGamePhase("waiting");
    setRound(0);
    setRole("spectator");
    setAsker(null);
    setAnswerer(null);
    setQuestion(null);
    setCandidates(null);
    setReveal(null);
  }, []);

  useEffect(
    () => () => {
      const ws = wsRef.current;
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    },
    [],
  );

  return {
    phase,
    error,
    roomCode,
    you,
    players,
    gamePhase,
    round,
    role,
    asker,
    answerer,
    question,
    candidates,
    reveal,
    history,
    /** in-room language (server-locked) — UI strings key off this */
    lang,
    /** lobby language preference + toggle */
    uiLang,
    setUiLang: (l: Lang) => {
      saveLang(l);
      setUiLang(l);
    },
    createAndJoin,
    lastSession,
    connect,
    submitAnswer,
    submitGuess,
    nextRound,
    dismissError,
    reset,
  };
}
