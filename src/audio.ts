/**
 * 仙人的声音，全部用 WebAudio 现场合成，不带任何音频文件：
 * - 摸头时响一串星铃（五声音阶上行，像星星被一颗颗点亮），按住期间隔几秒再响一串；
 * - 入定时是很轻的呼吸声（低通噪声 + 慢速起伏）。
 */
export type PetSoundMode = "off" | "pet" | "sleep";

class PetAudio {
  private ctx: AudioContext | null = null;
  private enabled = true;
  private mode: PetSoundMode = "off";
  private chimeTimer = 0;
  private breath: { source: AudioBufferSourceNode; gain: GainNode; lfo: OscillatorNode } | null = null;
  private reverbInput: GainNode | null = null;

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
    this.reverbInput = null;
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

  /**
   * 星辰之音「星铃」：五声音阶上行的一串铃音，像星星被一颗颗点亮。
   * 与试听版 star-sounds/starchime.wav 同结构：7 音依次起、每音 4 组泛音、
   * 慢起长衰，全部送入山谷混响。响度按单音峰值 0.06 控制，避免多音叠加爆音。
   */
  private chime(): void {
    const ctx = this.context();
    if (!ctx) return;
    const now = ctx.currentTime;
    const bus = this.ensureReverb(ctx);

    // 宫商角徵羽 + 高八度宫商：C6 D6 E6 G6 A6 C7 D7，一串上行的星光。
    const notes = [1046.5, 1174.66, 1318.51, 1567.98, 1760.0, 2093.0, 2349.32];
    // 泛音结构：基音 + 八度 + 十二度 + 高泛音，比例对应试听版 (1, 2.0, 3.01, 4.97)。
    const partials: [number, number][] = [
      [1, 1],       // 基音
      [2.0, 0.32],  // 八度
      [3.01, 0.13], // 十二度，微失谐让铃声更“闪”
      [4.97, 0.05], // 高泛音，水晶般清脆
    ];
    const basePeak = 0.06;
    notes.forEach((base, k) => {
      const t0 = now + 0.04 + k * 0.12; // 每颗星间隔 0.12 秒依次点亮
      const decay = 1.0 + k * 0.08;     // 越往上尾音略长，像星光荡开
      for (const [ratio, amp] of partials) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = base * ratio;
        gain.gain.setValueAtTime(0, t0);
        gain.gain.linearRampToValueAtTime(basePeak * amp, t0 + 0.006); // 慢起，无“啪”声
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
        osc.connect(gain);
        gain.connect(bus);
        osc.start(t0);
        osc.stop(t0 + decay + 0.05);
      }
    });
  }

  /** 程序生成的山谷混响（指数衰减噪声脉冲），返回各音源应接入的输入节点。 */
  private ensureReverb(ctx: AudioContext): AudioNode {
    if (this.reverbInput) return this.reverbInput;
    const conv = ctx.createConvolver();
    const seconds = 3.6; // 星铃需要更长的谷间余韵
    const length = Math.floor(ctx.sampleRate * seconds);
    const ir = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let c = 0; c < 2; c += 1) {
      const data = ir.getChannelData(c);
      for (let i = 0; i < length; i += 1) {
        const env = Math.pow(1 - i / length, 3.2); // 快速起、缓慢落的尾音
        data[i] = (Math.random() * 2 - 1) * env;
      }
    }
    conv.buffer = ir;
    // 干声 + 湿声混合：混响只占一部分，保留磬音的清晰度。
    const wet = ctx.createGain();
    wet.gain.value = 0.5;
    const dry = ctx.createGain();
    dry.gain.value = 0.85;
    const input = ctx.createGain();
    input.connect(dry);
    dry.connect(ctx.destination);
    input.connect(conv);
    conv.connect(wet);
    wet.connect(ctx.destination);
    this.reverbInput = input;
    return input;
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
