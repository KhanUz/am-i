import { useEffect, useRef, useState } from "react";
import type { Slot } from "./protocol";
import { useRoom } from "./useRoom";
import ShaderBackground from "./ShaderBackground";
import { play, isMuted, setMuted, onMuteChange, startMusic } from "./sfx";

/* ---------- small pieces ---------- */

/** The dashed code pill — click to copy the room code (F26: one share action). */
function CodePill({ code }: { code: string | null }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  const copy = () => {
    if (!code) return;
    // the code alone is what friends type into the join box — nothing else
    const text = code;
    const done = () => {
      play("arm"); // soft tick on copy
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1400);
    };
    // navigator.clipboard is secure-context only and flaky on mobile browsers;
    // the execCommand path runs inside the tap gesture, so it still works there
    const fallback = () => {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      // off-screen but focusable — display:none breaks selection on iOS
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      try {
        if (document.execCommand("copy")) done();
      } catch {
        /* clipboard refused — leave the pill as it is */
      }
      document.body.removeChild(ta);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else {
      fallback();
    }
  };

  return (
    <button
      className={`code-pill ${copied ? "copied" : ""}`}
      onClick={copy}
      title="click to copy room code"
    >
      {copied ? "copied" : code}
    </button>
  );
}

/** (removed — the code pill is the single share affordance, F26) */

const ROLE_TEXT: Record<string, { label: string; hint: string }> = {
  asker: { label: "the caller", hint: "call the bluff" },
  answerer: { label: "the hand", hint: "play it straight" },
  spectator: { label: "the rail", hint: "watch the action" },
};

/** The house small-talks while the room fills. Index by seat count. */
const WAITING_LINES = [
  "the house waits. the house is patient.",
  "one seat taken. the house has already started a file.",
  "two of you. that's a game. the house is dealing.",
  "three. the house likes a full table — more to learn.",
  "four. the house is shuffling its questions.",
  "full table. the house is going to enjoy this.",
];

/** Lines for the moments where the table waits on one person. */
const TABLE_WAIT_LINES = {
  answerer: "the house reads every word. take your time.",
  asker: "two answers on the table. one of them lies. the house knows which.",
  locked: "locked in. the house is watching the caller's eyes.",
  deciding: "the answers are in. the house savors this part.",
  forging: "the house is writing. it has read every word you've ever dealt it.",
};

function RoleBadge({ role }: { role: string }) {
  const r = ROLE_TEXT[role] ?? ROLE_TEXT.spectator;
  // F6: the hint is rendered inline (not a hover title) — touch players and
  // glance-readers in voice chat never see title attributes.
  return (
    <span className={`role-badge ${role}`}>
      <b>{r.label}</b>
      <span className="role-hint">{r.hint}</span>
    </span>
  );
}

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`card ${className}`}>{children}</section>;
}

/**
 * The eye of the house — the game's companion creature (Krillion's krill).
 * Pure CSS: an iris that tracks a target, lids that close with mood.
 * moods: idle (watching), study (reading your answer), decide (narrow slit),
 * pleased (win), smug (fooled you).
 */
function HouseEye({ mood, look }: { mood: string; look: string }) {
  return (
    <span className={`house-eye mood-${mood}`} aria-hidden="true">
      <span className="eye-ball" style={{ "--look-x": look } as React.CSSProperties}>
        <span className="eye-pupil" />
      </span>
    </span>
  );
}

/** Speaker toggle — the table can be quiet. State persists in localStorage. */
function SoundToggle() {
  const [muted, setLocal] = useState(isMuted());
  useEffect(() => onMuteChange(setLocal), []);
  return (
    <button
      className="sound-toggle"
      onClick={() => setMuted(!muted)}
      aria-pressed={muted}
      title={muted ? "sound off — click to unmute" : "sound on — click to mute"}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        {/* speaker body */}
        <path
          d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4Z"
          fill="currentColor"
        />
        {muted ? (
          // crossed out
          <path d="M15.5 9.5 20 14M20 9.5 15.5 14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        ) : (
          // two arcs of sound
          <path
            d="M15.5 9.8a3.2 3.2 0 0 1 0 4.4M18 8a6 6 0 0 1 0 8"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        )}
      </svg>
    </button>
  );
}

/* ---------- app ---------- */

export default function App() {
  const room = useRoom();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [draft, setDraft] = useState("");

  const cleanName = name.trim() || "player";
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [joinNudge, setJoinNudge] = useState<string | null>(null);
  const [pendingGuess, setPendingGuess] = useState<Slot | null>(null);
  // eye of the house: iris tracks the cursor (hook lives above the early return)
  const [eyeLook, setEyeLook] = useState("0px");
  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      // iris follows the cursor across the window, clamped to ±5px
      const x = Math.max(-5, Math.min(5, (ev.clientX / window.innerWidth - 0.5) * 10));
      setEyeLook(`${x.toFixed(1)}px`);
    };
    window.addEventListener("pointermove", onMove);
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  useEffect(() => {
    const unlock = () => {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
      startMusic();
    };
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
    return () => {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    };
  }, []);

  // F1: a shared link carries ?room=CODE — prefill and point at the name field.
  const [fromLink, setFromLink] = useState(false);
  useEffect(() => {
    const urlCode = new URLSearchParams(location.search).get("room");
    if (urlCode) {
      setCode(urlCode.toUpperCase().slice(0, 4));
      setFromLink(true);
    }
  }, []);

  // disarming: a new phase invalidates an armed (unconfirmed) guess (F19)
  useEffect(() => {
    if (room.gamePhase !== "guessing") setPendingGuess(null);
  }, [room.gamePhase]);

  // the room's atmosphere: shader background follows the game's pulse
  const shaderMood =
    room.phase !== "in_room"
      ? "idle"
      : room.gamePhase === "question" || room.gamePhase === "forging"
        ? "question"
        : room.gamePhase === "guessing"
          ? "guessing"
          : room.gamePhase === "reveal"
            ? room.reveal?.correct
              ? "win"
              : "lose"
            : "idle";

  // F27: one-tap rejoin after a refresh or lost tab.
  const rejoin = room.lastSession();

  /* ----- lobby: the table before the deal ----- */
  if (room.phase !== "in_room") {
    return (
      <div className="app lobby">
        <ShaderBackground mood={shaderMood} />
        <div className="lobby-head">
          <h1 className="logo big">
            am <span className="logo-q">i</span>
          </h1>
          <p className="tagline">two answers. one is a lie. spot the real one.</p>
          <HouseEye mood="idle" look={eyeLook} />
        </div>

        <div className="lobby-split">
          <form className="lobby-pane" onSubmit={(ev) => { ev.preventDefault(); room.createAndJoin(cleanName); }}>
            <span className="card-kicker">take a seat — deal me in</span>
            <input
              value={name}
              onChange={(ev) => setName(ev.target.value)}
              placeholder="your name"
              aria-label="your name"
              maxLength={24}
              autoFocus={!fromLink}
            />
            <button className="btn primary" disabled={room.phase === "connecting"}>
              {room.phase === "connecting" ? "connecting…" : "deal me in"}
            </button>
          </form>

          <form
            className="lobby-pane"
            onSubmit={(ev) => {
              ev.preventDefault();
              // F14: validate on submit with an inline nudge, not a dead button
              if (!code.trim()) {
                setJoinNudge("enter the 4-letter code");
                return;
              }
              setJoinNudge(null);
              room.connect(code.trim(), cleanName);
            }}
          >
            <span className="card-kicker">a game is running — sit down</span>
            <input
              value={name}
              onChange={(ev) => setName(ev.target.value)}
              placeholder="your name"
              aria-label="your name"
              maxLength={24}
              autoFocus={fromLink}
            />
            <input
              value={code}
              onChange={(ev) => {
                setCode(ev.target.value.toUpperCase());
                setJoinNudge(null);
              }}
              placeholder="CODE"
              aria-label="room code"
              maxLength={4}
              className="code-input"
              required
            />
            <button className="btn primary" disabled={room.phase === "connecting"}>
              {room.phase === "connecting" ? "connecting…" : "sit down"}
            </button>
            {joinNudge && <p className="pane-nudge">{joinNudge}</p>}
          </form>
        </div>

        {rejoin && room.phase !== "connecting" && (
          <button
            className="btn subtle rejoin"
            onClick={() => room.connect(rejoin.code, rejoin.name)}
          >
            rejoin {rejoin.code} as {rejoin.name}
          </button>
        )}

        {room.phase === "error" && <p className="error">{room.error}</p>}
      </div>
    );
  }

  /* ----- room ----- */
  const inRound = room.gamePhase !== "waiting";

  const tally = {
    house: room.history.filter((h) => !h.correct).length,
    table: room.history.filter((h) => h.correct).length,
  };

  return (
    <div className="app">
      <ShaderBackground mood={shaderMood} />
      {/* one HUD card — same visual language as the content cards below */}
      <header className="hud">
        <div className="hud-row">
          <span className="logo">am i</span>
          <CodePill code={room.roomCode} />
          <span className="hud-spacer" />
          <SoundToggle />
          {confirmLeave ? (
            <>
              <span className="confirm-text">
                {inRound ? "round aborts for everyone — leave?" : "leave the room?"}
              </span>
              <button className="btn subtle danger" onClick={room.reset}>
                leave
              </button>
              <button className="btn subtle" onClick={() => setConfirmLeave(false)}>
                stay
              </button>
            </>
          ) : (
            <button className="btn subtle" onClick={() => setConfirmLeave(true)}>
              leave
            </button>
          )}
        </div>

      {/* F3: server errors were previously invisible in-room */}
      {room.error && (
        <div className="error-banner" role="status">
          <span>{room.error}</span>
          <button className="banner-close" aria-label="dismiss" onClick={() => room.dismissError?.()}>
            ×
          </button>
        </div>
      )}

      {inRound && (
          <div className="round-strip">
            <span className="round-num">round {room.round}</span>
            <RoleBadge role={room.role} />
            <span className="hud-spacer" />
            {/* house vs table — the standing score of the war in the room */}
            {(tally.house > 0 || tally.table > 0) && (
              <span className="tally-inline">
                <span className="tally house-side">house {tally.house}</span>
                <span className="tally-vs">·</span>
                <span className="tally table-side">table {tally.table}</span>
              </span>
            )}
          </div>
        )}
      </header>

      <main className="table">
        {/* ---- waiting ---- */}
        {room.gamePhase === "waiting" && (
          <Card className="center">
            <div className="pulse-dot" />
            <h2>waiting for players</h2>
            {/* F12: seats fill as players join — the recruiting screen shows progress */}
            <div className="seats" aria-label={`${Math.min(room.players.length, 2)} of 2 seats filled`}>
              {Array.from({ length: 2 }, (_, i) => {
                const p = room.players[i];
                return (
                  <span key={i} className={`seat ${p ? "filled" : ""} ${p?.id === room.you?.id ? "is-you" : ""}`}>
                    {p ? (p.id === room.you?.id ? "you" : p.name) : "—"}
                  </span>
                );
              })}
            </div>
            <p className="muted">
              {room.players.length >= 2
                ? <>{room.players.length} seated — ready to play. share the code <b>{room.roomCode}</b>.</>
                : <>{room.players.length} seated — need 2 to start. share the code <b>{room.roomCode}</b>.</>}
            </p>
            <button
              className="btn primary"
              disabled={room.players.length < 2}
              onClick={() => {
                play("deal");
                room.nextRound();
              }}
            >
              start game
            </button>
            {/* F10: the rules travel with the room — link-joiners land here */}
            <p className="how-this-works">
              how it works: we deal a question. one of you answers privately.
              we stack a second answer in their voice — the caller has to
              spot the real one.
            </p>
            {/* the house talks while you wait */}
            <p className="house-whisper machine">{WAITING_LINES[room.players.length % WAITING_LINES.length]}</p>
          </Card>
        )}

        {/* ---- question ---- */}
        {room.gamePhase === "question" && (
          <>
            <Card className="question machine">
              <span className="card-kicker">we ask</span>
              <p className="question-text">{room.question}</p>
              {/* F11: the differentiator made visible — the house's file grows */}
              {room.players.some((p) => p.facts > 0) && (
                <p className="machine-knows">
                  the house knows{" "}
                  {room.players
                    .filter((p) => p.facts > 0)
                    .map((p) => `${p.facts} fact${p.facts === 1 ? "" : "s"} on ${p.name}`)
                    .join(" · ")}
                </p>
              )}
            </Card>

            {room.role === "answerer" ? (
              <Card className="action private">
                <span className="card-kicker">
                  <span className="lock" aria-hidden="true">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      {/* padlock: body + shackle, stroked in ink */}
                      <rect x="5" y="10.5" width="14" height="10" rx="1.5" stroke="currentColor" strokeWidth="2" />
                      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" stroke="currentColor" strokeWidth="2" />
                    </svg>
                  </span>{" "}
                  {/* F6: text rides in its own span — the flex row stays
                     [icon, span] and wraps internally on narrow screens,
                     instead of pushing the icon onto its own line */}
                  <span>your real answer — nobody else sees it</span>
                </span>
                <textarea
                  value={draft}
                  onChange={(ev) => setDraft(ev.target.value)}
                  onKeyDown={(ev) => {
                    // F8: Ctrl/Cmd+Enter locks without reaching for the mouse
                    if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter" && draft.trim()) {
                      ev.preventDefault();
                      play("lock"); // the card hits the felt
                      room.submitAnswer(draft.trim());
                      setDraft("");
                    }
                  }}
                  placeholder="type your honest answer…"
                  rows={3}
                  maxLength={500}
                  autoFocus
                />
                {/* F24: soft counter, quiet until near the cap */}
                <span className={`char-counter ${draft.length > 440 ? "near" : ""}`}>
                  {500 - draft.length} left
                </span>
                <button
                  className="btn primary"
                  disabled={!draft.trim()}
                  onClick={() => {
                    play("lock"); // the card hits the felt
                    room.submitAnswer(draft.trim());
                    setDraft("");
                  }}
                >
                  lock answer <span className="btn-kbd">⌃⏎</span>
                </button>
              </Card>
            ) : (
              <Card className="center">
                <div className="pulse-dot" />
                <p className="muted">
                  waiting for <b>{room.answerer?.name}</b> to answer…
                </p>
                <p className="house-whisper machine">{TABLE_WAIT_LINES.answerer}</p>
              </Card>
            )}
          </>
        )}

        {/* ---- forging: the answer is in — the house is writing its bluff ---- */}
        {room.gamePhase === "forging" && (
          <Card className="center">
            <div className="pulse-dot" />
            <p className="muted">
              {room.role === "answerer"
                ? "locked in. the house is composing…"
                : `the answers are coming — the house is composing ${room.answerer?.name}'s card…`}
            </p>
            <p className="house-whisper machine">{TABLE_WAIT_LINES.forging}</p>
            <p className="machine-knows">
              the house knows{" "}
              {room.players.find((p) => p.id === room.answerer?.id)?.facts ?? 0} fact(s) on{" "}
              {room.answerer?.name}
            </p>
          </Card>
        )}

        {/* ---- guessing ---- */}
        {room.gamePhase === "guessing" && (
          <>
            <Card className="question machine">
              <span className="card-kicker">we ask</span>
              <p className="question-text">{room.question}</p>
              {/* F11: the differentiator made visible — the house's file grows */}
              {room.players.some((p) => p.facts > 0) && (
                <p className="machine-knows">
                  the house knows{" "}
                  {room.players
                    .filter((p) => p.facts > 0)
                    .map((p) => `${p.facts} fact${p.facts === 1 ? "" : "s"} on ${p.name}`)
                    .join(" · ")}
                </p>
              )}
            </Card>

            {room.role === "asker" && room.candidates ? (
              <Card className="action">
                <span className="card-kicker">
                  one of these is {room.answerer?.name} — pick the real one
                </span>
                <div className="slots">
                  {(["a", "b"] as Slot[]).map((slot, i) => (
                    <button
                      key={slot}
                      className={`slot-card ${pendingGuess === slot ? "armed" : ""}`}
                      style={{ animationDelay: `${i * 0.12}s` }}
                      onClick={() =>
                        // F19: first tap arms, second tap confirms — a stray
                        // click can't end the round for everyone
                        pendingGuess === slot
                          ? (play("call"), room.submitGuess(slot))
                          : (play("arm"), setPendingGuess(slot))
                      }
                    >
                      <span className="slot-letter">{slot.toUpperCase()}</span>
                      <span className="slot-text">
                        {slot === "a" ? room.candidates!.a : room.candidates!.b}
                      </span>
                      {pendingGuess === slot && (
                        <span className="slot-confirm">tap again to lock this pick</span>
                      )}
                    </button>
                  ))}
                </div>
              </Card>
            ) : (
              <Card className="center">
                <div className="pulse-dot" />
                <p className="muted">
                  {room.role === "asker"
                    ? "answers locked…"
                    : room.role === "answerer"
                      ? `locked in — waiting for ${room.asker?.name} to call it…`
                      : `the answers are in — ${room.asker?.name} is deciding…`}
                </p>
                <p className="house-whisper machine">
                  {room.role === "asker"
                    ? TABLE_WAIT_LINES.asker
                    : room.role === "answerer"
                      ? TABLE_WAIT_LINES.locked
                      : TABLE_WAIT_LINES.deciding}
                </p>
              </Card>
            )}
          </>
        )}

        {/* ---- reveal ---- */}
        {room.gamePhase === "reveal" && room.reveal && (
          <div className="reveal-stage">
            <div className={`verdict-band ${room.reveal.correct ? "win" : "lose"}`}>
              <span className="verdict-stamp">
                {room.reveal.correct ? "called" : "played"}
              </span>
              <Card className={`verdict ${room.reveal.correct ? "win" : "lose"}`}>
                <span className="card-kicker">round {room.round} — the verdict</span>
                {/* F15: name the winner, not the loser */}
                <h2>
                  {room.reveal.correct ? (
                    <>
                      <b>{room.asker?.name}</b> called the bluff
                    </>
                  ) : (
                    <>
                      <b>{room.asker?.name}</b> got played
                    </>
                  )}
                </h2>
                <p className="muted ink-muted">
                  picked the {room.reveal.correct ? "real answer" : "fake"} —{" "}
                  <b>{room.reveal.correct ? room.asker?.name : room.answerer?.name}</b> takes
                  the point
                </p>
                {/* standings after this round — the scoreboard lives here now */}
                <p className="standings">
                  {room.players
                    .slice()
                    .sort((a, b) => b.score - a.score)
                    .map((p) => `${p.id === room.you?.id ? "you" : p.name} ${p.score}`)
                    .join(" · ")}
                </p>
              </Card>
            </div>

            <div className="reveal-grid">
              <div className="flip is-flipped" style={{ "--flip-delay": "0.25s" } as React.CSSProperties}>
                <div className="flip-face flip-front" aria-hidden="true">
                  <span className="card-back-mark">?</span>
                </div>
                <div className="flip-face flip-back">
                  <Card
                    className={`reveal real ${
                      room.reveal.chosenSlot === room.reveal.realSlot ? "picked" : ""
                    }`}
                  >
                    <span className="card-kicker">real answer</span>
                    {room.reveal.chosenSlot === room.reveal.realSlot && (
                      <span className="pick-stamp">the caller picked this</span>
                    )}
                    <p>{room.reveal.realText}</p>
                  </Card>
                </div>
              </div>
              <div className="flip is-flipped" style={{ "--flip-delay": "0.45s" } as React.CSSProperties}>
                <div className="flip-face flip-front" aria-hidden="true">
                  <span className="card-back-mark">?</span>
                </div>
                <div className="flip-face flip-back">
                  <Card
                    className={`reveal ai machine ${
                      room.reveal.chosenSlot !== room.reveal.realSlot ? "picked" : ""
                    }`}
                  >
                    <span className="card-kicker">the fake</span>
                    {room.reveal.chosenSlot !== room.reveal.realSlot && (
                      <span className="pick-stamp">the caller picked this</span>
                    )}
                    <p>{room.reveal.aiText}</p>
                  </Card>
                </div>
              </div>
            </div>

            {/* F4: the roast lands last — the house gets the last word */}
            {room.reveal.roast && <p className="roast machine">{room.reveal.roast}</p>}

            <div className="reveal-foot">
              <span className="tally house-side">house {tally.house}</span>
              <span className="tally-vs">·</span>
              <span className="tally table-side">table {tally.table}</span>
            </div>

            <button
              className="btn primary center-btn"
              onClick={() => {
                play("deal");
                room.nextRound();
              }}
            >
              next round
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
