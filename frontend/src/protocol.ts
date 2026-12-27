// Mirror of backend/src/protocol.ts — keep in sync.

export interface PlayerPublic {
  id: string;
  name: string;
  /** points earned across rounds */
  score: number;
  /** facts the machine has on file for this player (F11: profile visibility) */
  facts: number;
}

export type GamePhase = "waiting" | "question" | "forging" | "guessing" | "reveal";
export type Role = "asker" | "answerer" | "spectator";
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
  | { type: "submit_answer"; text: string }
  | { type: "submit_guess"; choice: Slot }
  | { type: "next_round" };

/** server → client */
export type ServerMessage =
  | { type: "joined"; room: string; you: PlayerPublic; players: PlayerPublic[]; maxPlayers: number; lang: Lang }
  | { type: "player_joined"; player: PlayerPublic; players: PlayerPublic[] }
  | { type: "player_left"; playerId: string; player: PlayerPublic; players: PlayerPublic[] }
  | {
      type: "state";
      phase: GamePhase;
      round: number;
      asker: PlayerPublic | null;
      answerer: PlayerPublic | null;
      question: string | null;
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
  | { type: "awaiting_guess"; candidates: string[] | null }
  | {
      type: "reveal";
      round: number;
      asker: PlayerPublic;
      answerer: PlayerPublic;
      reveal: Reveal;
      players: PlayerPublic[];
    }
  | { type: "error"; message: string; fatal?: boolean };
