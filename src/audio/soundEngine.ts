/**
 * Web Audio API 轻量合成音效（v2：含连击升调、擦弹、护盾、拾取、教学与 Boss 音效），支持静音持久化。
 * - AudioContext 需在用户手势后 unlock，兼容 iOS Safari 'interrupted' 状态
 * - 预分配 1 秒白噪声 AudioBuffer 复用，避免高频触发时重复分配内存
 * - 输出经 DynamicsCompressorNode 限幅 + 高频 SFX 45ms 节流，避免多目标命中爆音削波
 */

type WindowWithWebkit = Window & { webkitAudioContext?: typeof AudioContext };

const MUTED_STORAGE_KEY = 'mage_muted';
const THROTTLE_MS = 45;

function readPersistedMuted(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(MUTED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writePersistedMuted(muted: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(MUTED_STORAGE_KEY, muted ? '1' : '0');
    }
  } catch {
    // 隐私模式或存储受限时忽略
  }
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private lastPlayedMs: Record<string, number> = {};
  muted = readPersistedMuted();

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as WindowWithWebkit).webkitAudioContext;
      if (!Ctor) return;
      try {
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.9;

        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -14;
        this.compressor.knee.value = 18;
        this.compressor.ratio.value = 6;
        this.compressor.attack.value = 0.003;
        this.compressor.release.value = 0.12;

        this.master.connect(this.compressor);
        this.compressor.connect(this.ctx.destination);

        // 预分配 1 秒白噪声缓冲区供所有噪音类音效复用
        const len = Math.max(1, Math.floor(this.ctx.sampleRate));
        const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < len; i += 1) {
          data[i] = Math.random() * 2 - 1;
        }
        this.noiseBuffer = buffer;
      } catch {
        this.ctx = null;
        this.master = null;
        this.compressor = null;
        this.noiseBuffer = null;
      }
    }
    if (this.ctx) {
      const state = this.ctx.state as string;
      if (state === 'suspended' || state === 'interrupted') {
        void this.ctx.resume().catch(() => undefined);
      }
    }
  }

  private ensurePlayable(): boolean {
    if (!this.ctx || !this.master || this.muted) return false;
    const state = this.ctx.state as string;
    if (state === 'closed') return false;
    if (state === 'suspended' || state === 'interrupted') {
      void this.ctx.resume().catch(() => undefined);
      return false;
    }
    return true;
  }

  private allowThrottled(key: string, minGapMs = THROTTLE_MS): boolean {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const last = this.lastPlayedMs[key] ?? -Infinity;
    if (now - last < minGapMs) return false;
    this.lastPlayedMs[key] = now;
    return true;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    writePersistedMuted(muted);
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
    if (!this.ensurePlayable() || !this.ctx || !this.master) return;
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
    if (!this.ensurePlayable() || !this.ctx || !this.master || !this.noiseBuffer) return;
    const t0 = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    if (dur > this.noiseBuffer.duration) src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, t0);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(Math.max(0.001, vol), t0);
    gain.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  shoot(overdrive = false): void {
    if (!this.allowThrottled('shoot', THROTTLE_MS)) return;
    if (overdrive) {
      this.tone(760, 0.075, 'triangle', 0.06, { endFreq: 1240 });
    } else {
      this.tone(640, 0.075, 'square', 0.045, { endFreq: 980 });
    }
  }

  hit(): void {
    if (!this.allowThrottled('hit', THROTTLE_MS)) return;
    this.tone(240, 0.08, 'sawtooth', 0.045, { endFreq: 160 });
  }

  kill(combo = 0): void {
    if (!this.allowThrottled('kill', THROTTLE_MS)) return;
    const pitchScale = Math.pow(1.028, Math.min(combo, 25));
    this.tone(820 * pitchScale, 0.13, 'sine', 0.085, { endFreq: 1240 * pitchScale });
    this.tone(1240 * pitchScale, 0.11, 'triangle', 0.045, { delay: 0.035 });
  }

  graze(combo = 0): void {
    if (!this.allowThrottled('graze', THROTTLE_MS)) return;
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
    this.compressor = null;
    this.noiseBuffer = null;
    this.lastPlayedMs = {};
  }
}
