import { useEffect, useRef, useState } from "react";
import type { Slot } from "./protocol";
import { useRoom } from "./useRoom";
import ShaderBackground from "./ShaderBackground";
import { play, isMuted, setMuted, onMuteChange, startMusic } from "./sfx";
import { setShaderLoading, pulseShaderMosh } from "./ShaderFilter";

/* ---------- small pieces ---------- */

const SLOT_LETTERS = "ABCDEFGH";

/** The dashed code pill — click to copy the room code (F26: one share action). */
function CodePill({ code, hint, copied: copiedLabel }: { code: string | null; hint: string; copied: string }) {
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
      title={hint}
    >
      {copied ? copiedLabel : code}
    </button>
  );
}

/** (removed — the code pill is the single share affordance, F26) */

import { STRINGS, type Lang, type Strings } from "./i18n";

/** Language toggle for the lobby — rooms lock their language on first join. */
function LangToggle({ lang, onChange }: { lang: Lang; onChange: (l: Lang) => void }) {
  return (
    <div className="lang-toggle" role="group" aria-label="language">
      {(["en", "zh"] as Lang[]).map((l) => (
        <button
          key={l}
          className={`lang-opt ${lang === l ? "on" : ""}`}
          onClick={() => onChange(l)}
          aria-pressed={lang === l}
        >
          {l === "en" ? "EN" : "中文"}
        </button>
      ))}
    </div>
  );
}

function RoleBadge({ role, t }: { role: string; t: Strings }) {
  const r = (t.roles as Record<string, { label: string; hint: string }>)[role] ?? t.roles.spectator;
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
function SoundToggle({ t }: { t: Strings }) {
  const [muted, setLocal] = useState(isMuted());
  useEffect(() => onMuteChange(setLocal), []);
  return (
    <button
      className="sound-toggle"
      onClick={() => setMuted(!muted)}
      aria-pressed={muted}
      title={muted ? t.soundOff : t.soundOn}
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

  // the loading swell: the crtmosh datamosh layer wakes while the house is
  // working — connecting to a room, or forging (an answer was sent and the
  // AI bluff is in flight). Eases back out when the moment passes.
  const houseBusy = room.phase === "connecting" || room.gamePhase === "forging";
  useEffect(() => {
    setShaderLoading(houseBusy);
    return () => setShaderLoading(false);
  }, [houseBusy]);

  // every cut between table states IS a mosh: the corruption spikes as the
  // table changes — reveal lands, a new round is dealt, seats change.
  // Keyed on phase+round so each transition pulses exactly once.
  const moshKey = `${room.phase}:${room.gamePhase}:${room.round}:${room.players.length}`;
  const lastMoshKey = useRef<string | null>(null);
  useEffect(() => {
    if (lastMoshKey.current === null) {
      lastMoshKey.current = moshKey; // first paint is not a transition
      return;
    }
    if (lastMoshKey.current === moshKey) return;
    lastMoshKey.current = moshKey;
    // seating churn gets a shorter pulse than a verdict landing
    pulseShaderMosh(room.gamePhase === "reveal" || room.round > 0 ? 1500 : 900);
  }, [moshKey, room.gamePhase, room.round]);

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

  // UI strings follow the room's language in-room, the toggle in the lobby
  const t: Strings = STRINGS[room.phase === "in_room" ? room.lang : room.uiLang];
  const lang = room.phase === "in_room" ? room.lang : room.uiLang;

  /* ----- lobby: the table before the deal ----- */
  if (room.phase !== "in_room") {
    return (
      <div className="app lobby">
        <ShaderBackground mood={shaderMood} />
        <div className="lobby-head">
          <h1 className="logo big">
            am <span className="logo-q">i</span>
          </h1>
          <p className="tagline">{t.tagline}</p>
          <HouseEye mood="idle" look={eyeLook} />
          <LangToggle lang={room.uiLang} onChange={room.setUiLang} />
        </div>

        <div className="lobby-split">
          <form className="lobby-pane" onSubmit={(ev) => { ev.preventDefault(); room.createAndJoin(cleanName, lang); }}>
            <span className="card-kicker">{t.takeSeat}</span>
            <input
              value={name}
              onChange={(ev) => setName(ev.target.value)}
              placeholder={t.yourName}
              aria-label={t.yourName}
              maxLength={24}
              autoFocus={!fromLink}
            />
            <button className="btn primary" disabled={room.phase === "connecting"}>
              {room.phase === "connecting" ? t.connecting : t.dealIn}
            </button>
          </form>

          <form
            className="lobby-pane"
            onSubmit={(ev) => {
              ev.preventDefault();
              // F14: validate on submit with an inline nudge, not a dead button
              if (!code.trim()) {
                setJoinNudge(t.enterCode);
                return;
              }
              setJoinNudge(null);
              room.connect(code.trim(), cleanName, { lang });
            }}
          >
            <span className="card-kicker">{t.gameRunning}</span>
            <input
              value={name}
              onChange={(ev) => setName(ev.target.value)}
              placeholder={t.yourName}
              aria-label={t.yourName}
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
              aria-label={t.roomCode}
              maxLength={4}
              className="code-input"
              required
            />
            <button className="btn primary" disabled={room.phase === "connecting"}>
              {room.phase === "connecting" ? t.connecting : t.sitDown}
            </button>
            {joinNudge && <p className="pane-nudge">{joinNudge}</p>}
          </form>
        </div>

        {rejoin && room.phase !== "connecting" && (
          <button
            className="btn subtle rejoin"
            onClick={() => room.connect(rejoin.code, rejoin.name, { lang })}
          >
            {t.rejoin(rejoin.code, rejoin.name)}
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
          <CodePill code={room.roomCode} hint={t.copyHint} copied={t.copied} />
          <span className="hud-spacer" />
          <SoundToggle t={t} />
          {confirmLeave ? (
            <>
              <span className="confirm-text">
                {inRound ? t.roundAborts : t.leaveRoom}
              </span>
              <button className="btn subtle danger" onClick={room.reset}>
                {t.leave}
              </button>
              <button className="btn subtle" onClick={() => setConfirmLeave(false)}>
                {t.stay}
              </button>
            </>
          ) : (
            <button className="btn subtle" onClick={() => setConfirmLeave(true)}>
              {t.leave}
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
            <span className="round-num">{t.roundNum(room.round)}</span>
            <RoleBadge role={room.role} t={t} />
            <span className="hud-spacer" />
            {/* house vs table — the standing score of the war in the room */}
            {(tally.house > 0 || tally.table > 0) && (
              <span className="tally-inline">
                <span className="tally house-side">{t.house} {tally.house}</span>
                <span className="tally-vs">·</span>
                <span className="tally table-side">{t.table} {tally.table}</span>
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
            <h2>{t.waitingForPlayers}</h2>
            {/* F12: seats fill as players join — the recruiting screen shows progress */}
            <div className="seats" aria-label={`${Math.min(room.players.length, 2)} of 2 seats filled`}>
              {Array.from({ length: 2 }, (_, i) => {
                const p = room.players[i];
                return (
                  <span key={i} className={`seat ${p ? "filled" : ""} ${p?.id === room.you?.id ? "is-you" : ""}`}>
                    {p ? (p.id === room.you?.id ? t.youName : p.name) : "—"}
                  </span>
                );
              })}
            </div>
            <p className="muted">
              {room.players.length >= 2
                ? <>{t.seatedReady(room.players.length)} <b>{room.roomCode}</b>.</>
                : <>{t.seated(room.players.length)} <b>{room.roomCode}</b>.</>}
            </p>
            <button
              className="btn primary"
              disabled={room.players.length < 2}
              onClick={() => {
                play("deal");
                room.nextRound();
              }}
            >
              {t.startGame}
            </button>
            {/* F10: the rules travel with the room — link-joiners land here */}
            <p className="how-this-works">{t.howItWorks}</p>
            {/* the house talks while you wait */}
            <p className="house-whisper machine">
              {t.waitingLines[room.players.length % t.waitingLines.length]}
            </p>
          </Card>
        )}

        {/* ---- question ---- */}
        {room.gamePhase === "question" && (
          <>
            <Card className="question machine">
              <span className="card-kicker">{t.weAsk}</span>
              <p className="question-text">{room.question}</p>
              {/* F11: the differentiator made visible — the house's file grows */}
              {room.players.some((p) => p.facts > 0) && (
                <p className="machine-knows">
                  {t.houseKnows(
                    room.players
                      .filter((p) => p.facts > 0)
                      .map((p) => t.factOn(p.facts, p.name))
                      .join(" · "),
                  )}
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
                  <span>{t.yourRealAnswer}</span>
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
                  placeholder={t.typeHonest}
                  rows={3}
                  maxLength={500}
                  autoFocus
                />
                {/* F24: soft counter, quiet until near the cap */}
                <span className={`char-counter ${draft.length > 440 ? "near" : ""}`}>
                  {t.left(500 - draft.length)}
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
                  {t.lockAnswer} <span className="btn-kbd">⌃⏎</span>
                </button>
              </Card>
            ) : (
              <Card className="center">
                <div className="pulse-dot" />
                <p className="muted">
                  {t.waitingFor(room.answerer?.name ?? "")}
                </p>
                <p className="house-whisper machine">{t.tableWait.answerer}</p>
              </Card>
            )}
          </>
        )}

        {/* ---- forging: the answer is in — the house is writing its bluffs ---- */}
        {room.gamePhase === "forging" && (
          <Card className="center">
            <div className="forging-dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <p className="composing-line">
              {room.role === "answerer"
                ? t.lockedInComposing
                : t.composingCard(room.answerer?.name ?? "")}
            </p>
            <p className="house-whisper machine">{t.tableWait.forging}</p>
            <p className="machine-knows">
              {t.houseKnows(t.factOn(room.players.find((p) => p.id === room.answerer?.id)?.facts ?? 0, room.answerer?.name ?? ""))}
            </p>
          </Card>
        )}

        {/* ---- guessing ---- */}
        {room.gamePhase === "guessing" && (
          <>
            <Card className="question machine">
              <span className="card-kicker">{t.weAsk}</span>
              <p className="question-text">{room.question}</p>
              {/* F11: the differentiator made visible — the house's file grows */}
              {room.players.some((p) => p.facts > 0) && (
                <p className="machine-knows">
                  {t.houseKnows(
                    room.players
                      .filter((p) => p.facts > 0)
                      .map((p) => t.factOn(p.facts, p.name))
                      .join(" · "),
                  )}
                </p>
              )}
            </Card>

            {room.role === "asker" && room.candidates ? (
              <Card className="action">
                <span className="card-kicker">{t.pickRealOne(room.answerer?.name ?? "")}</span>
                <div className="slots">
                  {room.candidates.texts.map((text, i) => (
                    <button
                      key={i}
                      className={`slot-card ${pendingGuess === i ? "armed" : ""}`}
                      style={{ animationDelay: `${i * 0.12}s` }}
                      onClick={() =>
                        // F19: first tap arms, second tap confirms — a stray
                        // click can't end the round for everyone
                        pendingGuess === i
                          ? (play("call"), room.submitGuess(i))
                          : (play("arm"), setPendingGuess(i))
                      }
                    >
                      <span className="slot-letter">{SLOT_LETTERS[i]}</span>
                      <span className="slot-text">{text}</span>
                      {pendingGuess === i && (
                        <span className="slot-confirm">{t.tapAgain}</span>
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
                    ? t.answersLocked
                    : room.role === "answerer"
                      ? t.waitingCall(room.asker?.name ?? "")
                      : t.deciding(room.asker?.name ?? "")}
                </p>
                <p className="house-whisper machine">
                  {room.role === "asker"
                    ? t.tableWait.asker
                    : room.role === "answerer"
                      ? t.tableWait.locked
                      : t.tableWait.deciding}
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
                {room.reveal.correct ? t.stampCalled : t.stampPlayed}
              </span>
              <Card className={`verdict ${room.reveal.correct ? "win" : "lose"}`}>
                <span className="card-kicker">{t.verdict(room.round)}</span>
                {/* F15: name the winner, not the loser */}
                <h2>
                  <b>{room.asker?.name}</b> {room.reveal.correct ? t.calledBluff : t.gotPlayed}
                </h2>
                <p className="muted ink-muted">
                  {room.reveal.correct ? t.pickedReal : t.pickedFake}{" "}
                  <b>{room.reveal.correct ? room.asker?.name : room.answerer?.name}</b>{" "}
                  {t.takesPoint}
                </p>
                {/* standings after this round — the scoreboard lives here now */}
                <p className="standings">
                  {room.players
                    .slice()
                    .sort((a, b) => b.score - a.score)
                    .map((p) => `${p.id === room.you?.id ? t.youName : p.name} ${p.score}`)
                    .join(" · ")}
                </p>
              </Card>
            </div>

            <div className="reveal-grid">
              {(() => {
                const rev = room.reveal;
                // chosenSlot indexes the shuffled table; aiTexts omits the real
                // card, so shift by one when the pick sits after it
                const pickedAiIndex =
                  rev.chosenSlot !== rev.realSlot && rev.chosenSlot > rev.realSlot
                    ? rev.chosenSlot - 1
                    : rev.chosenSlot;
                const cards = [
                  { text: rev.realText, real: true, picked: rev.chosenSlot === rev.realSlot },
                  ...rev.aiTexts.map((text, i) => ({
                    text,
                    real: false,
                    picked: rev.chosenSlot !== rev.realSlot && i === pickedAiIndex,
                  })),
                ];
                return cards.map((c, i) => (
                  <div
                    key={i}
                    className="flip is-flipped"
                    style={{ "--flip-delay": `${0.25 + i * 0.2}s` } as React.CSSProperties}
                  >
                    <div className="flip-face flip-front" aria-hidden="true">
                      <span className="card-back-mark">?</span>
                    </div>
                    <div className="flip-face flip-back">
                      <Card className={`reveal ${c.real ? "real" : "ai machine"} ${c.picked ? "picked" : ""}`}>
                        <span className="card-kicker">{c.real ? t.realAnswer : t.theFake}</span>
                        {c.picked && <span className="pick-stamp">{t.callerPicked}</span>}
                        <p>{c.text}</p>
                      </Card>
                    </div>
                  </div>
                ));
              })()}
            </div>

            {/* F4: the roast lands last — the house gets the last word */}
            {room.reveal.roast && <p className="roast machine">{room.reveal.roast}</p>}

            <div className="reveal-foot">
              <span className="tally house-side">{t.house} {tally.house}</span>
              <span className="tally-vs">·</span>
              <span className="tally table-side">{t.table} {tally.table}</span>
            </div>

            <button
              className="btn primary center-btn"
              onClick={() => {
                play("deal");
                room.nextRound();
              }}
            >
              {t.nextRound}
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
