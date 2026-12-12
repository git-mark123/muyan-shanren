/**
 * 仙人的声音，全部用 WebAudio 现场合成，不带任何音频文件：
 * - 摸头时敲一声磬（清亮的钟磬音），按住期间隔几秒再敲一声；
 * - 入定时是很轻的呼吸声（低通噪声 + 慢速起伏）。
 */
export type PetSoundMode = "off" | "pet" | "sleep";

class PetAudio {
  private ctx: AudioContext | null = null;
  private enabled = true;
  private mode: PetSoundMode = "off";
  private chimeTimer = 0;
  private breath: { source: AudioBufferSourceNode; gain: GainNode; lfo: OscillatorNode } | null = null;

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.setMode("off");
  }

  setMode(mode: PetSoundMode): void {
    const next: PetSoundMode = this.enabled ? mode : "off";
    if (next === this.mode) return;
    this.mode = next;
    if (next === "pet") {
      this.chime();
      window.clearInterval(this.chimeTimer);
      this.chimeTimer = window.setInterval(() => {
        if (this.mode === "pet") this.chime();
      }, 2600);
    } else {
      window.clearInterval(this.chimeTimer);
      this.chimeTimer = 0;
    }
    if (next === "sleep") this.startBreath();
    else this.stopBreath();
  }

  destroy(): void {
    this.setMode("off");
    if (this.ctx) void this.ctx.close().catch(() => undefined);
    this.ctx = null;
  }

  private context(): AudioContext | null {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume().catch(() => undefined);
      return this.ctx;
    }
    const AC = window.AudioContext
      ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    try {
      this.ctx = new AC();
    } catch {
      return null;
    }
    return this.ctx;
  }

  /** 一声磬：基音加两个不谐和的泛音，指数衰减。 */
  private chime(): void {
    const ctx = this.context();
    if (!ctx) return;
    const now = ctx.currentTime;
    const base = 784; // G5
    const partials: [number, number, number][] = [
      [1, 0.16, 1.9],
      [2.76, 0.05, 1.1],
      [5.4, 0.02, 0.6],
    ];
    for (const [ratio, peak, decay] of partials) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = base * ratio;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + decay);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + decay + 0.05);
    }
  }

  private startBreath(): void {
    const ctx = this.context();
    if (!ctx || this.breath) return;
    const length = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 420;
    const gain = ctx.createGain();
    gain.gain.value = 0.035;
    // 呼吸起伏：约 4 秒一次。
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.25;
    const depth = ctx.createGain();
    depth.gain.value = 0.03;
    lfo.connect(depth);
    depth.connect(gain.gain);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    source.start();
    lfo.start();
    this.breath = { source, gain, lfo };
  }

  private stopBreath(): void {
    const breath = this.breath;
    this.breath = null;
    if (!breath || !this.ctx) return;
    const now = this.ctx.currentTime;
    try {
      breath.gain.gain.cancelScheduledValues(now);
      breath.gain.gain.setTargetAtTime(0, now, 0.25);
      breath.source.stop(now + 1);
      breath.lfo.stop(now + 1);
    } catch {
      breath.source.disconnect();
      breath.lfo.disconnect();
    }
  }
}

export const petAudio = new PetAudio();
