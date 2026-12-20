import type { AlertKind } from "@small-dot/protocol";

export interface ChimePlayer {
  play(kind: AlertKind): void;
}

interface ToneStep {
  frequencyHz: number;
  offsetSec: number;
  durationSec: number;
  peakGain: number;
  waveform: OscillatorType;
}

export const CHIME_PROFILES: Record<
  "input_needed" | "informational",
  readonly ToneStep[]
> = {
  // Gentle ascending two-tone chime so blocking agent prompts stand out softly.
  input_needed: [
    {
      frequencyHz: 659.25, // E5
      offsetSec: 0,
      durationSec: 0.14,
      peakGain: 0.07,
      waveform: "sine",
    },
    {
      frequencyHz: 880, // A5
      offsetSec: 0.11,
      durationSec: 0.19,
      peakGain: 0.08,
      waveform: "sine",
    },
  ],
  // Single soft warm tone for informational Alerts (task_done, bot_message).
  informational: [
    {
      frequencyHz: 523.25, // C5
      offsetSec: 0,
      durationSec: 0.18,
      peakGain: 0.06,
      waveform: "sine",
    },
  ],
};

function defaultAudioContextFactory(): AudioContext | null {
  if (typeof window === "undefined") {
    return null;
  }
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) {
    return null;
  }
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

export function createWebAudioChimePlayer(
  createContext: () => AudioContext | null = defaultAudioContextFactory
): ChimePlayer {
  let cachedContext: AudioContext | null | undefined;

  const ensureContext = (): AudioContext | null => {
    if (cachedContext === undefined) {
      cachedContext = createContext();
    }
    return cachedContext;
  };

  return {
    play(kind: AlertKind) {
      const ctx = ensureContext();
      if (!ctx) {
        return;
      }

      if (ctx.state === "suspended" && typeof ctx.resume === "function") {
        void ctx.resume().catch(() => {});
      }

      const steps =
        kind === "input_needed"
          ? CHIME_PROFILES.input_needed
          : CHIME_PROFILES.informational;
      const baseTime = ctx.currentTime;

      for (const step of steps) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const start = baseTime + step.offsetSec;
        const attackEnd = start + 0.015;
        const stop = start + step.durationSec;

        osc.type = step.waveform;
        osc.frequency.setValueAtTime(step.frequencyHz, start);

        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(step.peakGain, attackEnd);
        gain.gain.exponentialRampToValueAtTime(0.0001, stop);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(start);
        osc.stop(stop);
      }
    },
  };
}
