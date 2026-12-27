/**
 * The table's sounds — all synthesized with Web Audio, zero asset files.
 *
 * The register is "noir card room": soft, felted, close-mic'd. No arcade
 * bleeps. Every sound is a short synthesized gesture:
 *
 *   deal  — a round starts (soft swish, cards leaving the deck)
 *   lock  — the hand submits their answer (thock — a card hitting felt)
 *   arm   — first tap on a slot (dry tick, deciding)
 *   call  — the guess is locked (card snap — the whole table hears it)
 *   win   — the table calls the bluff (two notes rising, warm)
 *   lose  — the house takes it (two notes falling, minor)
 *
 * The AudioContext is created lazily and resumed on demand: by the time any
 * sound fires, the player has clicked something (join / create), which
 * unlocks audio in every browser. If the context is still suspended (no
 * gesture yet — e.g. a rejoin), play() skips silently. A looping background
 * track lives outside the context as an HTMLAudioElement and shares the same
 * muted flag; it starts on the first pointer/key gesture and never autoplays.
 * Muted state lives in localStorage; the HUD speaker toggles both.
 */

type Cue =
  | "deal"
  | "lock"
  | "arm"
  | "call"
  | "win"
  | "lose";

const MUTE_KEY = "ami:muted";
const MUSIC_URL = "/music/background.mp3";
const MUSIC_VOLUME = 0.22;
let ctx: AudioContext | null = null;
let music: HTMLAudioElement | null = null;
let musicStarted = false;
let muted = (() => {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
})();

/** listeners registered via onMuteChange (the HUD button re-renders) */
const muteListeners = new Set<(m: boolean) => void>();

export function isMuted(): boolean {
  return muted;
}

export function setMuted(next: boolean): void {
  muted = next;
  try {
    localStorage.setItem(MUTE_KEY, next ? "1" : "0");
  } catch {
    /* private mode */
  }
  for (const fn of muteListeners) fn(next);
  syncMusic();
}

export function onMuteChange(fn: (m: boolean) => void): () => void {
  muteListeners.add(fn);
  return () => muteListeners.delete(fn);
}

function ensureMusic(): HTMLAudioElement | null {
  if (typeof Audio === "undefined") return null;
  if (!music) {
    music = new Audio(MUSIC_URL);
    music.loop = true;
    music.preload = "auto";
    music.volume = MUSIC_VOLUME;
  }
  return music;
}

function syncMusic(): void {
  if (!musicStarted) return;
  if (muted) {
    music?.pause();
    return;
  }
  const el = ensureMusic();
  if (!el) return;
  if (el.paused) void el.play().catch(() => {});
}

/** Start the looping house track on the first user gesture. */
export function startMusic(): void {
  musicStarted = true;
  syncMusic();
}

function ensureCtx(): AudioContext | null {
  if (muted) return null;
  try {
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** one enveloped oscillator note */
function note(
  c: AudioContext,
  freq: number,
  at: number,
  dur: number,
  vol: number,
  type: OscillatorType = "sine",
): void {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(vol, at + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + dur + 0.02);
}

/** a filtered noise burst — the "physical" layer (swish, snap, thock body) */
function noise(
  c: AudioContext,
  at: number,
  dur: number,
  vol: number,
  cutoff: number,
  q = 1,
): void {
  const len = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  }
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.setValueAtTime(cutoff, at);
  f.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(vol, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(f).connect(g).connect(c.destination);
  src.start(at);
  src.stop(at + dur + 0.02);
}

export function play(cue: Cue): void {
  const c = ensureCtx();
  if (!c || c.state !== "running") return; // silent skip — never nag
  const t = c.currentTime;

  switch (cue) {
    case "deal":
      // cards leaving the deck: a soft airy swish with a low body
      noise(c, t, 0.22, 0.10, 2400, 0.8);
      note(c, 130, t + 0.02, 0.12, 0.06, "triangle");
      break;
    case "lock":
      // a card hitting the felt: low thock, short body
      note(c, 110, t, 0.09, 0.16, "sine");
      noise(c, t, 0.05, 0.07, 900, 1.2);
      break;
    case "arm":
      // dry tick — deciding
      note(c, 660, t, 0.04, 0.05, "square");
      break;
    case "call":
      // the snap: bright click + pitch drop, the room hears it
      noise(c, t, 0.06, 0.12, 3200, 1.5);
      note(c, 520, t + 0.01, 0.07, 0.09, "triangle");
      note(c, 260, t + 0.05, 0.1, 0.08, "triangle");
      break;
    case "win":
      // the table called it — warm two-note rise (E4 → B4)
      note(c, 329.6, t, 0.16, 0.09, "triangle");
      note(c, 493.9, t + 0.12, 0.3, 0.11, "triangle");
      noise(c, t + 0.12, 0.18, 0.03, 4000, 0.7);
      break;
    case "lose":
      // the house takes it — minor two-note fall (A3 → E3)
      note(c, 220, t, 0.18, 0.09, "sine");
      note(c, 164.8, t + 0.14, 0.34, 0.1, "sine");
      break;
  }
}
