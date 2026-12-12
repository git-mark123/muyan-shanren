(function (g) {
  'use strict';

  /* =====================================================================
   * rig-anim.js —— 桌宠动作驱动层（躯干 / 头 / 脸 / 胡须）
   *
   * 职责：把时间 / 状态 / 鼠标视线映射成各图层「相对各自支点」的变换量。
   * 本模块不负责绘制、不访问 DOM、不自计时（不使用 setInterval / Date.now），
   * 由渲染端每帧调用一次 RIG_ANIM.sample(ctx)。
   *
   * 坐标系：虚拟舞台 660×480；dx/dy 单位为虚拟像素，rot 单位为角度。
   * 本模块负责的图层：
   *   body  躯干 + 袍 + 腿
   *   head  头 + 发
   *   beard 胡须（滞后头部拖后腿）
   *   eyes  眼皮 / 眼珠 / 表情（由局部补丁羽化混合，见 docs/anim-spec.md）
   *
   * 兼容说明：armL / armR / whisk / book 字段仍返回全 0，
   * 手臂关节角、手掌位置、拂尘与线装书位移由另一路「落点与 IK 排程」负责，
   * 渲染端不读取本模块这几个字段。
   *
   * 说明：模块在闭包内保留跨帧状态（相位、滤波值、眨眼调度等）。
   * 若传入的 t 小于上一帧（重置 / 循环演示），内部状态会自动复位。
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

  /** 一阶低通滤波系数：tau 为时间常数（ms）。dt 越大跟得越快。 */
  function smoothK(dt, tau) {
    return 1 - Math.exp(-dt / tau);
  }

  /** easeInOut 二次缓动，用于动作包络的淡入淡出。 */
  function easeInOut(t) {
    t = clamp01(t);
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }

  /** easeOutBack（带回弹过冲），用于动作回正，避免硬切。 */
  function easeOutBack(t) {
    t = clamp01(t);
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }

  // ------------------------------------------------------------------
  // 跨帧内部状态
  // ------------------------------------------------------------------

  const S = {
    booted: false,
    t: 0,
    prevState: 'idle',
    // 头部 / 眼球惯性平滑值
    headX: 0,
    headY: 0,
    eyeX: 0,
    eyeY: 0,
    // 胡须滞后滤波器（滞后头部约 100ms、幅度 40%）
    lagHeadRot: 0,
    lagHeadDx: 0,
    lagHeadDy: 0,
    // 入睡 / 醒来 / 摸头的时间锚点
    wakeAt: -1e9,
    petAt: -1e9,
    petActive: false,
    // 入睡混合系数（0 醒 ~ 1 睡），缓入缓出避免状态硬切
    asleepBlend: 0,
    // 摸头混合系数（0 未摸 ~ 1 被摸），快入快出避免眯眼 / 下压硬切
    petBlend: 0,
    // 摸头动作进度（0 未压 ~ 1 压到底并回正），持久化以便退出时平滑退掉
    petEnv: 0,
    // 重心缓摆周期与相位（开机由噪声确定，避免每台机器摆得一样）
    swayPeriod: 11,
    swayPhase: 0,
    // 眨眼调度状态机
    blink: {
      mode: 'wait', // wait | close | hold | open | wait2 | close2 | hold2 | open2
      elapsed: 0,
      delay: 2800,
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
    S.headX = S.headY = S.eyeX = S.eyeY = 0;
    S.lagHeadRot = S.lagHeadDx = S.lagHeadDy = 0;
    S.wakeAt = -1e9;
    S.petAt = -1e9;
    S.petActive = false;
    S.asleepBlend = 0;
    S.petBlend = 0;
    S.petEnv = 0;
    S.swayPeriod = 9 + 4 * seed;      // 9 ~ 13 秒
    S.swayPhase = seed * Math.PI * 2; // 相位随机化
    S.blink.mode = 'wait';
    S.blink.elapsed = 0;
    S.blink.lid = 0;
    S.blink.delay = 2000 + 2500 * seed;
    S.blink.double = seed < 0.15;
    S.blink.secondDelay = 180 + 80 * seed;
  }

  // ------------------------------------------------------------------
  // 眨眼调度：快闭 → 短停 → 慢开（非对称曲线，lid 在 0~1 连续）
  //
  // 一段眨眼的时长配比（清醒时）：
  //   快闭 35ms：lid 0 → 0.85（二次加速，眼皮快速落下）
  //   短停 40ms：lid 保持 0.85
  //   慢开 70ms：lid 0.85 → 0（二次减速，眼皮缓缓抬起）
  // 困倦（sleepy > 0.5）时：间隔缩短、三段都拉长。
  // 15% 概率连眨两下，第二下间隔 180~260ms。
  // ------------------------------------------------------------------

  function blinkDurations(sleepy) {
    // 快闭 40ms / 短停 40ms / 慢开 70ms；困倦时三段都拉长
    if (sleepy > 0.5) return { close: 50, hold: 55, open: 90, peak: 0.85 };
    return { close: 40, hold: 40, open: 70, peak: 0.85 };
  }

  /** 更新眨眼状态机，返回本帧 lid（0 睁眼 ~ 1 闭眼）。 */
  function updateBlink(dt, ctx) {
    const b = S.blink;
    const sleepy = clamp01(ctx.sleepy || 0);
    const asleep = ctx.state === 'asleep';

    if (asleep) {
      // 睡着时常闭；lid 跟随入睡混合系数渐变，保留调度状态不重置间隔
      b.lid = S.asleepBlend;
      return S.asleepBlend;
    }

    b.elapsed += dt;
    const D = blinkDurations(sleepy);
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
            b.mode = 'wait2'; // 连眨两下：先留一个短间隔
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
          // 进入等待：用当帧噪声抽下一次眨眼的参数（不调 Math.random）
          const seed = ctx.seed == null ? 0.5 : clamp01(ctx.seed);
          const drowsy = sleepy > 0.5;
          b.delay = drowsy ? 1200 + 1800 * seed : 2000 + 2500 * seed;
          b.double = seed < 0.15;
          b.secondDelay = 180 + 80 * seed;
        }
        break;
      }
    }

    return clamp01(b.lid);
  }

  // ------------------------------------------------------------------
  // 主出口：每帧采样一次
  // ------------------------------------------------------------------

  function sample(ctx) {
    ctx = ctx || {};

    let t = Number(ctx.t);
    if (!isFinite(t) || t < 0) t = 0;
    let dt = Number(ctx.dt);
    if (!isFinite(dt) || dt <= 0) dt = 16;
    dt = Math.min(dt, 200); // 切后台回来的大步长截断，避免滤波爆量

    // 时间回退（重置 / 循环演示）时清空内部状态，避免相位错乱
    if (!S.booted || t < S.t) resetState(ctx);
    S.t = t;

    // ---- 解析输入 ----
    const state = typeof ctx.state === 'string' ? ctx.state : 'idle';
    const act = typeof ctx.act === 'string' ? ctx.act : null;
    const actU = clamp01(Number(ctx.actU) || 0);
    const gazeIn = ctx.gaze || { x: 0, y: 0 };
    const gx0 = clamp(Number(gazeIn.x) || 0, -1, 1);
    const gy0 = clamp(Number(gazeIn.y) || 0, -1, 1);
    const sleepy = clamp01(Number(ctx.sleepy) || 0);
    const seed = ctx.seed == null ? 0.5 : clamp01(ctx.seed);

    const asleep = state === 'asleep';
    const waking = state === 'waking';
    const pet = state === 'pet';

    // ---- 状态跃迁检测 ----
    if (S.prevState === 'asleep' && waking) S.wakeAt = t; // 醒来先抽一下
    S.petActive = pet;
    S.prevState = state;

    // 入睡混合系数缓入缓出（τ≈200ms），避免状态跃迁硬切
    S.asleepBlend += ((asleep ? 1 : 0) - S.asleepBlend) * smoothK(dt, 200);
    // 摸头混合系数快入快出（τ≈90ms）
    S.petBlend += ((pet ? 1 : 0) - S.petBlend) * smoothK(dt, 90);
    // 摸头进度：按压 400ms 走到底，松开后 200ms 退回
    if (pet) S.petEnv = Math.min(1, S.petEnv + dt / 400);
    else S.petEnv = Math.max(0, S.petEnv - dt / 200);

    // ---- 视线惯性平滑：头 τ≈55ms（轻微滞后），眼 τ≈20ms（几乎不滞后）----
    S.headX += (gx0 - S.headX) * smoothK(dt, 55);
    S.headY += (gy0 - S.headY) * smoothK(dt, 55);
    S.eyeX += (gx0 - S.eyeX) * smoothK(dt, 20);
    S.eyeY += (gy0 - S.eyeY) * smoothK(dt, 20);

    // 打字时眼睛往下看
    if (state === 'typing') {
      S.eyeY += (0.4 - S.eyeY) * smoothK(dt, 120);
    }

    // ---- 呼吸：醒 4.2s，睡 6.5s；周期 / 幅度随入睡混合系数平滑过渡 ----
    const breathPeriod = 4200 + 2300 * S.asleepBlend;
    const breathAmp = 0.012 + 0.004 * S.asleepBlend;
    const b = 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / breathPeriod); // 0..1
    // 头部呼吸落后身体约 140ms（落在要求的 120~160ms 区间）
    const headBreath = Math.sin((2 * Math.PI * (t - 140)) / breathPeriod);

    // ---- 重心极缓左右摆动；头反向补偿，保持视线稳定 ----
    const sway = Math.sin((2 * Math.PI * t) / S.swayPeriod + S.swayPhase);

    // ---- 动作包络：前 22% 淡入、后 22% 淡出，中间保持（easeInOut）----
    let actEnv = 0;
    if (act) {
      const fi = clamp01(actU / 0.22);
      const fo = clamp01((1 - actU) / 0.22);
      actEnv = easeInOut(Math.min(fi, fo));
    }

    // ---- 输出容器（缺字段按 0 / 1 默认值处理）----
    const out = {
      body: { dx: 0, dy: 0, rot: 0, sx: 1, sy: 1 },
      head: { dx: 0, dy: 0, rot: 0, sx: 1, sy: 1 },
      beard: { dx: 0, dy: 0, rot: 0 },
      eyes: { lid: 0, gx: 0, gy: 0, smile: 0 },
      alpha: { head: 1, beard: 1 },
      // 兼容占位：手臂 / 拂尘 / 书由另一路排程，本模块恒为 0
      armL: { dx: 0, dy: 0, rot: 0 },
      armR: { dx: 0, dy: 0, rot: 0 },
      whisk: { dx: 0, dy: 0, rot: 0 },
      book: { dx: 0, dy: 0, rot: 0 },
    };

    // ---- 基础姿态：呼吸 + 重心 + 视线跟随 ----
    out.body.sy = 1 + breathAmp * b;
    out.body.sx = 1 - 0.004 * b;
    out.body.rot += 0.6 * sway;
    out.head.rot += -0.4 * sway;
    out.head.dy += 1.5 * headBreath;

    // 头以转动为主、平移为辅：rot 增益 5°，平移 4px
    out.head.dx += S.headX * 4;
    out.head.rot += S.headX * 5;
    out.head.dy += S.headY * 2.5;

    // ---- 状态叠加：入睡 / 醒来 / 打字 / 开心 / 摸头 ----
    // 入睡姿态：身体下沉 6px、低头 10°；按混合系数缓入缓出，
    // 醒来时偏移随 blend 一起退掉，不在状态跃迁帧硬切。
    out.body.dy += 6 * S.asleepBlend;
    out.head.rot += 10 * S.asleepBlend;

    const wakeEl = t - S.wakeAt;
    if (waking && wakeEl >= 0 && wakeEl < 400) {
      // 醒来先向上抽一下：30ms 入坡，再按指数衰减回正
      const wakeIn = 1 - Math.exp(-wakeEl / 30);
      out.body.dy += -3 * wakeIn * Math.exp(-wakeEl / 120);
    }

    if (state === 'typing') {
      // 身体轻微前后颠，周期约 600ms，幅度 0.8px
      out.body.dy += 0.8 * Math.sin((2 * Math.PI * t) / 600);
    }

    // 摸头：头下压 3px、眯眼，400ms 弹性回正；下压 / 眯眼走 petBlend 快滤
    const press = 3 * (1 - easeOutBack(S.petEnv)) * S.petBlend;
    out.head.dy += press;
    out.body.dy += 1 * (1 - S.petEnv) * S.petBlend;

    if (state === 'happy') {
      out.body.dy += -1.2 * Math.abs(Math.sin((2 * Math.PI * t) / 500));
    }

    // ---- 各动作的本帧形变（先乘动作包络再叠加到基础姿态）----
    let aHeadRot = 0;
    let aBodyRot = 0;
    let aBodySy = 1;
    let aLid = 0;
    let aSmile = 0;
    let aEyeX = 0;
    const p = actU;

    switch (act) {
      case 'lookL':
      case 'lookR': {
        // 头转 ±8°、眼珠 ±1；回正带约 8% 的过冲（easeOutBack）
        const dir = act === 'lookL' ? -1 : 1;
        let q;
        if (p < 0.2) q = easeInOut(p / 0.2);
        else if (p < 0.7) q = 1;
        else q = 1 - easeOutBack((p - 0.7) / 0.3);
        aHeadRot += dir * 8 * q;
        aEyeX += dir * 1 * q;
        break;
      }

      case 'stretch': {
        // 先压到 0.97 再弹到 1.05；头后仰；双臂外展由 IK 排程路负责
        let syC;
        if (p < 0.25) syC = 1 - 0.03 * (p / 0.25);
        else if (p < 0.55) syC = 0.97 + 0.08 * ((p - 0.25) / 0.3);
        else syC = 1.05 - 0.05 * ((p - 0.55) / 0.45);
        aBodySy = syC;
        aHeadRot -= 6;
        break;
      }

      case 'yawn': {
        // 头微仰、眼眯到 0.7、嘴张开（smile 取负值）
        aHeadRot -= 3;
        aLid = 0.7;
        aSmile = -0.6;
        break;
      }

      case 'divine': {
        // 掐指一算：头微低，眼半闭；手部抖动由 IK 排程路负责
        aHeadRot += 4;
        aLid = 0.45;
        break;
      }

      case 'beard': {
        // 抚须：头微低；手部上下抚须由 IK 排程路负责
        aHeadRot += 4;
        break;
      }

      case 'book': {
        // 翻书：头低 6°；双手交替由 IK 排程路负责
        aHeadRot += 6;
        break;
      }

      case 'bow': {
        // 抱拳：头低 10°；双手合拢由 IK 排程路负责
        aHeadRot += 10;
        break;
      }

      case 'sway': {
        // 身体左右各摆 3°，头反向补偿
        aBodyRot += 3 * Math.sin(2 * Math.PI * p);
        aHeadRot -= 2 * Math.sin(2 * Math.PI * p);
        break;
      }

      default:
        break;
    }

    out.body.rot += aBodyRot * actEnv;
    out.body.sy = 1 + breathAmp * b + (aBodySy - 1) * actEnv;
    out.head.rot += aHeadRot * actEnv;

    // ---- 眼睛：眨眼 / 动作眯眼 / 摸头眯眼 取最大值；视线加微颤 ----
    const blinkLid = updateBlink(dt, ctx);
    let lid = Math.max(blinkLid, aLid * actEnv);
    lid = Math.max(lid, 0.8 * (1 - 0.25 * S.petEnv) * S.petBlend);
    lid = Math.max(lid, S.asleepBlend); // 睡着常闭，随混合系数渐变

    const jitter = (seed * 2 - 1) * 0.03;
    out.eyes.gx = clamp(S.eyeX + aEyeX * actEnv + jitter, -1, 1);
    out.eyes.gy = clamp(S.eyeY + jitter * 0.6, -1, 1);
    out.eyes.lid = clamp01(lid);

    let smile = aSmile * actEnv;
    if (state === 'happy') smile += 0.8;
    if (pet) smile += 0.3;
    out.eyes.smile = clamp(smile, -1, 1);

    // ---- 胡须：滞后头部约 100ms、幅度 40%，做出拖后腿的飘须感 ----
    const kLag = smoothK(dt, 100);
    S.lagHeadRot += (out.head.rot - S.lagHeadRot) * kLag;
    S.lagHeadDx += (out.head.dx - S.lagHeadDx) * kLag;
    S.lagHeadDy += (out.head.dy - S.lagHeadDy) * kLag;
    out.beard.rot = 0.4 * S.lagHeadRot;
    out.beard.dx = 0.4 * S.lagHeadDx;
    out.beard.dy = 0.4 * S.lagHeadDy;

    // ---- 最终安全钳制：保证全部为有限数，杜绝 NaN / 越界 ----
    const parts = ['body', 'head', 'beard'];
    for (const k of parts) {
      const p = out[k];
      p.dx = clamp(p.dx, -20, 20);
      p.dy = clamp(p.dy, -20, 20);
      p.rot = clamp(p.rot, -20, 20);
      if ('sx' in p) p.sx = clamp(p.sx, 0.9, 1.1);
      if ('sy' in p) p.sy = clamp(p.sy, 0.9, 1.1);
    }
    out.eyes.lid = clamp01(out.eyes.lid);
    out.eyes.gx = clamp(out.eyes.gx, -1, 1);
    out.eyes.gy = clamp(out.eyes.gy, -1, 1);
    out.eyes.smile = clamp(out.eyes.smile, -1, 1);
    out.alpha.head = clamp01(out.alpha.head);
    out.alpha.beard = clamp01(out.alpha.beard);

    return out;
  }

  g.RIG_ANIM = { version: 1, sample: sample };
})(typeof window !== 'undefined' ? window : globalThis);
