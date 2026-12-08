// Tiny synthesised sound effects (WebAudio). No audio files.

import { onSettings, settings, updateSettings } from './settings';

type Voice = (ctx: AudioContext, out: AudioNode, t: number) => number; // returns duration

function tone(ctx: AudioContext, out: AudioNode, t: number, freq: number, dur: number, type: OscillatorType, vol: number, slide = 0): void {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.02);
}

let noiseBuf: AudioBuffer | null = null;
function noise(ctx: AudioContext, out: AudioNode, t: number, dur: number, vol: number, filter: BiquadFilterType, freq: number): void {
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = filter;
  f.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(out);
  src.start(t, Math.random() * 0.5, dur + 0.02);
}

const VOICES: Record<string, Voice> = {
  select: (c, o, t) => { tone(c, o, t, 660, 0.06, 'sine', 0.25); return 0.06; },
  click: (c, o, t) => { tone(c, o, t, 520, 0.05, 'triangle', 0.25); return 0.05; },
  order: (c, o, t) => { tone(c, o, t, 440, 0.05, 'triangle', 0.22); tone(c, o, t + 0.05, 587, 0.07, 'triangle', 0.22); return 0.12; },
  deny: (c, o, t) => { tone(c, o, t, 150, 0.16, 'sawtooth', 0.18, -40); return 0.16; },
  place: (c, o, t) => { noise(c, o, t, 0.12, 0.5, 'lowpass', 500); tone(c, o, t, 120, 0.1, 'sine', 0.4, -40); return 0.12; },
  done: (c, o, t) => { tone(c, o, t, 660, 0.12, 'sine', 0.22); tone(c, o, t + 0.09, 880, 0.18, 'sine', 0.22); return 0.27; },
  pop: (c, o, t) => { tone(c, o, t, 380, 0.07, 'sine', 0.25, 200); return 0.07; },
  coin: (c, o, t) => { tone(c, o, t, 1319, 0.05, 'sine', 0.16); tone(c, o, t + 0.05, 1760, 0.13, 'sine', 0.16); return 0.18; },
  signal: (c, o, t) => { tone(c, o, t, 880, 0.09, 'sine', 0.22); tone(c, o, t + 0.11, 1175, 0.09, 'sine', 0.22); tone(c, o, t + 0.22, 880, 0.14, 'sine', 0.2); return 0.36; },
  bow: (c, o, t) => { noise(c, o, t, 0.09, 0.3, 'bandpass', 2400); tone(c, o, t, 300, 0.06, 'triangle', 0.12, -150); return 0.09; },
  clang: (c, o, t) => { tone(c, o, t, 1500 + Math.random() * 600, 0.09, 'square', 0.07); noise(c, o, t, 0.05, 0.2, 'highpass', 3000); return 0.09; },
  chop: (c, o, t) => { noise(c, o, t, 0.07, 0.35, 'lowpass', 900); return 0.07; },
  thud: (c, o, t) => { tone(c, o, t, 90, 0.25, 'sine', 0.5, -40); noise(c, o, t, 0.15, 0.3, 'lowpass', 300); return 0.25; },
  crash: (c, o, t) => { noise(c, o, t, 0.5, 0.55, 'lowpass', 700); tone(c, o, t, 70, 0.35, 'sine', 0.4, -30); return 0.5; },
  death: (c, o, t) => { tone(c, o, t, 260, 0.2, 'sawtooth', 0.09, -140); return 0.2; },
  alarm: (c, o, t) => { tone(c, o, t, 740, 0.14, 'square', 0.12); tone(c, o, t + 0.18, 740, 0.14, 'square', 0.12); tone(c, o, t + 0.36, 587, 0.22, 'square', 0.12); return 0.6; },
  fanfare: (c, o, t) => { [523, 659, 784, 1047].forEach((f, i) => tone(c, o, t + i * 0.11, f, 0.3, 'triangle', 0.2)); return 0.7; },
  // A short horn call, low then a fourth up: a Concord countdown or the last minutes of a timed match.
  horn: (c, o, t) => {
    tone(c, o, t, 196, 0.5, 'sawtooth', 0.11, 5);
    tone(c, o, t, 98, 0.5, 'triangle', 0.24);
    tone(c, o, t + 0.36, 262, 0.75, 'sawtooth', 0.11, 6);
    tone(c, o, t + 0.36, 131, 0.75, 'triangle', 0.24);
    return 1.15;
  },
  // A hero's bolt of light: a shimmer that rises as it leaves the staff, and a soft burst where it lands.
  bolt: (c, o, t) => { tone(c, o, t, 520, 0.22, 'sine', 0.16, 420); tone(c, o, t + 0.02, 780, 0.18, 'triangle', 0.06, 520); return 0.24; },
  burst: (c, o, t) => { noise(c, o, t, 0.2, 0.28, 'bandpass', 1500); tone(c, o, t, 660, 0.26, 'sine', 0.2, -380); return 0.26; },
  // A hero gains a level: three notes upward. A hero falls: two long notes downward.
  level: (c, o, t) => { [659, 880, 1319].forEach((f, i) => tone(c, o, t + i * 0.09, f, 0.34, 'sine', 0.18)); return 0.55; },
  fallen: (c, o, t) => {
    tone(c, o, t, 196, 0.55, 'triangle', 0.26, -50);
    tone(c, o, t + 0.34, 147, 0.9, 'triangle', 0.26, -36);
    tone(c, o, t + 0.34, 73, 0.9, 'sine', 0.2);
    return 1.25;
  },
  // The great beast: a growl that drops, over a rumble.
  roar: (c, o, t) => {
    tone(c, o, t, 92, 1.1, 'sawtooth', 0.2, -42);
    tone(c, o, t + 0.04, 138, 0.9, 'sawtooth', 0.09, -70);
    tone(c, o, t, 46, 1.2, 'triangle', 0.3, -12);
    noise(c, o, t, 1.0, 0.4, 'lowpass', 420);
    return 1.25;
  },
};

export class Audio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private last: Record<string, number> = {};
  volume: number;

  constructor() {
    this.volume = settings.volume;
    onSettings((s) => {
      this.volume = s.volume;
      if (this.master) this.master.gain.value = s.volume;
    });
    // Browsers only allow sound after a user gesture.
    const unlock = () => {
      this.ensure();
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
  }

  private ensure(): AudioContext | null {
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(this.ctx.destination);
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
    return this.ctx;
  }

  setVolume(v: number): void {
    updateSettings({ volume: Math.min(1, Math.max(0, v)) });
  }

  play(name: string, vol = 1): void {
    if (vol <= 0.02 || this.volume <= 0) return;
    const ctx = this.ctx;
    if (!ctx || !this.master || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    // Do not machine-gun the same sound.
    if (now - (this.last[name] ?? -1) < 0.05) return;
    this.last[name] = now;
    const voice = VOICES[name];
    if (!voice) return;
    const g = ctx.createGain();
    g.gain.value = Math.min(1, vol);
    g.connect(this.master);
    const dur = voice(ctx, g, now);
    setTimeout(() => g.disconnect(), (dur + 0.3) * 1000);
  }
}

let shared: Audio | null = null;

/** The one audio engine of the page (browsers cap the number of AudioContexts). */
export function getAudio(): Audio {
  if (!shared) shared = new Audio();
  return shared;
}
