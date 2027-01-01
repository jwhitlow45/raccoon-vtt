import { armAudioUnlock } from "../../lib/activation.ts";
import { setting } from "../device/settings.ts";

/**
 * What a ping sounds and feels like (features section 12): a short rising
 * tone through Web Audio, and a buzz on phones that have the Vibration API
 * (Android: iOS Safari has none). Both are feature-detected, and the sound
 * is a per-device preference.
 */

const SOUND_KEY = "rvtt.pingSound";

/*
 * The ping tool's "Ping sound" and This device's switch are the same
 * setting (docs/design/design-v1-visual.md 3.7), so both subscribe to it: a
 * change in one shows in the other while both are on screen, and a tap
 * never flips a stale copy.
 */
const pingSound = setting(SOUND_KEY, (raw) => raw !== "off", (on) => (on ? "on" : "off"));

/*
 * Another tab that changes the setting writes storage, and the browser
 * tells this tab with a `storage` event, so the value and both controls
 * follow it. A null key means that tab cleared storage, which puts the
 * default back.
 */
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === SOUND_KEY || e.key === null) pingSound.adopt(e.newValue);
  });
}

export const soundEnabled = pingSound.get;
export const subscribeSound = pingSound.subscribe;
export const usePingSound = pingSound.use;
export const setSoundEnabled = pingSound.set;

let audio: AudioContext | null = null;

function audioContext(): AudioContext | null {
  if (audio) return audio;
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  if (!Ctor) return null;
  try {
    audio = new Ctor();
  } catch {
    return null;
  }
  return audio;
}

/**
 * Browsers start audio only from a gesture they count as a user activation
 * (lib/activation.ts), so the first such tap anywhere on the page creates
 * and resumes the context. Pings from other people that arrive later can
 * then be heard. Returns the cleanup for an effect.
 */
export function unlockAudioOnGesture(): () => void {
  return armAudioUnlock({ context: audioContext });
}

export function playPing(): void {
  if (!soundEnabled() || document.visibilityState !== "visible") return;
  const ctx = audioContext();
  if (!ctx || ctx.state !== "running") return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(880, t);
  osc.frequency.exponentialRampToValueAtTime(1320, t + 0.09);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.2, t + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.3);
}

export function vibrate(ms: number): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  try {
    navigator.vibrate(ms);
  } catch {
    // Some browsers refuse without a recent user gesture. The ring still shows.
  }
}
