/**
 * Zero-dependency Web Audio API Studio Micro-Audio Synthesizer.
 * Produces warm, soft, tactile acoustic chimes — never harsh square/sawtooth beeps.
 * Gracefully no-ops when disabled, when AudioContext is unavailable, or when autoplay is blocked.
 */

export type StudioChimeKind = 'live_update' | 'card_flip' | 'alarm_ring' | 'undo';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedAudioCtx && sharedAudioCtx.state !== 'closed') {
    return sharedAudioCtx;
  }
  const ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!ctor) return null;
  try {
    sharedAudioCtx = new ctor();
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

interface ToneStep {
  freq: number;
  endFreq?: number;
  delay: number;
  duration: number;
  gain: number;
  type: OscillatorType;
}

const CHIME_PROFILES: Record<StudioChimeKind, { cutoff: number; steps: ToneStep[] }> = {
  live_update: {
    cutoff: 2200,
    steps: [
      { freq: 587.33, delay: 0, duration: 0.16, gain: 0.05, type: 'sine' },
      { freq: 880.0, delay: 0.085, duration: 0.24, gain: 0.045, type: 'sine' },
    ],
  },
  card_flip: {
    cutoff: 1600,
    steps: [
      { freq: 290, endFreq: 430, delay: 0, duration: 0.08, gain: 0.04, type: 'sine' },
      { freq: 660, delay: 0.015, duration: 0.065, gain: 0.018, type: 'triangle' },
    ],
  },
  undo: {
    cutoff: 2000,
    steps: [
      { freq: 783.99, delay: 0, duration: 0.14, gain: 0.048, type: 'sine' },
      { freq: 587.33, delay: 0.085, duration: 0.22, gain: 0.042, type: 'sine' },
    ],
  },
  alarm_ring: {
    cutoff: 2400,
    steps: [
      { freq: 261.63, delay: 0, duration: 0.72, gain: 0.035, type: 'sine' },
      { freq: 523.25, delay: 0, duration: 0.45, gain: 0.065, type: 'sine' },
      { freq: 659.25, delay: 0.12, duration: 0.48, gain: 0.06, type: 'sine' },
      { freq: 783.99, delay: 0.24, duration: 0.62, gain: 0.055, type: 'sine' },
    ],
  },
};

function scheduleTone(ctx: AudioContext, dest: AudioNode, baseTime: number, step: ToneStep): void {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  const start = baseTime + step.delay;
  const attackEnd = start + Math.min(0.02, step.duration * 0.25);
  const stop = start + step.duration;

  osc.type = step.type;
  osc.frequency.setValueAtTime(step.freq, start);
  if (step.endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(step.endFreq, stop);
  }

  env.gain.setValueAtTime(0.0001, start);
  env.gain.linearRampToValueAtTime(step.gain, attackEnd);
  env.gain.exponentialRampToValueAtTime(0.0001, stop);

  osc.connect(env);
  env.connect(dest);

  osc.onended = () => {
    try {
      osc.disconnect();
      env.disconnect();
    } catch {
      // ignore disconnect errors
    }
  };

  osc.start(start);
  osc.stop(stop + 0.02);
}

/**
 * Plays a subtle, warm studio chime if `enabled` is true and Web Audio is permitted.
 */
export function playStudioChime(kind: StudioChimeKind, enabled: boolean): void {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const profile = CHIME_PROFILES[kind];

  const trigger = () => {
    try {
      if (ctx.state !== 'running') return;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(profile.cutoff, ctx.currentTime);
      filter.connect(ctx.destination);

      const baseTime = ctx.currentTime + 0.01;
      for (const step of profile.steps) {
        scheduleTone(ctx, filter, baseTime, step);
      }

      const maxEnd = Math.max(...profile.steps.map((s) => s.delay + s.duration));
      window.setTimeout(() => {
        try {
          filter.disconnect();
        } catch {
          // ignore
        }
      }, Math.ceil((maxEnd + 0.1) * 1000));
    } catch {
      // ignore audio scheduling failure
    }
  };

  if (ctx.state === 'suspended') {
    ctx
      .resume()
      .then(trigger)
      .catch(() => undefined);
    return;
  }

  trigger();
}
