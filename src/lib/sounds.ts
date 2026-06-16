// Voice-clip sound effects for game events. The MP3 assets live in
// `public/sounds/` and are served at `${BASE_URL}sounds/<file>.mp3`. Browsers
// block audio until the user interacts with the page, so we flip `unlocked` on
// the first gesture and play() is a silent no-op until then. A mute toggle is
// persisted in localStorage (read by SiteHeader).

const ASSET_BASE = (import.meta.env.BASE_URL as string | undefined) ?? "/";
const clipUrl = (file: string) => `${ASSET_BASE}sounds/${file}`;

// One clip per game event.
const CLIPS = {
  /** A player joins the round. */
  playerJoin: "play-with-us.mp3",
  /** A player discloses a digit. */
  disclose: "watch-this.mp3",
  /** The game transitions REGISTRATION → PLAY. */
  gameStart: "scramble-scramble.mp3",
  /** A player falls below the disclosure threshold. */
  belowThreshold: "are-you-still-playing.mp3",
  /** A snipe lands (any elimination). */
  amazingShot: "amazing-shot.mp3",
  /** The sniped player's reaction — plays right after `amazingShot`. */
  imDead: "ack-i-m-dead.mp3",
} as const;
type ClipName = keyof typeof CLIPS;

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

// Warm the browser cache so the first real play has no fetch latency. Created
// lazily on unlock; actual playback uses fresh Audio elements so overlapping
// events (and the amazing-shot → imDead sequence) don't fight over one element.
function preload(): void {
  if (typeof Audio === "undefined") return;
  for (const file of Object.values(CLIPS)) {
    const a = new Audio(clipUrl(file));
    a.preload = "auto";
  }
}

/** Mark audio unlocked on the first user gesture (autoplay policy). Call once. */
export function initSoundUnlock(): void {
  if (unlocked || typeof window === "undefined") return;
  const unlock = () => {
    unlocked = true;
    preload();
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
}

const VOLUME = 0.85;

/** Play a clip once. Resolves when started (or silently when muted/locked). */
function playClip(name: ClipName): Promise<HTMLAudioElement | null> {
  if (muted || !unlocked || typeof Audio === "undefined") return Promise.resolve(null);
  const a = new Audio(clipUrl(CLIPS[name]));
  a.volume = VOLUME;
  return a.play().then(
    () => a,
    () => null, // autoplay blocked / interrupted — ignore
  );
}

export const sounds = {
  /** A player joined — "Play with us". */
  playerJoin: () => void playClip("playerJoin"),
  /** A disclosure — "Watch this". */
  disclose: () => void playClip("disclose"),
  /** Game starts — "Scramble scramble". */
  gameStart: () => void playClip("gameStart"),
  /** A player dropped below threshold — "Are you still playing". */
  belowThreshold: () => void playClip("belowThreshold"),
  /**
   * A snipe / elimination — "Amazing shot", then the victim's "Ack I'm dead"
   * right after it finishes.
   */
  snipeKill: () => {
    void playClip("amazingShot").then((shot) => {
      if (!shot) return; // muted, locked, or blocked — skip the follow-up too
      shot.addEventListener("ended", () => void playClip("imDead"), { once: true });
    });
  },
};
