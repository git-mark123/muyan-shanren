/*!
 * 木雁山人 · 桌面仙人 —— 手臂 / 落点 / 排程解算模块
 *
 * 输入：键盘几何、按键事件、鼠标状态、闲置动作；输出：两只手的关节角、手掌位置、
 * 手指状态，以及拂尘 / 书的跟随偏移。
 *
 * 坐标系约定（与 daoshi.js 渲染器一致）：
 *  - 虚拟舞台 660×480，左上原点，y 向下。
 *  - 键位 x/y 是键帽**中心**的舞台坐标；键帽宽高 w/h。
 *  - 键盘朝着仙人画，画面左半边对应主人右手。
 *  - 对外输出的 L / R 指**画面侧**（观众视角左 / 右），不是主人自身左右。
 *
 * 本模块纯函数式更新：无 DOM、无定时器、无 Date.now、无 Math.random；
 * 同一 ctx 必得同样结果（随机量一律从 ctx.seed 取）。
 */
(function (g) {
  'use strict';

  /* ============================ 常量 ============================ */

  const DEG = 180 / Math.PI;

  // 动作弧线阶段时长（毫秒）
  const PREP_MS = 45;          // 预备（anticipation）：抬腕 + 反退
  const TRAVEL_MIN = 110;      // 近距离移动时长
  const TRAVEL_MAX = 260;      // 跨键盘移动时长
  const TRAVEL_DIST = 260;     // 对应“跨键盘”的距离（px）
  const FOLLOW_MS = 130;       // 回弹 follow-through 时长

  // 弧线幅度
  const PREP_LIFT = 6.5;       // 预备抬腕高度 px
  const PREP_RETREAT = 2.6;    // 预备反退距离 px
  const FOLLOW_LIFT = 4;       // 回弹抬起高度 px
  const OVERSHOOT = 0.06;      // 回弹过冲比例
  const ARCH_RATIO = 0.28;     // 贝塞尔控制点抬高 = 距离 * 比例
  const ARCH_MAX = 30;         // 控制点抬高上限 px

  // 队列
  const QUEUE_MAX = 3;         // 每只手待办上限，超出丢最旧

  // 鼠标手跟随
  const MOUSE_TAU = 0.070;     // 跟随时间常数（秒）
  const MOUSE_PRESS_DROP = 2;  // 左键按下整体下压 px
  const WHEEL_ROCK = 3;        // 滚轮手腕前后搓幅 px
  const WHEEL_DECAY = 0.25;    // 滚轮冲量衰减（秒时间常数）

  // 袖口 / 道具滞后
  const WHISK_LAG = 0.100;     // 拂尘滞后秒
  const WHISK_AMP = 0.45;      // 拂尘跟随幅度
  const BOOK_LAG = 0.060;      // 书滞后秒
  const BOOK_AMP = 0.30;       // 书跟随幅度

  const ACT_ENV_MS = 350;      // 闲置动作进出包络时长
  const MAX_FRAME_MOVE = 39.5; // 相邻帧手部位移上限 px（数据卫生）

  /* ============================ 指法表 ============================ */
  // 标准盲打指法：先判定“主人自身”哪只手，再按 mirror 映射到画面侧。
  // 主人左手负责的主键列（含左侧修饰键 / F 区左半 / 数字行左半）。
  const OWNER_LEFT = new Set([
    'Escape', 'F1', 'F2', 'F3', 'F4', 'F5',
    'Backquote', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5',
    'Tab', 'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT',
    'CapsLock', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG',
    'ShiftLeft', 'KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB',
    'ControlLeft', 'AltLeft', 'MetaLeft',
    'ArrowLeft', 'Home', 'Insert',
  ]);

  // 修饰键：按下期间负责的手停在键上，直到松开。
  const MODIFIERS = new Set([
    'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
    'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'CapsLock', 'ContextMenu',
  ]);

  // 其余键默认归主人右手；Space 由当前哪只手更接近动态决定。

  /* ============================ 小工具 ============================ */

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
  const finite = (v, fb) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);

  // easeInOut（三次）：起步慢、中段快、收尾慢
  function easeInOut(u) {
    u = clamp(u, 0, 1);
    return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
  }
  function easeOut(u) {
    u = clamp(u, 0, 1);
    return 1 - (1 - u) * (1 - u);
  }

  // 角度差归一化到 [-180, 180)，避免 360° 跳变
  function angleDelta(from, to) {
    let d = (to - from) % 360;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    return d;
  }

  /* ============================ 内部状态 ============================ */

  let cfg = null;
  let hands = null;
  let actState = null;

  function freshHand() {
    return {
      active: null,          // 当前任务（任务对象见 makeTask）
      queue: [],             // 待办任务
      hand: { x: 0, y: 0 },  // 当前渲染手位
      prevUpper: 0,          // 上一帧上臂角（连续插值用）
      prevFore: 0,           // 上一帧前臂相对角
      mouse: { x: 0, y: 0, rot: 0, idx: 0, wheel: 0, wheelDir: 1 },
      trail: [],             // {t, x, y} 位置轨迹，供滞后采样
      actFade: 0,            // 闲置动作包络 0..1
      lastAim: { x: 0, y: 0 },
    };
  }

  function reset() {
    hands = { L: freshHand(), R: freshHand() };
    actState = { active: false, name: null, since: 0, cooldownUntil: 0 };
  }

  function configure(next) {
    cfg = Object.assign({
      upperLen: 90,
      foreLen: 95,
      handW: 34,
      handH: 40,
      shoulderL: { x: 300, y: 250 },
      shoulderR: { x: 360, y: 250 },
      restL: { x: 296, y: 280 },
      restR: { x: 364, y: 280 },
      mouse: { x: 430, y: 330 },
      mirror: true,
      mouseSide: 'R',        // 常驻鼠标的手（画面侧）
      anchors: null,         // 可选身体锚点 { beard, mouth, chest, book, up }
    }, next || {});
    reset();
    // 初始手位落在各自 rest / 鼠标，避免首帧从原点瞬移
    for (const side of ['L', 'R']) {
      const p = side === cfg.mouseSide ? cfg.mouse : (side === 'L' ? cfg.restL : cfg.restR);
      hands[side].hand.x = p.x; hands[side].hand.y = p.y;
      hands[side].mouse.x = cfg.mouse.x; hands[side].mouse.y = cfg.mouse.y;
    }
  }

  /* ============================ 分工判定 ============================ */

  // 主人自身左右 → 画面侧镜像映射
  function toCanvasSide(ownerSide, mirror) {
    if (!mirror) return ownerSide;
    return ownerSide === 'L' ? 'R' : 'L';
  }

  // 判定一个键归哪只画面手；space 按当前双手位置就近。
  function classify(code, keys, handL, handR) {
    if (code === 'Space') {
      const k = keys.find((x) => x.code === code);
      const cx = k ? k.x : (handL.x + handR.x) / 2;
      return dist(cx, 0, handL.x, 0) <= dist(cx, 0, handR.x, 0) ? 'L' : 'R';
    }
    const owner = OWNER_LEFT.has(code) ? 'L' : 'R';
    return toCanvasSide(owner, cfg.mirror);
  }

  function isModifier(code) {
    return MODIFIERS.has(code);
  }

  /* ============================ 任务对象 ============================ */

  function makeTask(code, key, side, t) {
    // 落点：键中心向观众方向（y+）偏移约 0.18h，保证手掌盖住键帽而不是悬空
    return {
      code,
      key,
      side,
      modifier: isModifier(code),
      target: { x: key.x, y: key.y + key.h * 0.18 },
      start: { x: 0, y: 0 },
      dist: 0,
      travelMs: TRAVEL_MIN,
      phase: 'prep',
      phaseAt: t,
      released: false,
      pressed: false,
      followFrom: null,
      over: false,
    };
  }

  // 从队列里挑离当前手位最近的待办（就近取键，不做 FIFO）
  function pickNearest(queue, h) {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < queue.length; i += 1) {
      const d = dist(h.hand.x, h.hand.y, queue[i].target.x, queue[i].target.y);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best >= 0 ? queue.splice(best, 1)[0] : null;
  }

  /* ============================ 闲置动作目标 ============================ */

  function bodyCenter() {
    return {
      x: (cfg.shoulderL.x + cfg.shoulderR.x) / 2,
      y: (cfg.shoulderL.y + cfg.shoulderR.y) / 2,
    };
  }

  // 某只手在闲置动作里应到达的锚点；返回 null 表示这只手不动（回 rest）
  function actTarget(name, side, u) {
    const c = bodyCenter();
    const A = cfg.anchors || {};
    switch (name) {
      case 'beard': // 抚须：手到胡须位置，小幅上下 2~3 次
        if (side === cfg.mouseSide) {
          return {
            x: A.beard ? A.beard.x : c.x,
            y: (A.beard ? A.beard.y : c.y - 22) + Math.sin(u * Math.PI * 2 * 2.5) * 2.5,
          };
        }
        return null;
      case 'book': // 翻书：双手交替到书的位置
        return {
          x: A.book ? A.book.x : c.x + 40,
          y: (A.book ? A.book.y : c.y + 10) + (side === cfg.mouseSide ? 0 : Math.sin(u * Math.PI * 2) * 2),
        };
      case 'bow': // 作揖：双手在胸前合拢
        return {
          x: c.x + (side === 'L' ? -6 : 6),
          y: A.chest ? A.chest.y : c.y + 14,
        };
      case 'stretch': // 伸懒腰：双臂上举
        return {
          x: c.x + (side === 'L' ? -38 : 38),
          y: A.up ? A.up.y : c.y - 72,
        };
      case 'yawn': // 打哈欠：一只手到嘴部
        if (side === cfg.mouseSide) {
          return { x: A.mouth ? A.mouth.x : c.x, y: A.mouth ? A.mouth.y : c.y - 38 };
        }
        return null;
      case 'divine': // 掐指：另一只手掌心向上，3 下小幅抖动
        if (side !== cfg.mouseSide) {
          return {
            x: c.x - 10,
            y: c.y + 8 + Math.sin(u * Math.PI * 2 * 3) * 2,
          };
        }
        return null;
      case 'lookL':
      case 'lookR':
      case 'sway':
      default:
        return null;
    }
  }

  /* ============================ 鼠标手跟随 ============================ */

  function mouseAim(h, ctx, side) {
    const m = ctx.mouse || cfg.mouse;
    const target = { x: finite(m.x, cfg.mouse.x), y: finite(m.y, cfg.mouse.y) };
    const dt = Math.max(1e-3, finite(ctx.dt, 0.016));
    const k = 1 - Math.exp(-dt / MOUSE_TAU);

    // 带惯性跟随；允许轻微过冲：叠加一点速度前馈
    const leadX = (target.x - h.mouse.x) * 0.18;
    const leadY = (target.y - h.mouse.y) * 0.18;
    h.mouse.x += (target.x + leadX - h.mouse.x) * k;
    h.mouse.y += (target.y + leadY - h.mouse.y) * k;

    // 滚轮冲量：搓一下手腕前后摇，随后指数衰减
    const wheel = finite(m.wheel, 0);
    if (wheel !== 0) h.mouse.wheel = clamp(h.mouse.wheel + wheel * WHEEL_ROCK, -WHEEL_ROCK, WHEEL_ROCK);
    h.mouse.wheel *= Math.exp(-dt / WHEEL_DECAY);
    h.mouse.wheelDir = h.mouse.wheel >= 0 ? 1 : -1;

    // 左键按下：idx 拉满，手整体下压 2px
    const left = !!(m.left || m.active);
    h.mouse.idx = left ? 1 : 0;

    // 手腕随移动方向微倾
    const vx = h.mouse.x - h.hand.x;
    h.mouse.rot = clamp(vx * 0.12, -10, 10);

    return {
      x: h.mouse.x,
      y: h.mouse.y + h.mouse.wheel + (left ? MOUSE_PRESS_DROP : 0),
    };
  }

  /* ============================ 任务阶段解算 ============================ */

  // 二次贝塞尔插值
  function quad(p0, c, p1, u) {
    const a = (1 - u) * (1 - u);
    const b = 2 * (1 - u) * u;
    const d = u * u;
    return {
      x: a * p0.x + b * c.x + d * p1.x,
      y: a * p0.y + b * c.y + d * p1.y,
    };
  }

  // 计算当前任务在 t 时刻的手位；返回 { x, y, idx, state }
  function taskPose(task, h, ctx, side, t, restPoint) {
    const dtMs = Math.max(1, finite(ctx.dt, 0.016) * 1000);

    if (task.phase === 'prep') {
      const p = clamp((t - task.phaseAt) / PREP_MS, 0, 1);
      const lift = PREP_LIFT * easeOut(p);
      const retreat = PREP_RETREAT * p;
      let dx = task.target.x - task.start.x;
      let dy = task.target.y - task.start.y;
      const d = Math.hypot(dx, dy);
      if (d > 1e-3) { dx /= d; dy /= d; } else { dx = 0; dy = 1; }
      return {
        x: task.start.x - dx * retreat,
        y: task.start.y - dy * retreat - lift,
        idx: 0,
        state: 'travel',
      };
    }

    if (task.phase === 'travel') {
      const p = clamp((t - task.phaseAt) / task.travelMs, 0, 1);
      const u = easeInOut(p);
      const midX = (task.start.x + task.target.x) / 2;
      const midY = (task.start.y + task.target.y) / 2;
      const lift = Math.min(ARCH_MAX, task.dist * ARCH_RATIO);
      const c = { x: midX, y: midY - lift };
      const pos = quad(task.start, c, task.target, u);
      // 落键前食指逐步压下
      const idx = clamp((p - 0.55) / 0.35, 0, 1);
      return { x: pos.x, y: pos.y, idx, state: 'travel' };
    }

    if (task.phase === 'hold') {
      task.pressed = true;
      return { x: task.target.x, y: task.target.y, idx: 1, state: 'press' };
    }

    // follow-through：抬 4px 再回位，带 6% 过冲
    const p = clamp((t - task.phaseAt) / FOLLOW_MS, 0, 1);
    const from = task.followFrom || task.target;
    const back = restPoint;
    const q = easeInOut(p);
    const over = OVERSHOOT * Math.sin(p * Math.PI);
    const lift = FOLLOW_LIFT * Math.sin(p * Math.PI);
    return {
      x: from.x + (back.x - from.x) * (q + over),
      y: from.y + (back.y - from.y) * (q + over) - lift,
      idx: 1 - easeOut(p),
      state: 'hover',
    };
  }

  /* ============================ 二骨解析 IK ============================ */

  function solveIK(side, target) {
    const S = side === 'L' ? cfg.shoulderL : cfg.shoulderR;
    const a = finite(cfg.upperLen, 90);
    const b = finite(cfg.foreLen, 95);
    const bodyCx = (cfg.shoulderL.x + cfg.shoulderR.x) / 2;

    let dx = finite(target.x, S.x) - S.x;
    let dy = finite(target.y, S.y) - S.y;
    let d = Math.hypot(dx, dy);
    if (!Number.isFinite(d) || d < 1e-3) { dx = 0; dy = a + b; d = a + b; }

    // 目标超出可达范围：收缩到可达边界，不报错、不 NaN
    const maxD = a + b;
    if (d > maxD) {
      dx *= maxD / d; dy *= maxD / d; d = maxD;
    }

    const theta = Math.atan2(dx, dy);               // 上臂相对竖直向下的角
    const cosA = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
    const A = Math.acos(cosA);

    // 肘部极向量朝外下方：画面左手肘朝左外，右手肘朝右外
    const outwardLeft = side === 'L';
    let beta = theta - A;
    let elbowX = S.x + a * Math.sin(beta);
    if (outwardLeft ? elbowX > S.x : elbowX < S.x) beta = theta + A;

    const ex = S.x + a * Math.sin(beta);
    const ey = S.y + a * Math.cos(beta);
    const gamma = Math.atan2(target.x - ex, target.y - ey); // 前臂绝对角

    let upper = beta * DEG;
    let fore = (gamma - beta) * DEG;

    // 角度连续：相对上一帧做最小旋转插值，避免 360° 跳变
    const h = hands[side];
    upper = h.prevUpper + angleDelta(h.prevUpper, upper);
    fore = h.prevFore + angleDelta(h.prevFore, fore);

    h.prevUpper = upper;
    h.prevFore = fore;

    return {
      upper,
      fore,
      hand: { x: S.x + dx, y: S.y + dy },
      rot: gamma * DEG,
    };
  }

  /* ============================ 事件入队 ============================ */

  function ingestEvents(ctx) {
    const evs = ctx.events || [];
    let typingInterrupt = false;

    for (const ev of evs) {
      if (!ev || !ev.code) continue;
      const key = (ctx.keys || []).find((k) => k.code === ev.code);
      if (!key) continue;

      if (ev.down) {
        typingInterrupt = true;
        const side = classify(ev.code, ctx.keys, hands.L.hand, hands.R.hand);
        const h = hands[side];
        // 已在活动或队列里的同键不重复入队
        const dup = (h.active && h.active.code === ev.code)
          || h.queue.some((q) => q.code === ev.code);
        if (dup) continue;
        h.queue.push(makeTask(ev.code, key, side, finite(ev.t, ctx.t)));
        // 队列上限 3：超出丢最旧（打字太快手追不上是正常现象）
        while (h.queue.length > QUEUE_MAX) h.queue.shift();
      } else {
        // 松开：标记对应任务已释放（活动中或待办中）
        for (const h of [hands.L, hands.R]) {
          if (h.active && h.active.code === ev.code) h.active.released = true;
          const qi = h.queue.findIndex((q) => q.code === ev.code);
          if (qi >= 0) h.queue.splice(qi, 1);
        }
      }
    }

    if (typingInterrupt) {
      actState.active = false;
      actState.cooldownUntil = finite(ctx.t, 0) + 600; // 打字优先：打断后冷却 600ms 再恢复闲置动作
    }
  }

  /* ============================ 单只手更新 ============================ */

  function restPoint(side) {
    return side === cfg.mouseSide ? cfg.mouse : (side === 'L' ? cfg.restL : cfg.restR);
  }

  function updateHand(side, ctx, t) {
    const h = hands[side];
    const asleep = !!ctx.asleep;

    // ---- 闲置动作包络 ----
    let actOn = false;
    if (!asleep && actState.active && ctx.act && ctx.act.name) {
      actOn = true;
    }
    const envTarget = actOn ? 1 : 0;
    const envK = 1 - Math.exp(-(finite(ctx.dt, 0.016) * 1000) / ACT_ENV_MS);
    h.actFade += (envTarget - h.actFade) * envK;

    // ---- 确定本帧目标 ----
    let aim = restPoint(side);
    if (side === cfg.mouseSide && !h.active) aim = mouseAim(h, ctx, side);

    // 闲置动作锚点与 rest 做包络混合
    if (h.actFade > 0.01) {
      const anchor = actOn ? actTarget(ctx.act.name, side, clamp((t - actState.since) / 1600, 0, 1)) : null;
      if (anchor) {
        aim = {
          x: lerp(aim.x, anchor.x, h.actFade),
          y: lerp(aim.y, anchor.y, h.actFade),
        };
      }
    }

    // ---- 推进活动任务 ----
    if (!h.active && h.queue.length) {
      const task = pickNearest(h.queue, h);
      task.start = { x: h.hand.x, y: h.hand.y };
      task.dist = dist(h.hand.x, h.hand.y, task.target.x, task.target.y);
      task.travelMs = clamp(
        TRAVEL_MIN + (task.dist / TRAVEL_DIST) * (TRAVEL_MAX - TRAVEL_MIN),
        TRAVEL_MIN, TRAVEL_MAX,
      );
      h.active = task;
    }

    let pose;
    if (h.active) {
      const task = h.active;

      // 阶段推进
      if (task.phase === 'prep' && t - task.phaseAt >= PREP_MS) {
        task.phase = 'travel'; task.phaseAt = t;
      } else if (task.phase === 'travel' && t - task.phaseAt >= task.travelMs) {
        if (task.released) { task.phase = 'follow'; task.phaseAt = t; task.followFrom = task.target; }
        else { task.phase = 'hold'; task.phaseAt = t; }
      } else if (task.phase === 'hold' && task.released) {
        task.phase = 'follow'; task.phaseAt = t; task.followFrom = task.target;
      } else if (task.phase === 'follow' && t - task.phaseAt >= FOLLOW_MS) {
        task.over = true;
      }

      if (task.over) {
        h.active = null;
        pose = { x: aim.x, y: aim.y, idx: 0, state: 'rest' };
      } else {
        pose = taskPose(task, h, ctx, side, t, aim);
      }
    } else {
      // 无任务：回 rest / 鼠标；叠加呼吸级微动
      const seed = finite(ctx.seed, 0.5);
      const breath = Math.sin(t / 900 + seed * 6.283) * 1.1;
      pose = {
        x: aim.x,
        y: aim.y + breath,
        idx: h.mouse.idx,
        state: side === cfg.mouseSide && h.mouse.idx > 0 ? 'press' : 'rest',
      };
    }

    // ---- 数据卫生：相邻帧位移限幅 ----
    let nx = finite(pose.x, h.hand.x);
    let ny = finite(pose.y, h.hand.y);
    const moved = dist(h.hand.x, h.hand.y, nx, ny);
    if (moved > MAX_FRAME_MOVE) {
      const k = MAX_FRAME_MOVE / moved;
      nx = h.hand.x + (nx - h.hand.x) * k;
      ny = h.hand.y + (ny - h.hand.y) * k;
    }
    h.hand.x = nx;
    h.hand.y = ny;

    // ---- IK 解关节角 ----
    const ik = solveIK(side, h.hand);
    const idx = clamp(finite(pose.idx, 0), 0, 1);

    // 手腕姿态角：前臂方向 + 鼠标移动倾斜
    const rot = clamp(ik.rot + (side === cfg.mouseSide ? h.mouse.rot : 0), -60, 60);

    // 轨迹采样（供拂尘 / 书滞后）
    h.trail.push({ t, x: h.hand.x, y: h.hand.y });
    const trailMax = Math.max(WHISK_LAG, BOOK_LAG) + 0.25;
    while (h.trail.length > 2 && t - h.trail[0].t > trailMax * 1000) h.trail.shift();

    return {
      upper: ik.upper,
      fore: ik.fore,
      hand: {
        x: h.hand.x,
        y: h.hand.y,
        rot,
        state: asleep ? 'rest' : pose.state,
        idx,
        thumb: idx * 0.55,
      },
      _active: h.active,
    };
  }

  /* ============================ 滞后采样 ============================ */

  function sampleTrail(h, lagMs) {
    const targetT = lastFrameT - lagMs;
    const tr = h.trail;
    if (!tr.length) return { x: h.hand.x, y: h.hand.y };
    let best = tr[0];
    let bestD = Infinity;
    for (const p of tr) {
      const d = Math.abs(p.t - targetT);
      if (d < bestD) { bestD = d; best = p; }
    }
    return best;
  }

  let lastFrameT = 0;

  function lagProp(h, lagMs, amp) {
    const rest = restPoint(h === hands.L ? 'L' : 'R');
    const p = sampleTrail(h, lagMs);
    const prev = sampleTrail(h, lagMs + 16);
    const vx = (p.x - prev.x) / 0.016;
    const vy = (p.y - prev.y) / 0.016;
    return {
      dx: amp * (p.x - rest.x),
      dy: amp * (p.y - rest.y),
      rot: clamp(vx * 0.015, -10, 10),
      vy,
    };
  }

  /* ============================ 对外接口 ============================ */

  function update(ctx) {
    ctx = ctx || {};
    if (!cfg) configure({});
    const t = finite(ctx.t, 0);
    lastFrameT = t;

    // 闲置动作生命周期：进入 / 被打断（冷却期内不重新进入）
    if (ctx.act && ctx.act.name && !actState.active && t > actState.cooldownUntil) {
      actState.active = true;
      actState.name = ctx.act.name;
      actState.since = t;
    } else if (ctx.act && ctx.act.name) {
      actState.name = ctx.act.name;
    } else {
      actState.active = false;
    }

    ingestEvents(ctx);

    const L = updateHand('L', ctx, t);
    const R = updateHand('R', ctx, t);

    // 书跟随右手（鼠标手），拂尘跟随左手
    const book = lagProp(hands[cfg.mouseSide], BOOK_LAG * 1000, BOOK_AMP);
    const whisk = lagProp(hands[cfg.mouseSide === 'R' ? 'L' : 'R'], WHISK_LAG * 1000, WHISK_AMP);

    const out = {
      L: { upper: L.upper, fore: L.fore, hand: L.hand },
      R: { upper: R.upper, fore: R.fore, hand: R.hand },
      book: { dx: book.dx, dy: book.dy, rot: book.rot },
      whisk: { dx: whisk.dx, dy: whisk.dy, rot: whisk.rot },
      debug: {
        pressed: { L: L._active ? L._active.code : null, R: R._active ? R._active.code : null },
        targets: {
          L: { x: hands.L.hand.x, y: hands.L.hand.y },
          R: { x: hands.R.hand.x, y: hands.R.hand.y },
        },
        queue: { L: hands.L.queue.length, R: hands.R.queue.length },
      },
    };

    // 最终数据卫生：任何非有限值回退到安全值
    sanitize(out);
    return out;
  }

  function sanitize(out) {
    const fb = { x: 0, y: 0 };
    for (const side of ['L', 'R']) {
      const h = out[side];
      h.upper = finite(h.upper, 0);
      h.fore = finite(h.fore, 0);
      h.hand.x = finite(h.hand.x, fb.x);
      h.hand.y = finite(h.hand.y, fb.y);
      h.hand.rot = finite(h.hand.rot, 0);
      h.hand.state = ['rest', 'travel', 'press', 'hover'].includes(h.hand.state) ? h.hand.state : 'rest';
      h.hand.idx = clamp(finite(h.hand.idx, 0), 0, 1);
      h.hand.thumb = clamp(finite(h.hand.thumb, 0), 0, 1);
    }
    for (const prop of ['book', 'whisk']) {
      out[prop].dx = finite(out[prop].dx, 0);
      out[prop].dy = finite(out[prop].dy, 0);
      out[prop].rot = finite(out[prop].rot, 0);
    }
  }

  g.RIG_ARMS = { version: 1, configure, reset, update };
})(typeof window !== 'undefined' ? window : globalThis);
