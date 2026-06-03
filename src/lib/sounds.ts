// Tiny synthesized sound effects for game events (Web Audio — no asset files).
// Each event has a short, distinct motif. Browsers block audio until the user
// interacts, so we resume the AudioContext on the first gesture; until then
// play() is a silent no-op. A mute toggle is persisted in localStorage.

let ctx: AudioContext | null = null;
let unlocked = false;

const MUTE_KEY = "hexposed.muted";
let muted = (() => {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
})();

export function isMuted(): boolean {
  return muted;
}
export function setMuted(m: boolean): void {
  muted = m;
  try {
    localStorage.setItem(MUTE_KEY, m ? "1" : "0");
  } catch {
    /* ignore */
  }
}

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
    } catch {
      return null;
    }
  }
  return ctx;
}

/** Resume the AudioContext on the first user gesture (autoplay policy). Call once. */
export function initSoundUnlock(): void {
  if (unlocked || typeof window === "undefined") return;
  const unlock = () => {
    const c = getCtx();
    if (c && c.state === "suspended") void c.resume();
    unlocked = true;
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
}

interface Note {
  freq: number;
  /** Start offset (s) from now. */
  start: number;
  /** Duration (s). */
  dur: number;
  type?: OscillatorType;
  gain?: number;
}

function play(notes: Note[]): void {
  if (muted) return;
  const c = getCtx();
  if (!c || c.state !== "running") return; // not unlocked yet → silent
  const now = c.currentTime;
  for (const n of notes) {
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = n.type ?? "sine";
    osc.frequency.value = n.freq;
    const t0 = now + n.start;
    const peak = n.gain ?? 0.18;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + n.dur);
    osc.connect(g).connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + n.dur + 0.03);
  }
}

// Distinct motifs, kept short and low-volume so they read as feedback, not noise.
export const sounds = {
  /** New player registers — friendly rising two-note ding. */
  register: () =>
    play([
      { freq: 523.25, start: 0, dur: 0.12 },
      { freq: 783.99, start: 0.1, dur: 0.2 },
    ]),
  /** A disclosure — a single soft blip. */
  disclose: () => play([{ freq: 880, start: 0, dur: 0.09, type: "triangle" }]),
  /** Leaderboard overtake — quick upward swoosh. */
  overtake: () =>
    play([
      { freq: 440, start: 0, dur: 0.1, type: "sawtooth", gain: 0.13 },
      { freq: 660, start: 0.07, dur: 0.13, type: "sawtooth", gain: 0.13 },
    ]),
  /** A snipe / elimination — descending "zap". */
  snipe: () =>
    play([
      { freq: 320, start: 0, dur: 0.16, type: "square", gain: 0.16 },
      { freq: 110, start: 0.07, dur: 0.22, type: "square", gain: 0.16 },
    ]),
  /** Game starts — ascending C–E–G fanfare. */
  gameStart: () =>
    play([
      { freq: 523.25, start: 0, dur: 0.16 },
      { freq: 659.25, start: 0.13, dur: 0.16 },
      { freq: 783.99, start: 0.26, dur: 0.28 },
    ]),
  /** Game ends — descending G–E–C resolve. */
  gameEnd: () =>
    play([
      { freq: 783.99, start: 0, dur: 0.22 },
      { freq: 659.25, start: 0.2, dur: 0.22 },
      { freq: 523.25, start: 0.4, dur: 0.45 },
    ]),
};
