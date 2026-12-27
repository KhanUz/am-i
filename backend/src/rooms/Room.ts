import { WebSocket } from "ws";
import type { GamePhase, Lang, PlayerPublic, Reveal, Slot } from "../protocol.js";
import { store } from "../db/store.js";

export interface Player {
  id: string;
  name: string;
  ws: WebSocket;
  /** Everything this player has locked in — the AI's growing knowledge of them. */
  facts: string[];
  /** asker: +1 for a correct guess · answerer: +1 for fooling the asker */
  score: number;
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}export class Room {
  readonly code: string;
  readonly maxPlayers: number;
  readonly createdAt = Date.now();
  /** Room language, locked by the first joiner's client. Drives content + AI. */
  lang: Lang = "en";

  private players = new Map<string, Player>();
  /**
   * Recently departed players by name, kept so a reconnecting player restores
   * their seat: same id, score and profile. Pruned lazily on re-add.
   */
  private departed = new Map<
    string,
    { id: string; name: string; score: number; facts: string[]; at: number }
  >();

  /** Answerer locked in; the house's bluff is being forged (AI in flight). */
  forging = false;

  // game state
  round = 0;
  phase: GamePhase = "waiting";
  askerId: string | null = null;
  answererId: string | null = null;
  question: string | null = null;
  /** roundStartedBy guards against duplicate `next_round` while one is launching */
  private roundStartedBy: string | null = null;
  private realAnswer: string | null = null;
  /** Shuffled candidates: one real answer + N bluffs. `realSlot` is its index. */
  private slots: { texts: string[]; realSlot: Slot } | null = null;
  private chosenSlot: Slot | null = null;
  /**
   * Questions already served in this room this cycle — passed to the store so
   * repeats are avoided. Cleared once every DB question has been played.
   */
  playedQuestions: string[] = [];

  constructor(code: string, maxPlayers: number) {
    this.code = code;
    this.maxPlayers = maxPlayers;
  }

  get isFull(): boolean {
    return this.players.size >= this.maxPlayers;
  }

  /** True before anyone has joined — the language locks on the first seat. */
  get isFirstJoiner(): boolean {
    return this.players.size === 0;
  }

  /** A fresh round can start once at least two players are seated and idle. */
  get needsRoundStart(): boolean {
    return this.phase === "waiting" && this.players.size >= 2 && !this.roundStartedBy;
  }

  get publicList(): PlayerPublic[] {
    return [...this.players.values()]
      .map(({ id, name, score, facts }) => ({ id, name, score, facts: facts.length }))
      .sort((x, y) => y.score - x.score || x.name.localeCompare(y.name));
  }

  player(id: string | null | undefined): Player | undefined {
    return id ? this.players.get(id) : undefined;
  }

  /** the live player with this exact name, if seated */
  byName(name: string): Player | undefined {
    return [...this.players.values()].find((p) => p.name === name);
  }

  asker(): Player | undefined {
    return this.player(this.askerId);
  }

  answerer(): Player | undefined {
    return this.player(this.answererId);
  }

  addPlayer(name: string, ws: WebSocket): Player {
    const now = Date.now();

    // prune stale departures (30 min seat memory)
    for (const [k, v] of this.departed) {
      if (now - v.at > 30 * 60_000) this.departed.delete(k);
    }

    // reconnecting player → restore their seat (id, score, facts)
    const gone = this.departed.get(name);
    if (gone) {
      this.departed.delete(name);
      const player: Player = { id: gone.id, name, ws, facts: gone.facts, score: gone.score };
      this.players.set(player.id, player);
      return player;
    }

    // seat takeover: a join whose name matches a LIVE player is a reconnect
    // racing the dead socket (funnel/tunnel hiccups) — hand the seat over
    // (same id, score, facts) so role state (askerId/answererId) stays
    // theirs. The old socket's eventual close is then a no-op (leave()).
    const seated = this.byName(name);
    if (seated) {
      seated.ws = ws;
      return seated;
    }

    // duplicate live name (a genuinely different player picking the same
    // handle) → auto-dedupe so chips and reveals stay unambiguous
    const liveNames = new Set([...this.players.values()].map((p) => p.name));
    if (liveNames.has(name)) {
      let n = 2;
      while (liveNames.has(`${name}-${n}`)) n += 1;
      name = `${name}-${n}`;
    }

    const player: Player = { id: crypto.randomUUID(), name, ws, facts: [], score: 0 };
    this.players.set(player.id, player);
    return player;
  }

  /** Award a point and return the scorer. */
  award(playerId: string): Player | undefined {
    const p = this.players.get(playerId);
    if (p) p.score += 1;
    return p;
  }

  /**
   * Remove the seat owned by this socket. Returns the removed player, or
   * undefined if the id was unknown — or if the seat was taken over by a
   * fresh socket (funnel reconnect raced the dead one): the dying socket's
   * close must not evict the new holder, park the seat, or abort the round.
   */
  removePlayer(id: string, ws: WebSocket): Player | undefined {
    const player = this.players.get(id);
    if (!player) return undefined;
    // seat takeover happened if the seat's live socket isn't the dying one
    if (player.ws !== ws) return undefined;
    this.players.delete(id);
    // remember the seat so the same name rejoins with score + profile intact
    this.departed.set(player.name, {
      id: player.id,
      name: player.name,
      score: player.score,
      facts: player.facts,
      at: Date.now(),
    });
    return player;
  }

  /**
   * Begin a round: asker + answerer are picked at random (distinct), everyone
   * else sits out as a spectator this round. `question` comes from the AI.
   */
  beginRound(question: string): { asker: Player; answerer: Player } {
    const ids = [...this.players.keys()];
    this.askerId = pick(ids);
    this.answererId = pick(ids.filter((id) => id !== this.askerId));
    this.round += 1;
    this.question = question;
    this.phase = "question";
    this.realAnswer = null;
    this.slots = null;
    this.chosenSlot = null;
    return { asker: this.asker()!, answerer: this.answerer()! };
  }

  markRoundLaunching(byPlayerId: string | null): void {
    this.roundStartedBy = byPlayerId;
  }

  clearRoundLaunching(): void {
    this.roundStartedBy = null;
  }

  /**
   * Answerer locks in their real answer. The AI bluffs are shuffled in at
   * random positions — nobody but the server knows the layout; `realSlot`
   * records which index the real answer landed on.
   */
  lockAnswer(realAnswer: string, aiAnswers: string[]): void {
    this.realAnswer = realAnswer;
    const realSlot = Math.floor(Math.random() * (aiAnswers.length + 1));
    const texts = [...aiAnswers];
    texts.splice(realSlot, 0, realAnswer);
    this.slots = { texts, realSlot };
    this.phase = "guessing";
  }

  /** a guess was already accepted this round (double-click guard) */
  get guessLocked(): boolean {
    return this.chosenSlot !== null;
  }

  /** Asker locks in their pick. Returns null unless a guess is legal now. */
  submitGuess(guesserId: string, choice: Slot): Reveal | null {    if (this.phase !== "guessing" || this.slots === null) return null;
    if (guesserId !== this.askerId) return null;
    if (!Number.isInteger(choice) || choice < 0 || choice >= this.slots.texts.length) return null;
    this.chosenSlot = choice;
    this.phase = "reveal";
    const correct = choice === this.slots.realSlot;
    return {
      realSlot: this.slots.realSlot,
      chosenSlot: choice,
      correct,
      realText: this.slots.texts[this.slots.realSlot],
      aiTexts: this.slots.texts.filter((_, i) => i !== this.slots!.realSlot),
      // Roast quip from the DB: "hit" when the asker saw through the house.
      roast: store.pickRoast(correct ? "hit" : "miss", this.lang),
    };
  }

  /** Remember which questions this room has seen; reset the cycle when exhausted. */
  trackQuestion(question: string): void {
    if (this.playedQuestions.includes(question)) return;
    this.playedQuestions.push(question);
    if (store.exhausted(this.playedQuestions)) this.playedQuestions = [];
  }

  /** Candidates shown to the asker while guessing (order is shuffled). */
  candidates(): string[] | null {
    if (!this.slots) return null;
    return this.slots.texts;
  }

  /** Abort an in-flight round (asker/answerer left) back to waiting. */
  abortIfMidRound(leaverId: string): boolean {
    const midRound =
      this.phase === "question" || this.phase === "forging" || this.phase === "guessing";
    const involved = leaverId === this.askerId || leaverId === this.answererId;
    if (midRound && involved) {
      this.forging = false; // any in-flight AI call's result is discarded
      this.resetRound();
      this.phase = "waiting";
      return true;
    }
    return false;
  }

  /** Clear per-round identity fields once a round ends or aborts. */
  resetRound(): void {
    this.forging = false;
    this.askerId = null;
    this.answererId = null;
    this.question = null;
    this.realAnswer = null;
    this.slots = null;
    this.chosenSlot = null;
  }

  broadcast(message: unknown, excludeId?: string): void {
    const raw = JSON.stringify(message);
    for (const p of this.players.values()) {
      if (p.id !== excludeId && p.ws.readyState === WebSocket.OPEN) {
        p.ws.send(raw);
      }
    }
  }
}
