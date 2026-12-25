/**
 * Web Audio API 轻量合成音效（v2：含连击升调、擦弹、护盾、拾取、教学与 Boss 音效），支持静音。
 * AudioContext 需在用户手势（点击开始按钮）后 unlock。
 */

type WindowWithWebkit = Window & { webkitAudioContext?: typeof AudioContext };

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  muted = false;

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as WindowWithWebkit).webkitAudioContext;
      if (!Ctor) return;
      try {
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.9;
        this.master.connect(this.ctx.destination);
      } catch {
        this.ctx = null;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 0.9;
  }

  getMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  private tone(
    freq: number,
    dur: number,
    type: OscillatorType,
    vol: number,
    opts: { endFreq?: number; delay?: number } = {},
  ): void {
    if (!this.ctx || !this.master || this.muted) return;
    const t0 = this.ctx.currentTime + (opts.delay ?? 0);
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), t0);
    if (opts.endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.endFreq), t0 + dur);
    }
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  private noise(dur: number, vol: number, cutoff: number): void {
    if (!this.ctx || !this.master || this.muted) return;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    const gain = this.ctx.createGain();
    gain.gain.value = vol;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start();
  }

  shoot(overdrive = false): void {
    if (overdrive) {
      this.tone(760, 0.075, 'triangle', 0.06, { endFreq: 1240 });
    } else {
      this.tone(640, 0.075, 'square', 0.045, { endFreq: 980 });
    }
  }

  hit(): void {
    this.tone(240, 0.08, 'sawtooth', 0.045, { endFreq: 160 });
  }

  kill(combo = 0): void {
    const pitchScale = Math.pow(1.028, Math.min(combo, 25));
    this.tone(820 * pitchScale, 0.13, 'sine', 0.085, { endFreq: 1240 * pitchScale });
    this.tone(1240 * pitchScale, 0.11, 'triangle', 0.045, { delay: 0.035 });
  }

  graze(combo = 0): void {
    const pitchScale = Math.pow(1.032, Math.min(combo, 30));
    this.tone(540 * pitchScale, 0.07, 'sine', 0.06, { endFreq: 920 * pitchScale });
  }

  pickup(kind: 'energy' | 'frenzy' | 'shield'): void {
    if (kind === 'shield') {
      this.tone(523, 0.14, 'sine', 0.08);
      this.tone(784, 0.18, 'triangle', 0.07, { delay: 0.07 });
    } else if (kind === 'frenzy') {
      this.tone(440, 0.12, 'sawtooth', 0.07, { endFreq: 880 });
      this.tone(660, 0.18, 'triangle', 0.07, { delay: 0.06, endFreq: 1320 });
    } else {
      this.tone(700, 0.1, 'sine', 0.065, { endFreq: 1050 });
    }
  }

  shieldBreak(): void {
    this.tone(880, 0.16, 'triangle', 0.1, { endFreq: 260 });
    this.noise(0.14, 0.1, 2400);
  }

  tutorialStep(): void {
    this.tone(523.25, 0.14, 'sine', 0.08);
    this.tone(659.25, 0.14, 'sine', 0.08, { delay: 0.08 });
    this.tone(783.99, 0.22, 'triangle', 0.09, { delay: 0.16 });
  }

  upgrade(): void {
    this.tone(392, 0.18, 'triangle', 0.08);
    this.tone(523.25, 0.2, 'triangle', 0.08, { delay: 0.06 });
    this.tone(659.25, 0.24, 'sine', 0.09, { delay: 0.12 });
    this.tone(1046.5, 0.3, 'sine', 0.07, { delay: 0.18 });
  }

  bossPhase(): void {
    this.tone(130, 0.45, 'sawtooth', 0.13, { endFreq: 85 });
    this.tone(195, 0.4, 'triangle', 0.1, { delay: 0.12, endFreq: 110 });
    this.noise(0.35, 0.12, 1200);
  }

  dashWarn(): void {
    this.tone(920, 0.09, 'sawtooth', 0.05, { endFreq: 1180 });
  }

  ult(): void {
    this.tone(180, 0.5, 'sawtooth', 0.15, { endFreq: 60 });
    this.tone(90, 0.6, 'sine', 0.14, { endFreq: 40 });
    this.noise(0.5, 0.16, 1800);
  }

  hurt(): void {
    this.tone(110, 0.25, 'square', 0.12, { endFreq: 55 });
    this.noise(0.2, 0.12, 900);
  }

  wave(): void {
    this.tone(440, 0.18, 'triangle', 0.07);
    this.tone(660, 0.22, 'triangle', 0.06, { delay: 0.12 });
  }

  gameover(): void {
    this.tone(330, 0.3, 'triangle', 0.1, { endFreq: 220 });
    this.tone(220, 0.5, 'triangle', 0.1, { endFreq: 110, delay: 0.25 });
  }

  dispose(): void {
    if (this.ctx) void this.ctx.close().catch(() => undefined);
    this.ctx = null;
    this.master = null;
  }
}
