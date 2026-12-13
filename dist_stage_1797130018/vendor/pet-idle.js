(function (g) {
  'use strict';

  /* =====================================================================
   * pet-idle.js —— 3D 角色待机与表情动画（躯干 / 头 / 脸 / 胡须 / 拂尘）
   *
   * 职责：把时间 / 状态 / 视线映射成躯干、头部、表情与次级附属物的变换量。
   * 纯函数式更新：无 DOM、无定时器、无 Date.now、无 Math.random；
   * 随机量一律从 ctx.seed 取。渲染端每帧调用一次 PET_IDLE.sample(ctx)。
   *
   * 角度单位：弧度；位移单位：世界坐标单位（人物高约 1.8 单位）。
   * 本模块只负责躯干与头；手臂关节角、手掌位置由 PET_LIMB 负责，
   * 拂尘 / 书的整体位移也以 PET_LIMB 为准，本模块的 whisk 输出可被忽略。
   *
   * 输出：
   *   torso: { rotX, rotY, rotZ, y }  躯干呼吸起伏 + 重心缓摆
   *   head : { rotX, rotY, rotZ }     头视线跟随 + 歪头 + 点头
   *   lid  : 0..1                     眼皮闭合度（驱动 lidL/lidR 网格下压）
   *   brow : { L, R }                 眉毛微动 -1..1
   *   jaw  : 0..1                     嘴张开
   *   beard: { rotX, rotZ }           胡须滞后摆动
   *   whisk: { rotZ, rotX }           拂尘摆动（可被 PET_LIMB 接管）
   *   lean : 0..1                     躯干前倾（PET_LIMB 需要时请求）
   *   pupil: { x, y }                 眼珠偏移（比头更快一层，额外兼容字段）
   * ===================================================================== */

  // ------------------------------------------------------------------
  // 基础工具
  // ------------------------------------------------------------------

  function clamp(v, lo, hi) {
    if (!isFinite(v)) return lo;
    return v < lo ? lo : v > hi ? hi : v;
  }

  function clamp01(v) {
    return clamp(v, 0, 1);
  }

  /** 一阶低通滤波系数：tau 为时间常数（ms）。等价临界阻尼一阶跟随。 */
  function smoothK(dt, tau) {
    return 1 - Math.exp(-dt / tau);
  }

  /** easeInOut 二次缓动，用于动作包络淡入淡出。 */
  function easeInOut(t) {
    t = clamp01(t);
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }

  /** easeOutBack（带回弹过冲），用于动作回正。 */
  function easeOutBack(t) {
    t = clamp01(t);
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }

  // ------------------------------------------------------------------
  // 可调参数（写进 docs/anim-spec.md，方便调手感）
  // ------------------------------------------------------------------

  const CFG = {
    // 呼吸周期（ms）：醒 / 睡
    breathPeriodAwake: 4200,
    breathPeriodAsleep: 6500,
    // 呼吸起伏幅度（世界单位）与胸廓俯仰幅度（rad）
    breathY: 0.008,
    breathRotX: 0.0105, // ≈0.6°
    // 头部相对躯干的呼吸滞后（ms）
    headBreathLag: 120,
    // 视线跟随时间常数（ms）：头慢、瞳孔快
    headTau: 55,
    pupilTau: 20,
    // 头视线增益：rotY 0.42 rad（≈24°），rotX 0.18 rad
    headYawGain: 0.42,
    headPitchGain: 0.18,
    // 头旋转上限（rad）
    headYawLimit: 0.6,
    // 重心缓摆周期（s）与幅度
    swayPeriodMin: 9,
    swayPeriodMax: 13,
    swayTorsoRotZ: 0.0105, // ≈0.6°
    swayHeadRotZ: 0.007,
    // 胡须 / 拂尘滞后时间常数（ms）与跟随幅度
    lagTau: 100,
    lagGain: 0.4,
    // 旋转硬上限（rad），越界即钳制
    rotLimit: 0.8,
  };

  // ------------------------------------------------------------------
  // 跨帧内部状态
  // ------------------------------------------------------------------

  const S = {
    booted: false,
    t: 0,
    prevState: 'idle',
    // 头 / 瞳孔平滑值
    headYaw: 0,
    headPitch: 0,
    pupilX: 0,
    pupilY: 0,
    // 滞后滤波器（胡须 / 拂尘跟随躯干与头）
    lagTorsoRotX: 0,
    lagTorsoRotZ: 0,
    lagHeadRotX: 0,
    lagHeadRotZ: 0,
    // 入睡 / 摸头混合系数
    asleepBlend: 0,
    petBlend: 0,
    petEnv: 0,
    wakeAt: -1e9,
    petActive: false,
    // 重心摆动周期与相位
    swayPeriod: 11,
    swayPhase: 0,
    // 眨眼调度状态机
    blink: {
      mode: 'wait', // wait | close | hold | open | wait2 | close2 | hold2 | open2
      elapsed: 0,
      delay: 3000,
      double: false,
      secondDelay: 220,
      lid: 0,
    },
  };

  /** 复位内部状态（首次调用 / 时间回退时）。 */
  function resetState(ctx) {
    const seed = ctx && ctx.seed != null ? clamp01(ctx.seed) : 0.5;
    S.booted = true;
    S.prevState = 'idle';
    S.headYaw = S.headPitch = S.pupilX = S.pupilY = 0;
    S.lagTorsoRotX = S.lagTorsoRotZ = S.lagHeadRotX = S.lagHeadRotZ = 0;
    S.asleepBlend = 0;
    S.petBlend = 0;
    S.petEnv = 0;
    S.wakeAt = -1e9;
    S.petActive = false;
    S.swayPeriod = CFG.swayPeriodMin + (CFG.swayPeriodMax - CFG.swayPeriodMin) * seed;
    S.swayPhase = seed * Math.PI * 2;
    S.blink.mode = 'wait';
    S.blink.elapsed = 0;
    S.blink.lid = 0;
    S.blink.delay = 2200 + 2300 * seed;
    S.blink.double = seed < 0.15;
    S.blink.secondDelay = 180 + 80 * seed;
  }

  // ------------------------------------------------------------------
  // 眨眼调度：快闭 → 短停 → 慢开（非对称，lid 连续 0..1）
  //
  // 一段眨眼：快闭 35ms（lid 0 → 0.85）、短停 40ms、慢开 70ms（0.85 → 0）。
  // 间隔 2.5~6.5 秒随机；15% 概率连眨两下，第二下间隔 180~260ms。
  // 睡着时 lid 常闭，随入睡混合系数渐变。
  // ------------------------------------------------------------------

  function blinkDurations() {
    // 快闭 40ms / 短停 40ms / 慢开 70ms；40ms 保证逐帧 lid 变化 < 0.35
    return { close: 40, hold: 40, open: 70, peak: 0.85 };
  }

  function updateBlink(dt, ctx, asleep) {
    const b = S.blink;
    if (asleep) {
      b.lid = S.asleepBlend;
      return S.asleepBlend;
    }

    b.elapsed += dt;
    const D = blinkDurations();
    const peak = D.peak;

    switch (b.mode) {
      case 'wait': {
        if (b.elapsed >= b.delay) {
          b.mode = 'close';
          b.elapsed = 0;
        } else {
          b.lid = Math.max(0, b.lid - dt / 80);
        }
        break;
      }
      case 'close': {
        const q = b.elapsed / D.close;
        b.lid = Math.min(peak, peak * q); // 快闭：匀速落下，逐帧变化可控
        if (q >= 1) {
          b.mode = 'hold';
          b.elapsed = 0;
        }
        break;
      }
      case 'hold': {
        b.lid = peak;
        if (b.elapsed >= D.hold) {
          if (b.double) {
            b.mode = 'wait2';
            b.elapsed = 0;
          } else {
            b.mode = 'open';
            b.elapsed = 0;
          }
        }
        break;
      }
      case 'wait2': {
        b.lid = Math.max(0, b.lid - dt / 80);
        if (b.elapsed >= b.secondDelay) {
          b.mode = 'close2';
          b.elapsed = 0;
        }
        break;
      }
      case 'close2': {
        const q = b.elapsed / D.close;
        b.lid = Math.min(peak, peak * q);
        if (q >= 1) {
          b.mode = 'hold2';
          b.elapsed = 0;
        }
        break;
      }
      case 'hold2': {
        b.lid = peak;
        if (b.elapsed >= D.hold) {
          b.mode = 'open2';
          b.elapsed = 0;
        }
        break;
      }
      case 'open':
      case 'open2': {
        const q = b.elapsed / D.open;
        b.lid = Math.max(0, peak * Math.pow(1 - Math.min(q, 1), 2)); // 慢开：二次减速
        if (q >= 1) {
          b.mode = 'wait';
          b.elapsed = 0;
          const seed = ctx.seed == null ? 0.5 : clamp01(ctx.seed);
          b.delay = 2200 + 2300 * seed;
          b.double = seed < 0.15;
          b.secondDelay = 180 + 80 * seed;
        }
        break;
      }
    }

    return clamp01(b.lid);
  }

  // ------------------------------------------------------------------
  // 主出口
  // ------------------------------------------------------------------

  function sample(ctx) {
    ctx = ctx || {};

    let t = Number(ctx.t);
    if (!isFinite(t) || t < 0) t = 0;
    let dt = Number(ctx.dt);
    if (!isFinite(dt) || dt <= 0) dt = 16;
    dt = Math.min(dt, 200); // 大步长截断，保证滤波不爆量

    if (!S.booted || t < S.t) resetState(ctx);
    S.t = t;

    // ---- 解析输入 ----
    const state = typeof ctx.state === 'string' ? ctx.state : 'idle';
    const act = typeof ctx.act === 'string' ? ctx.act : null;
    const actU = clamp01(Number(ctx.actU) || 0);
    const gazeIn = ctx.gaze || { x: 0, y: 0 };
    const gx0 = clamp(Number(gazeIn.x) || 0, -1, 1);
    const gy0 = clamp(Number(gazeIn.y) || 0, -1, 1);
    const seed = ctx.seed == null ? 0.5 : clamp01(ctx.seed);
    const asleep = state === 'asleep' || ctx.sleepy === true || ctx.sleeping === true;

    const waking = state === 'waking';
    const pet = state === 'pet';

    // ---- 状态跃迁检测 ----
    if (S.prevState === 'asleep' && waking) S.wakeAt = t;
    S.petActive = pet;
    S.prevState = state;

    // 入睡 / 摸头混合系数缓入缓出
    S.asleepBlend += ((asleep ? 1 : 0) - S.asleepBlend) * smoothK(dt, 200);
    S.petBlend += ((pet ? 1 : 0) - S.petBlend) * smoothK(dt, 90);
    if (pet) S.petEnv = Math.min(1, S.petEnv + dt / 400);
    else S.petEnv = Math.max(0, S.petEnv - dt / 200);

    // ---- 视线平滑：头 τ≈55ms，瞳孔 τ≈20ms ----
    S.headYaw += (gx0 - S.headYaw) * smoothK(dt, CFG.headTau);
    S.headPitch += (gy0 - S.headPitch) * smoothK(dt, CFG.headTau);
    S.pupilX += (gx0 - S.pupilX) * smoothK(dt, CFG.pupilTau);
    S.pupilY += (gy0 - S.pupilY) * smoothK(dt, CFG.pupilTau);

    // 打字时瞳孔往下看
    if (state === 'typing') {
      S.pupilY += (0.4 - S.pupilY) * smoothK(dt, 120);
    }

    // ---- 呼吸：周期 / 幅度随入睡混合系数平滑过渡 ----
    const breathPeriod =
      CFG.breathPeriodAwake + (CFG.breathPeriodAsleep - CFG.breathPeriodAwake) * S.asleepBlend;
    const b = 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / breathPeriod); // 0..1
    const headBreath = Math.sin((2 * Math.PI * (t - CFG.headBreathLag)) / breathPeriod);

    // ---- 重心极缓左右摆动；头反向补偿 ----
    const sway = Math.sin((2 * Math.PI * t) / S.swayPeriod + S.swayPhase);

    // ---- 动作包络：前 22% 淡入、后 22% 淡出 ----
    let actEnv = 0;
    if (act) {
      const fi = clamp01(actU / 0.22);
      const fo = clamp01((1 - actU) / 0.22);
      actEnv = easeInOut(Math.min(fi, fo));
    }

    // ---- 输出容器 ----
    const out = {
      torso: { rotX: 0, rotY: 0, rotZ: 0, y: 0 },
      head: { rotX: 0, rotY: 0, rotZ: 0 },
      lid: 0,
      brow: { L: 0, R: 0 },
      jaw: 0,
      beard: { rotX: 0, rotZ: 0 },
      whisk: { rotZ: 0, rotX: 0 },
      lean: 0,
      pupil: { x: 0, y: 0 },
    };

    // ---- 基础姿态：呼吸 + 重心 + 视线 ----
    out.torso.y = 0.012 + CFG.breathY * b;
    out.torso.rotX = CFG.breathRotX * Math.sin((2 * Math.PI * t) / breathPeriod);
    out.torso.rotZ = CFG.swayTorsoRotZ * sway;
    out.head.rotZ = -CFG.swayHeadRotZ * sway;
    // 头部呼吸滞后躯干 120ms
    out.head.rotX += 0.008 * headBreath;

    out.head.rotY = clamp(S.headYaw * CFG.headYawGain, -CFG.headYawLimit, CFG.headYawLimit);
    out.head.rotX += -S.headPitch * CFG.headPitchGain;

    // ---- 状态叠加：入睡 / 醒来 / 打字 / 开心 / 摸头 ----
    // 入睡：下沉 0.03、低头 0.17 rad（≈10°），按混合系数渐变
    out.torso.y -= 0.03 * S.asleepBlend;
    out.head.rotX += 0.17 * S.asleepBlend;

    const wakeEl = t - S.wakeAt;
    if (waking && wakeEl >= 0 && wakeEl < 400) {
      // 醒来先向上抽一下：30ms 入坡，再指数衰减
      const wakeIn = 1 - Math.exp(-wakeEl / 30);
      out.torso.y += 0.02 * wakeIn * Math.exp(-wakeEl / 120);
    }

    if (state === 'typing') {
      // 身体轻微前后颠，周期约 600ms，幅度 0.008
      out.torso.y += 0.008 * Math.sin((2 * Math.PI * t) / 600);
    }

    if (state === 'happy') {
      out.torso.y -= 0.01 * Math.abs(Math.sin((2 * Math.PI * t) / 500));
      out.jaw += 0.25;
    }

    // 摸头：头微低、眯眼、拂尘轻扬；下压 / 眯眼走 petBlend 快滤
    out.head.rotX += 0.08 * S.petBlend;

    // ---- 闲置动作：只做躯干与头的部分（手部由 PET_LIMB 负责）----
    let aHeadYaw = 0;
    let aHeadPitch = 0;
    let aTorsoPitch = 0;
    let aTorsoRoll = 0;
    let aLid = 0;
    let aJaw = 0;
    let aBrow = 0;
    const p = actU;

    switch (act) {
      case 'lookL':
      case 'lookR': {
        // 头转 ±0.14 rad（≈8°），回正带约 8% 过冲
        const dir = act === 'lookL' ? -1 : 1;
        let q;
        if (p < 0.2) q = easeInOut(p / 0.2);
        else if (p < 0.7) q = 1;
        else q = 1 - easeOutBack((p - 0.7) / 0.3);
        aHeadYaw += dir * 0.14 * q;
        break;
      }

      case 'stretch': {
        // 伸懒腰：胸廓展开、头后仰、躯干微起；双臂外展由 PET_LIMB 负责
        aTorsoPitch -= 0.06;
        aHeadPitch -= 0.08;
        out.torso.y += 0.01 * actEnv;
        break;
      }

      case 'yawn': {
        // 打哈欠：头微仰、嘴张开、眼眯到 0.7
        aHeadPitch -= 0.05;
        aJaw = 1;
        aLid = 0.7;
        aBrow = -0.3;
        break;
      }

      case 'divine': {
        // 掐指一算：头微低、眼半闭；手部抖动由 PET_LIMB 负责
        aHeadPitch += 0.07;
        aLid = 0.45;
        break;
      }

      case 'beard': {
        // 抚须：头微低；手部抚须由 PET_LIMB 负责
        aHeadPitch += 0.07;
        break;
      }

      case 'book': {
        // 翻书：头低 0.10 rad（≈6°）；双手交替由 PET_LIMB 负责
        aHeadPitch += 0.10;
        break;
      }

      case 'bow': {
        // 抱拳：头低 0.17 rad（≈10°）；双手合拢由 PET_LIMB 负责
        aHeadPitch += 0.17;
        break;
      }

      case 'sway': {
        // 摇晃：躯干左右各摆 0.052 rad（≈3°），头反向补偿
        aTorsoRoll += 0.052 * Math.sin(2 * Math.PI * p);
        aHeadPitch -= 0.035 * Math.sin(2 * Math.PI * p);
        break;
      }

      default:
        break;
    }

    out.head.rotY += aHeadYaw * actEnv;
    out.head.rotX += aHeadPitch * actEnv;
    out.torso.rotX += aTorsoPitch * actEnv;
    out.torso.rotZ += aTorsoRoll * actEnv;

    // ---- 眼睛 / 眉毛 / 嘴 ----
    const blinkLid = updateBlink(dt, ctx, asleep);
    let lid = Math.max(blinkLid, aLid * actEnv);
    lid = Math.max(lid, 0.8 * (1 - 0.25 * S.petEnv) * S.petBlend);
    lid = Math.max(lid, S.asleepBlend);
    out.lid = clamp01(lid);

    out.jaw = clamp01(out.jaw + aJaw * actEnv);

    // 眉毛微动：慢速正弦 + 表情偏移
    const browWave = 0.12 * Math.sin((2 * Math.PI * t) / 5);
    const browExpr = aBrow * actEnv + (state === 'happy' ? 0.35 : 0) + (pet ? 0.1 : 0);
    out.brow.L = clamp(browWave + 0.1 + browExpr, -1, 1);
    out.brow.R = clamp(browWave - 0.1 + browExpr, -1, 1);

    // ---- 胡须 / 拂尘：滞后躯干与头约 100ms，幅度 40% ----
    const kLag = smoothK(dt, CFG.lagTau);
    S.lagTorsoRotX += (out.torso.rotX - S.lagTorsoRotX) * kLag;
    S.lagTorsoRotZ += (out.torso.rotZ - S.lagTorsoRotZ) * kLag;
    S.lagHeadRotX += (out.head.rotX - S.lagHeadRotX) * kLag;
    S.lagHeadRotZ += (out.head.rotZ - S.lagHeadRotZ) * kLag;

    out.beard.rotX = CFG.lagGain * S.lagHeadRotX;
    out.beard.rotZ = CFG.lagGain * S.lagHeadRotZ;
    out.whisk.rotX = CFG.lagGain * S.lagTorsoRotX + 0.3 * S.lagHeadRotX;
    out.whisk.rotZ = CFG.lagGain * S.lagTorsoRotZ + 0.3 * S.lagHeadRotZ;
    out.whisk.rotZ -= 0.06 * S.petBlend; // 摸头时拂尘轻扬，随 petBlend 退掉

    // 瞳孔偏移（额外兼容字段，渲染端可直接贴到 pupil 网格）
    out.pupil.x = clamp(S.pupilX, -1, 1);
    out.pupil.y = clamp(S.pupilY, -1, 1);

    // ---- 安全钳制：全部有限数，角度不越 ±0.8 rad ----
    const rotParts = ['torso', 'head', 'beard', 'whisk'];
    for (const k of rotParts) {
      const p = out[k];
      if ('rotX' in p) p.rotX = clamp(p.rotX, -CFG.rotLimit, CFG.rotLimit);
      if ('rotY' in p) p.rotY = clamp(p.rotY, -CFG.rotLimit, CFG.rotLimit);
      if ('rotZ' in p) p.rotZ = clamp(p.rotZ, -CFG.rotLimit, CFG.rotLimit);
    }
    out.torso.y = clamp(out.torso.y, -0.05, 0.05);
    out.lid = clamp01(out.lid);
    out.jaw = clamp01(out.jaw);
    out.lean = clamp01(out.lean);
    out.brow.L = clamp(out.brow.L, -1, 1);
    out.brow.R = clamp(out.brow.R, -1, 1);
    out.pupil.x = clamp(out.pupil.x, -1, 1);
    out.pupil.y = clamp(out.pupil.y, -1, 1);

    return out;
  }

  g.PET_IDLE = { version: 1, sample: sample };
})(typeof window !== 'undefined' ? window : globalThis);
