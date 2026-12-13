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
   * 空灵仙音：一记清磬（宫音）+ 高八度灵音 + 一缕上行滑音，全部送入山谷混响。
   * 仙气来自三点：慢起音（不用“啪”的方波起头）、长尾余韵、以及混响带来的空间感。
   */
  private chime(): void {
    const ctx = this.context();
    if (!ctx) return;
    const now = ctx.currentTime;
    const bus = this.ensureReverb(ctx);

    // 一声磬：基音 + 两个偏高、略微失谐的泛音，制造水晶/玉石般的清透感。
    const base = 659.25; // E5，宫音，比原来的 G5 更柔更空
    const partials: [number, number, number, number][] = [
      [1, 0.13, 2.8, 0],       // 基音，慢起
      [2.01, 0.045, 2.1, 0.02], // 八度微失谐，微微“飘”
      [3.02, 0.022, 1.6, 0.04], // 十二度泛音，玉磬的清脆
    ];
    for (const [ratio, peak, decay, detuneDelay] of partials) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = base * ratio;
      const t0 = now + detuneDelay;
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(peak, t0 + 0.05);   // 慢起，不刺耳
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
      osc.connect(gain);
      gain.connect(bus);
      osc.start(t0);
      osc.stop(t0 + decay + 0.05);
    }

    // 高八度灵音：稍晚半拍、很轻，像磬声在谷中荡开的回响之上再浮起一点。
    const bell = ctx.createOscillator();
    const bellGain = ctx.createGain();
    bell.type = "sine";
    bell.frequency.value = base * 4; // 八度之上两个八度，清亮但不吵
    bellGain.gain.setValueAtTime(0, now + 0.18);
    bellGain.gain.linearRampToValueAtTime(0.03, now + 0.24);
    bellGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24 + 1.9);
    bell.connect(bellGain);
    bellGain.connect(bus);
    bell.start(now + 0.18);
    bell.stop(now + 0.18 + 2.0);

    // 一缕“仙气”：从基音滑到高五度的柔和正弦，极轻，像衣袖带起的风。
    const glide = ctx.createOscillator();
    const glideGain = ctx.createGain();
    glide.type = "sine";
    glide.frequency.setValueAtTime(base, now + 0.05);
    glide.frequency.exponentialRampToValueAtTime(base * 1.5, now + 0.7); // 宫→徵
    glideGain.gain.setValueAtTime(0, now + 0.05);
    glideGain.gain.linearRampToValueAtTime(0.018, now + 0.16);
    glideGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);
    glide.connect(glideGain);
    glideGain.connect(bus);
    glide.start(now + 0.05);
    glide.stop(now + 0.95);
  }

  /** 程序生成的山谷混响（指数衰减噪声脉冲），返回各音源应接入的输入节点。 */
  private ensureReverb(ctx: AudioContext): AudioNode {
    if (this.reverbInput) return this.reverbInput;
    const conv = ctx.createConvolver();
    const seconds = 2.6;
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
