// Shared WS + REST message protocol.
//
// NOTE: this file is duplicated between backend/src/protocol.ts and
// frontend/src/protocol.ts — keep them in sync (prototype simplification;
// move to a shared package if it grows).

export interface PlayerPublic {
  id: string;
  name: string;
  /** points earned across rounds (asker: correct guesses; answerer: fooling) */
  score: number;
  /** how many facts the machine has on file for this player (F11: profile visibility) */
  facts: number;
}

export type GamePhase = "waiting" | "question" | "forging" | "guessing" | "reveal";
export type Role = "asker" | "answerer" | "spectator";
/** UI/content language. Rooms are monolingual — the language locks at first join. */
export type Lang = "en" | "zh";
/** Answer slot index — 0 is always the real answer; bluffs follow. */
export type Slot = number;

export interface Reveal {
  realSlot: Slot;
  chosenSlot: Slot;
  correct: boolean;
  realText: string;
  /** every bluff that was on the table this round */
  aiTexts: string[];
  /** AI quip on the result — 'hit' when the asker was right, 'miss' when fooled. */
  roast: string | null;
}

/** client → server */
export type ClientMessage =
  | { type: "join"; room: string; name: string; lang?: Lang }
  /** answerer only, while a question is open */
  | { type: "submit_answer"; text: string }
  /** asker only, once all answers are in */
  | { type: "submit_guess"; choice: Slot }
  /** anyone, after a reveal (or to kick off a round in a waiting room) */
  | { type: "next_round" };

/** server → client */
export type ServerMessage =
  | { type: "joined"; room: string; you: PlayerPublic; players: PlayerPublic[]; maxPlayers: number; lang: Lang }
  | { type: "player_joined"; player: PlayerPublic; players: PlayerPublic[] }
  | { type: "player_left"; playerId: string; player: PlayerPublic; players: PlayerPublic[] }
  /** full snapshot — sent on (re)join, or when a round is aborted by a leave */
  | {
      type: "state";
      phase: GamePhase;
      round: number;
      asker: PlayerPublic | null;
      answerer: PlayerPublic | null;
      question: string | null;
      /** judging candidates — filled for the asker only, while guessing */
      candidates: string[] | null;
      reveal: Reveal | null;
    }
  | {
      type: "round_start";
      round: number;
      asker: PlayerPublic;
      answerer: PlayerPublic;
      question: string;
      yourRole: Role;
    }
  /** answerer locked in; the house is writing its bluff (AI in flight) */
  | { type: "forging" }
  /** answerer locked in; asker receives the shuffled candidates, others null */
  | { type: "awaiting_guess"; candidates: string[] | null }
  | {
      type: "reveal";
      round: number;
      asker: PlayerPublic;
      answerer: PlayerPublic;
      reveal: Reveal;
      /** full roster with updated scores */
      players: PlayerPublic[];
    }
  | { type: "error"; message: string; fatal?: boolean };
