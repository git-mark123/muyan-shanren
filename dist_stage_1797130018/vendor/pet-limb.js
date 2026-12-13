/*!
 * 木雁山人 · 桌面仙人 —— 3D 手臂管体 + 触键调度（pet-limb）
 *
 * 按本项目 3D 建模约定实现二段臂（肩→肘→腕）+ 双香肠管（袖管 / 前臂）。
 *
 * 职责：
 *   1) 每只手的目标点求解：敲键 / 搭鼠标 / 空闲回位 / 闲置动作；
 *   2) 二段臂肘部位置解算（二骨 IK，极向量朝外下），写进 joints；
 *   3) 香肠管画出上臂袖管与前臂（袖口比前臂粗，肘处留重叠余量），末端放 nodes.hand；
 *   4) 手掌压键瞬间姿态：指尖下压、掌心朝下略内旋。
 *
 * 坐标系：Three.js 右手系，y 向上；肩点 (±0.6, 1.55, 0.15)，键帽顶面 KEY_TOP=0.2。
 * L / R 指**画面侧**（观众视角左 / 右）；键盘朝向仙人，主人左手落在画面 R。
 *
 * 本模块不访问 DOM、不自计时（无 setInterval / Date.now）、不依赖 Math.random；
 * 同一 state 序列必得同样结果。
 */
(function (g) {
  'use strict';

  /* ============================ 常量 ============================ */

  const RISE = 30;            // 抬起阶段 ms（RISE=30）
  const FALL = 46;            // 落下阶段 ms（FALL=46）
  const STRIKE = RISE + FALL; // 一次触键总时长 76ms
  const QUEUE_MAX = 3;        // 每只手待办上限，超出丢最旧
  const MAX_STEP = 0.35;      // 相邻帧腕部位移上限（世界单位，数据卫生）
  const MOUSE_TAU = 16;       // 鼠标跟随时间常数（ease(16)）
  const ACT_ENV = 350;        // 闲置动作进出包络 ms
  const ACT_COOLDOWN = 600;   // 打字打断后恢复闲置动作的冷却 ms

  /* ============================ 小工具 ============================ */

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const clamp01 = (v) => clamp(v, 0, 1);
  const lerp = (a, b, t) => a + (b - a) * t;
  const mix = lerp;
  const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
  const finite = (v, fb) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
  const dist3 = (ax, ay, az, bx, by, bz) => Math.hypot(bx - ax, by - ay, bz - az);
  const easeK = (rate, dt) => 1 - Math.exp(-rate * Math.max(1e-3, dt));

  /* ============================ 指法表 ============================ */
  // 标准盲打指法：先判主人自身左右，再按 mirror 映射到画面侧。
  // 主人左手主键列（含左侧修饰键 / F 区左半 / 数字行左半）。
  const OWNER_LEFT = new Set([
    'Escape', 'F1', 'F2', 'F3', 'F4', 'F5',
    'Backquote', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5',
    'Tab', 'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT',
    'CapsLock', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG',
    'ShiftLeft', 'KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB',
    'ControlLeft', 'AltLeft', 'MetaLeft',
    'ArrowLeft', 'Home', 'Insert',
  ]);

  const MODIFIERS = new Set([
    'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
    'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'CapsLock', 'ContextMenu',
  ]);

  /* ============================ 香肠管几何 ============================ */
  // 沿二次贝塞尔曲线扫掠一圈环带，半径沿曲线可变、末端圆头。
  // 香肠管 shapeSausage / makeSausage，段数/边数按桌宠性能下调。
  const SEG = 20, SIDES = 10, CAP = 4, RINGS = SEG + 1 + CAP;

  function makeSausage(THREE, mat, order) {
    const geo = new THREE.BufferGeometry();
    const index = [];
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RINGS * SIDES * 3), 3));
    for (let r = 0; r < RINGS - 1; r++) {
      for (let k = 0; k < SIDES; k++) {
        const a = r * SIDES + k, b = r * SIDES + (k + 1) % SIDES, c = a + SIDES, d = b + SIDES;
        index.push(a, b, c, b, d, c);
      }
    }
    geo.setIndex(index);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = order || 0;
    return mesh;
  }

  // 曲线采样（不依赖 THREE 内部类时的兜底实现）
  function quadPoint(v0, v1, v2, t, out) {
    const a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, d = t * t;
    out.x = a * v0.x + b * v1.x + d * v2.x;
    out.y = a * v0.y + b * v1.y + d * v2.y;
    out.z = a * v0.z + b * v1.z + d * v2.z;
    return out;
  }
  function quadTangent(v0, v1, v2, t, out) {
    out.x = 2 * (1 - t) * (v1.x - v0.x) + 2 * t * (v2.x - v1.x);
    out.y = 2 * (1 - t) * (v1.y - v0.y) + 2 * t * (v2.y - v1.y);
    out.z = 2 * (1 - t) * (v1.z - v0.z) + 2 * t * (v2.z - v1.z);
    const l = Math.hypot(out.x, out.y, out.z) || 1;
    out.x /= l; out.y /= l; out.z /= l;
    return out;
  }

  function shapeSausage(THREE, mesh, v0, v1, v2, radiusFn) {
    const pos = mesh.geometry.attributes.position;
    const ref = { x: 1, y: 0, z: 0 };
    const sP = { x: 0, y: 0, z: 0 }, sT = { x: 0, y: 0, z: 0 };
    const sN = { x: 0, y: 0, z: 0 }, sB = { x: 0, y: 0, z: 0 };
    let endR = 0, n = 0;
    for (let r = 0; r < RINGS; r++) {
      let rad;
      if (r <= SEG) {
        const t = r / SEG;
        quadPoint(v0, v1, v2, t, sP);
        quadTangent(v0, v1, v2, t, sT);
        rad = radiusFn(t);
        if (r === SEG) endR = rad;
      } else {
        const a = ((r - SEG) / CAP) * Math.PI / 2;
        quadPoint(v0, v1, v2, 1, sP);
        quadTangent(v0, v1, v2, 1, sT);
        sP.x += sT.x * endR * Math.sin(a);
        sP.y += sT.y * endR * Math.sin(a);
        sP.z += sT.z * endR * Math.sin(a);
        rad = endR * Math.cos(a);
      }
      // 法向：ref 在切向上的投影剔除
      let nx = ref.x - sT.x * (ref.x * sT.x + ref.y * sT.y + ref.z * sT.z);
      let ny = ref.y - sT.y * (ref.x * sT.x + ref.y * sT.y + ref.z * sT.z);
      let nz = ref.z - sT.z * (ref.x * sT.x + ref.y * sT.y + ref.z * sT.z);
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      sN.x = nx; sN.y = ny; sN.z = nz;
      sB.x = sT.y * sN.z - sT.z * sN.y;
      sB.y = sT.z * sN.x - sT.x * sN.z;
      sB.z = sT.x * sN.y - sT.y * sN.x;
      for (let k = 0; k < SIDES; k++) {
        const a = (k / SIDES) * Math.PI * 2;
        const c = Math.cos(a) * rad, d = Math.sin(a) * rad;
        pos.setXYZ(n, sP.x + sN.x * c + sB.x * d, sP.y + sN.y * c + sB.y * d, sP.z + sN.z * c + sB.z * d);
        n++;
      }
    }
    pos.needsUpdate = true;
    void THREE;
  }

  /* ============================ 二骨 IK ============================ */

  // 给定肩 S、腕 W、上臂 a、前臂 b，解肘；极向量朝外下方。
  // 目标不可达时把腕收缩到可达边界，不报错、不 NaN、不翻折。
  function solveElbow(S, W, a, b, side) {
    let vx = W.x - S.x, vy = W.y - S.y, vz = W.z - S.z;
    let d = Math.hypot(vx, vy, vz);
    if (!Number.isFinite(d) || d < 1e-3) { vx = 0; vy = 1; vz = 0; d = a + b; }
    const maxD = a + b;
    if (d > maxD) { vx *= maxD / d; vy *= maxD / d; vz *= maxD / d; d = maxD; }

    const dx = vx / d, dy = vy / d, dz = vz / d;
    const cosA = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
    const A = Math.acos(cosA);

    // 外向向量：画面左手肘朝左外，右手肘朝右外，略偏前下
    const out = side === 'L' ? { x: -1, y: 0.15, z: 0.25 } : { x: 1, y: 0.15, z: 0.25 };
    let nx = out.x - dx * (out.x * dx + out.y * dy + out.z * dz);
    let ny = out.y - dy * (out.x * dx + out.y * dy + out.z * dz);
    let nz = out.z - dz * (out.x * dx + out.y * dy + out.z * dz);
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-3) { nx = 0; ny = 1; nz = 0; } else { nx /= nl; ny /= nl; nz /= nl; }

    const sinA = Math.sin(A);
    const ex1 = S.x + a * (dx * cosA + nx * sinA);
    const ey1 = S.y + a * (dy * cosA + ny * sinA);
    const ez1 = S.z + a * (dz * cosA + nz * sinA);
    const ex2 = S.x + a * (dx * cosA - nx * sinA);
    const ey2 = S.y + a * (dy * cosA - ny * sinA);
    const ez2 = S.z + a * (dz * cosA - nz * sinA);

    // 选更低、更靠外的那一侧，避免手臂翻折到躯干内侧
    const o1 = ey1 + (side === 'L' ? -ex1 : ex1) * 0.5;
    const o2 = ey2 + (side === 'L' ? -ex2 : ex2) * 0.5;
    const pick = o1 <= o2 ? { x: ex1, y: ey1, z: ez1 } : { x: ex2, y: ey2, z: ez2 };

    return { elbow: pick, wrist: { x: S.x + vx, y: S.y + vy, z: S.z + vz } };
  }

  /* ============================ 模块工厂 ============================ */

  function create(THREE, opts) {
    opts = opts || {};
    const M = Object.assign({
      upperLen: 0.9,
      foreLen: 0.9,
      palmR: 0.13,
      keyTop: 0.2,
      deskY: 0.35,
      mirror: true,
      mouseSide: 'L', // 画面侧；默认 MOUSE_PAW='L'（主人右手落画面左）
      shoulderL: { x: -0.6, y: 1.55, z: 0.15 },
      shoulderR: { x: 0.6, y: 1.55, z: 0.15 },
      restL: { x: -0.5, y: 0.35, z: 0.9 },
      restR: { x: 0.5, y: 0.35, z: 0.9 },
      mouse: { x: 0.95, y: 0.3, z: 1.1 },
      anchors: null,
    }, opts.metrics || {});

    const joints = opts.joints || { L: {}, R: {} };
    const nodes = opts.nodes || {};
    const onLand = typeof opts.onLand === 'function' ? opts.onLand : null;

    // ---- 每只手的内部状态 ----
    const paws = {};
    for (const side of ['L', 'R']) {
      const rest = side === 'L' ? M.restL : M.restR;
      paws[side] = {
        side,
        pos: { x: rest.x, y: rest.y, z: rest.z },
        from: { x: rest.x, y: rest.y, z: rest.z },
        to: { x: rest.x, y: rest.y, z: rest.z },
        tapAt: -1e9,
        landed: true,
        held: 0,
        mode: 'rest',
        active: null,
        queue: [],
        mousePos: { x: M.mouse.x, y: M.mouse.y, z: M.mouse.z },
        idx: 0,
        thumb: 0,
        palmRot: 0,
        wheel: 0,
        wheelDir: 1,
        actFade: 0,
        elbow: { x: 0, y: 0, z: 0 },
      };
    }

    // ---- 香肠管网格（有 THREE 才建；纯数值自检时跳过） ----
    const meshes = { L: null, R: null };
    let materials = opts.materials || {};
    if (THREE && opts.scene) {
      const fallback = (color) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
      materials = {
        sleeve: materials.sleeve || fallback(0xe8e4d8),
        cuff: materials.cuff || fallback(0xcfc9b8),
        fore: materials.fore || fallback(0xddd8c8),
        palm: materials.palm || fallback(0xf3ead9),
      };
      for (const side of ['L', 'R']) {
        const upper = makeSausage(THREE, materials.sleeve, 1);
        const fore = makeSausage(THREE, materials.fore, 2);
        opts.scene.add(upper, fore);
        meshes[side] = { upper, fore };
        if (!nodes[side]) {
          nodes[side] = THREE.Group ? new THREE.Group() : { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } };
          opts.scene.add(nodes[side]);
        }
      }
    }

    // ---- 闲置动作生命周期 ----
    const act = { active: false, name: null, since: 0, cooldownUntil: 0 };

    /* ---------- 分工判定 ---------- */
    function classify(code, keys) {
      if (code === 'Space') {
        const k = keys.find((x) => x.code === code);
        const cx = k ? k.x : 0;
        const cz = k ? k.z : 1;
        const dL = dist3(cx, 0, cz, paws.L.pos.x, 0, paws.L.pos.z);
        const dR = dist3(cx, 0, cz, paws.R.pos.x, 0, paws.R.pos.z);
        return dL <= dR ? 'L' : 'R';
      }
      const owner = OWNER_LEFT.has(code) ? 'L' : 'R';
      if (!M.mirror) return owner;
      return owner === 'L' ? 'R' : 'L';
    }

    /* ---------- 目标点求解 ---------- */
    function bodyCenter() {
      return {
        x: (M.shoulderL.x + M.shoulderR.x) / 2,
        y: (M.shoulderL.y + M.shoulderR.y) / 2,
        z: (M.shoulderL.z + M.shoulderR.z) / 2,
      };
    }

    function anchorFor(name, side, u) {
      const c = bodyCenter();
      const A = M.anchors || {};
      switch (name) {
        case 'beard': // 抚须：鼠标手到胡须，小幅上下 2~3 次
          if (side === M.mouseSide) {
            return {
              x: A.beard ? A.beard.x : c.x,
              y: (A.beard ? A.beard.y : c.y - 0.35) + Math.sin(u * Math.PI * 2 * 2.5) * 0.025,
              z: A.beard ? A.beard.z : c.z + 0.25,
            };
          }
          return null;
        case 'book': // 翻书：双手到书的位置
          return {
            x: A.book ? A.book.x : c.x + 0.22,
            y: (A.book ? A.book.y : c.y - 0.12) + (side === M.mouseSide ? 0 : Math.sin(u * Math.PI * 2) * 0.02),
            z: A.book ? A.book.z : 0.5,
          };
        case 'bow': // 抱拳：双手胸前合拢
          return {
            x: c.x + (side === 'L' ? -0.05 : 0.05),
            y: A.chest ? A.chest.y : c.y - 0.18,
            z: A.chest ? A.chest.z : 0.4,
          };
        case 'stretch': // 伸懒腰：双臂上举
          return {
            x: c.x + (side === 'L' ? -0.3 : 0.3),
            y: A.up ? A.up.y : c.y + 0.5,
            z: A.up ? A.up.z : 0.45,
          };
        case 'yawn': // 打哈欠：一只手到嘴部
          if (side === M.mouseSide) {
            return { x: A.mouth ? A.mouth.x : c.x, y: A.mouth ? A.mouth.y : c.y - 0.3, z: A.mouth ? A.mouth.z : 0.5 };
          }
          return null;
        case 'divine': // 掐指：另一只手掌心向上，3 下小幅抖动
          if (side !== M.mouseSide) {
            return {
              x: c.x - 0.12,
              y: c.y - 0.08 + Math.sin(u * Math.PI * 2 * 3) * 0.02,
              z: 0.55,
            };
          }
          return null;
        default:
          return null;
      }
    }

    function restPoint(side) {
      return side === 'L' ? M.restL : M.restR;
    }

    // 鼠标目标点：左键下沉 0.05，手腕前伸 0.02
    function mouseGoal(state) {
      const m = state.mouse || M.mouse;
      return {
        x: finite(m.x, M.mouse.x),
        y: finite(m.y, M.mouse.y) - ((m.left || m.active) ? 0.05 : 0),
        z: finite(m.z, M.mouse.z) + 0.02,
      };
    }

    /* ---------- 事件入队 ---------- */
    function ingestEvents(state, t) {
      let typing = false;
      for (const ev of state.events || []) {
        if (!ev || !ev.code) continue;
        const key = (state.keys || []).find((k) => k.code === ev.code);
        if (!key) continue;
        if (ev.down) {
          typing = true;
          const side = classify(ev.code, state.keys);
          const p = paws[side];
          const dup = (p.active && p.active.code === ev.code) || p.queue.some((q) => q.code === ev.code);
          if (dup) continue;
          p.queue.push({
            code: ev.code,
            key,
            released: false,
            held: 1,
            to: { x: key.x, y: M.keyTop + 0.09, z: key.z },
            from: { x: p.pos.x, y: p.pos.y, z: p.pos.z },
            tapAt: t,
          });
          while (p.queue.length > QUEUE_MAX) p.queue.shift(); // 丢最旧
        } else {
          for (const side of ['L', 'R']) {
            const p = paws[side];
            if (p.active && p.active.code === ev.code) p.active.released = true;
            const qi = p.queue.findIndex((q) => q.code === ev.code);
            if (qi >= 0) p.queue.splice(qi, 1);
          }
        }
      }
      if (typing) {
        act.active = false;
        act.cooldownUntil = t + ACT_COOLDOWN;
      }
    }

    /* ---------- 单只手更新 ---------- */
    function updatePaw(side, state, t) {
      const p = paws[side];
      const asleep = !!state.asleep;
      const dt = Math.max(1e-3, finite(state.dt, 0.016));

      // 闲置动作包络
      let actOn = false;
      if (!asleep && act.active && state.act && state.act.name) actOn = true;
      const envK = 1 - Math.exp(-(dt * 1000) / ACT_ENV);
      p.actFade += ((actOn ? 1 : 0) - p.actFade) * envK;

      // 取最近待办（就近取键，不回中位）
      if (!p.active && p.queue.length) {
        let best = -1, bestD = Infinity;
        for (let i = 0; i < p.queue.length; i++) {
          const q = p.queue[i];
          const d = dist3(p.pos.x, p.pos.y, p.pos.z, q.to.x, q.to.y, q.to.z);
          if (d < bestD) { bestD = d; best = i; }
        }
        p.active = p.queue.splice(best, 1)[0];
        p.active.from = { x: p.pos.x, y: p.pos.y, z: p.pos.z };
        p.active.tapAt = t;
        p.landed = false;
      }

      // 目标点
      let aim = restPoint(side);
      if (side === M.mouseSide && !p.active) aim = mouseGoal(state);
      if (p.actFade > 0.01) {
        const anchor = actOn ? anchorFor(state.act.name, side, clamp01((t - act.since) / 1600)) : null;
        if (anchor) {
          aim = {
            x: lerp(aim.x, anchor.x, p.actFade),
            y: lerp(aim.y, anchor.y, p.actFade),
            z: lerp(aim.z, anchor.z, p.actFade),
          };
        }
      }

      let idx = 0;

      if (p.active) {
        const task = p.active;
        const since = t - task.tapAt;
        if (since < STRIKE) {
          // 触键弧线：水平三次缓动，竖直先抬后落（strike 曲线）
          const k = 1 - Math.pow(1 - Math.min(1, since / 60), 3);
          p.pos.x = lerp(task.from.x, task.to.x, k);
          p.pos.z = lerp(task.from.z, task.to.z, k);
          const raised = Math.max(task.from.y, task.to.y + 0.7);
          if (since < RISE) {
            p.pos.y = lerp(task.from.y, raised, since / RISE);
          } else {
            p.pos.y = lerp(raised, task.to.y - 0.03, Math.pow(clamp01((since - RISE) / FALL), 2));
          }
          p.mode = 'key';
          p.landed = false;
          idx = clamp01((since - RISE) / FALL);
        } else {
          if (!p.landed) {
            p.landed = true;
            if (onLand) onLand(side, task.key, task.code);
          }
          if (!task.released) {
            // 按住期间（含 Shift/Ctrl/Alt/Win 修饰键）：手停在键上不抬
            p.held = 1;
            const hk = easeK(30, dt);
            p.pos.x += (task.to.x - p.pos.x) * hk;
            p.pos.z += (task.to.z - p.pos.z) * hk;
            p.pos.y += (task.to.y - 0.04 - p.pos.y) * hk;
            p.mode = 'press';
            idx = 1;
          } else {
            p.active = null;
            p.held = 0;
          }
        }
      } else {
        // 空闲：回 rest / 鼠标；鼠标手带惯性跟随
        if (side === M.mouseSide) {
          const g = mouseGoal(state);
          const mk = 1 - Math.exp(-dt * MOUSE_TAU);
          p.mousePos.x += (g.x - p.mousePos.x) * mk;
          p.mousePos.y += (g.y - p.mousePos.y) * mk;
          p.mousePos.z += (g.z - p.mousePos.z) * mk;
          aim = p.mousePos;
          // 滚轮冲量：手腕前后搓，指数衰减
          const wheel = finite(state.mouse && state.mouse.wheel, 0);
          if (wheel !== 0) { p.wheel = clamp(p.wheel + wheel * 0.03, -0.03, 0.03); p.wheelDir = wheel >= 0 ? 1 : -1; }
          p.wheel *= Math.exp(-dt / 0.25);
          aim.y += p.wheel;
          const left = !!(state.mouse && (state.mouse.left || state.mouse.active));
          idx = left ? 1 : 0;
          p.mode = left ? 'press' : 'mouse';
        } else {
          p.mode = 'rest';
        }
        const rk = easeK(side === M.mouseSide ? MOUSE_TAU : 9, dt);
        p.pos.x += (aim.x - p.pos.x) * rk;
        p.pos.y += (aim.y - p.pos.y) * rk;
        p.pos.z += (aim.z - p.pos.z) * rk;
      }

      // 数据卫生：相邻帧腕部位移限幅（prevPos 为上一帧位置缓存）
      const prev = p.prevPos || p.pos;
      const step = dist3(prev.x, prev.y, prev.z, p.pos.x, p.pos.y, p.pos.z);
      if (step > MAX_STEP) {
        const k = MAX_STEP / step;
        p.pos.x = prev.x + (p.pos.x - prev.x) * k;
        p.pos.y = prev.y + (p.pos.y - prev.y) * k;
        p.pos.z = prev.z + (p.pos.z - prev.z) * k;
      }
      p.prevPos = { x: p.pos.x, y: p.pos.y, z: p.pos.z };

      p.idx = asleep ? 0 : idx;
      p.thumb = p.idx * 0.55;
      // 掌心姿态：压键时掌心朝下略内旋
      p.palmRot = clamp(p.idx * 0.35, 0, 0.35);
    }

    /* ---------- 主更新 ---------- */
    function update(state) {
      state = state || {};
      const t = finite(state.t, 0);
      const dt = Math.max(1e-3, finite(state.dt, 0.016));

      // 闲置动作进入 / 保持
      if (state.act && state.act.name && !act.active && t > act.cooldownUntil) {
        act.active = true; act.name = state.act.name; act.since = t;
      } else if (state.act && state.act.name) {
        act.name = state.act.name;
      } else {
        act.active = false;
      }

      ingestEvents(state, t);

      let fwdNeed = 0;
      const hands = {};

      for (const side of ['L', 'R']) {
        const p = paws[side];
        updatePaw(side, state, t);

        const S = side === 'L' ? M.shoulderL : M.shoulderR;
        // 可达边界：按目标点超出臂展的量记前倾角（钳位后腕点恰好等于臂展，不再产生余量）
        const rawD = dist3(S.x, S.y, S.z, p.pos.x, p.pos.y, p.pos.z);
        fwdNeed = Math.max(fwdNeed, Math.max(0, rawD - (M.upperLen + M.foreLen)));
        const ik = solveElbow(S, p.pos, M.upperLen, M.foreLen, side);
        p.elbow = ik.elbow;

        // 写 joints（任务约定字段 shoulderX/elbowX/wristX，附带完整三元组）
        const J = joints[side] || (joints[side] = {});
        J.shoulderX = S.x; J.shoulderY = S.y; J.shoulderZ = S.z;
        J.elbowX = ik.elbow.x; J.elbowY = ik.elbow.y; J.elbowZ = ik.elbow.z;
        J.wristX = ik.wrist.x; J.wristY = ik.wrist.y; J.wristZ = ik.wrist.z;

        // 摆放手掌节点
        const n = nodes[side];
        if (n) {
          n.position.x = ik.wrist.x; n.position.y = ik.wrist.y; n.position.z = ik.wrist.z;
          if (n.rotation) {
            n.rotation.x = p.palmRot;
            n.rotation.y = 0;
            n.rotation.z = 0;
          }
        }

        hands[side] = {
          x: ik.wrist.x, y: ik.wrist.y, z: ik.wrist.z,
          elbowX: ik.elbow.x, elbowY: ik.elbow.y, elbowZ: ik.elbow.z,
          rotX: p.palmRot, rotY: 0, rotZ: 0,
          idx: p.idx, thumb: p.thumb, mode: p.mode,
        };

        // 重建香肠管（有 THREE 才执行）
        if (THREE && meshes[side]) {
          const upperC = {
            x: lerp(S.x, ik.elbow.x, 0.5) + (side === 'L' ? -0.05 : 0.05),
            y: lerp(S.y, ik.elbow.y, 0.5) + 0.05,
            z: lerp(S.z, ik.elbow.z, 0.5) + 0.04,
          };
          const foreC = {
            x: lerp(ik.elbow.x, ik.wrist.x, 0.5),
            y: lerp(ik.elbow.y, ik.wrist.y, 0.5) + 0.03,
            z: lerp(ik.elbow.z, ik.wrist.z, 0.5),
          };
          // 袖管粗、向肘渐细；袖口（腕端）比前臂粗，肘处留重叠
          shapeSausage(THREE, meshes[side].upper, S, upperC, ik.elbow,
            (tt) => 0.16 * mix(1.15, 0.92, smooth(0, 0.8, tt)) + 0.02 * smooth(0.7, 1, tt));
          shapeSausage(THREE, meshes[side].fore, ik.elbow, foreC, ik.wrist,
            (tt) => 0.115 * mix(1.0, 0.82, smooth(0, 0.8, tt)));
        }
      }

      // 前倾角输出给渲染端（躯干剪切 / 前倾用）
      limb.fwdLean += (clamp(fwdNeed * 0.5, 0, 0.4) - limb.fwdLean) * easeK(8, dt);

      // 数据卫生：全部有限值回退
      sanitize(joints, hands, paws);

      limb.hands = hands;
      limb.paws = paws;
      return { hands, joints, fwdLean: limb.fwdLean, act: act.name };
    }

    function sanitize(J, hands, pp) {
      for (const side of ['L', 'R']) {
        const j = J[side];
        for (const k of Object.keys(j)) j[k] = finite(j[k], 0);
        const h = hands[side];
        for (const k of ['x', 'y', 'z', 'elbowX', 'elbowY', 'elbowZ', 'rotX', 'rotY', 'rotZ']) {
          h[k] = finite(h[k], 0);
        }
        h.idx = clamp(finite(h.idx, 0), 0, 1);
        h.thumb = clamp(finite(h.thumb, 0), 0, 1);
        const p = pp[side];
        for (const k of ['pos', 'elbow']) {
          if (p[k]) for (const kk of ['x', 'y', 'z']) p[k][kk] = finite(p[k][kk], 0);
        }
      }
    }

    function dispose() {
      if (THREE && opts.scene) {
        for (const side of ['L', 'R']) {
          if (meshes[side]) {
            opts.scene.remove(meshes[side].upper, meshes[side].fore);
            meshes[side].upper.geometry.dispose();
            meshes[side].fore.geometry.dispose();
          }
        }
      }
    }

    const limb = {
      RISE, FALL,
      paws, joints, nodes, hands: {},
      fwdLean: 0,
      metrics: M,
      update,
      dispose,
    };
    return limb;
  }

  g.PET_LIMB = { version: 1, RISE, FALL, create };
})(typeof window !== 'undefined' ? window : globalThis);
