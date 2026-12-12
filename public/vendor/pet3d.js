/*!
 * 木雁山人 · 桌面仙人 —— 3D 引擎（pet3d.js）
 *
 * 程序化三维模型实现。
 * 包含场景 / 相机 / 3D 键盘 / 3D 鼠标 / 香肠管肢体 / 触键调度 /
 * 命中区域投影 / 捕获帧 / 忙闲帧率调度 / 点击穿透投影；把猫模型整体替换为
 * 由建模模块组装的盘坐仙人。
 *
 * 对外只暴露：window.PET3D.create(host, options) → 与 createDaoshi 同语义的 API。
 *
 * 并行模块契约（全部用 window.X || null 容错，缺失时退化为不可动静态占位，不白屏）：
 *   window.DAOSHI_TEX                  贴图模块，可能为空；为空则用纯色材质。
 *   window.DAOSHI_MODEL.buildBody(THREE, tex)
 *     → { group,
 *         nodes:   { torso, robeHem, sleeveL, sleeveR, handL, handR, book, whisk, cushion },
 *         joints:  { neck, shoulderL, shoulderR, elbowL, elbowR, wristL, wristR },
 *         metrics: { seatY, shoulder:{x,y,z}, upperLen, foreLen, handR, bodyTopY } }
 *     局部原点 = 地面（y=0 是坐面/地面）。
 *   window.DAOSHI_MODEL.buildHead(THREE, tex)
 *     → { group,
 *         nodes: { head, jaw, browL, browR, lidL, lidR, eyeL, eyeR,
 *                  pupilL, pupilR, hairBack, beard },
 *         metrics: { headR, eyeR, eyeY, mouthY } }
 *     局部原点 = 脖根。
 *   window.PET_LIMB.update(ctx, limb)
 *     负责「手该在哪、肘弯多少」并画出袖管与手掌；本引擎只调用不实现。
 *     ctx:  { t, dt, asleep, typing, mousing, mouseOn, happy, pet, THREE }
 *     limb: { side, shoulder:Vector3(世界坐标),
 *             paw: { pos, to, from, mode, held, landed, tapAt },
 *             model, nodes, joints, metrics, mats }
 *   window.PET_IDLE.sample(ctx)
 *     待机层：呼吸 / 眨眼 / 视线 / 须与拂尘次级（契约见 docs/anim-spec.md）。
 *     ctx:  { t, dt, state:'idle'|'typing'|'mousing'|'asleep'|'waking'|'happy'|'pet',
 *             act, actU, gaze:{x,y}, sleeping, seed, model, THREE }
 *     返回: { torso:{rotX,rotY,rotZ,y}, head:{rotX,rotY,rotZ}, lid, brow:{L,R}, jaw,
 *             beard:{rotX,rotZ}, whisk:{rotZ,rotX}, lean, pupil:{x,y} }
 */
(function (global) {
  "use strict";

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mix = (a, b, t) => a + (b - a) * t;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const V = (x, y, z) => new THREE.Vector3(x, y, z);

  function create(host, options) {
    options = options || {};
    if (typeof THREE === "undefined" || !THREE.WebGLRenderer) return null;

    /* ---------- 渲染器 ---------- */
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        premultipliedAlpha: true,
        preserveDrawingBuffer: !!options.win7Capture,
      });
    } catch (e) {
      if (options.onError) options.onError("pet3d:renderer " + String(e));
      return null;
    }
    const dpr = options.pixelRatio > 0 ? options.pixelRatio : Math.min(2, window.devicePixelRatio || 1);
    renderer.setPixelRatio(dpr);
    renderer.domElement.style.cssText = "position:absolute;left:0;top:0;display:block;touch-action:none;";
    host.appendChild(renderer.domElement);
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      if (options.onError) options.onError("pet3d:context lost");
    });

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(29, 1, 0.1, 100);
    // 构图：盘坐仙人，坐面 y≈0.35，肩高 y≈1.55，头顶 y≈2.6，肩宽 ±0.6。
    // 人物占窗口高度约 72%（68%~78% 区间），键盘完整落在画面下半部，头顶留空气感。
    const CAM = V(0, 4.7, 10.0);
    const LOOK = V(0, 1.3, 0.5);
    camera.position.copy(CAM);
    camera.lookAt(LOOK);

    /* ---------- 材质（纯色兜底；贴图由建模模块接入） ---------- */
    const flat = (color) => new THREE.MeshBasicMaterial({ color });
    const back = (color) => new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
    const mats = {
      robe: flat("#f4f1ea"), robeDark: flat("#b9b3a6"), skin: flat("#f0d9c4"),
      hair: flat("#f6f4ee"), beard: flat("#f6f4ee"), ink: flat("#2b2b26"),
      keyTop: flat("#fbfbf3"), keyBase: flat("#e9e2d2"), accent: flat("#f2b25c"),
      line: back("#8b8f86"),
    };

    /* ---------- 键盘几何（布局数据取自 DAOSHI_LAYOUTS） ---------- */
    const KB = { unit: 0.18, z0: 0.92, x0: 0 };
    const KEY_TOP = 0.2;
    const DESK_DX = 0.2825;
    const DATA = global.DAOSHI_LAYOUTS || null;

    const roundedSlab = (w, d, r, hgt) => {
      const sh = new THREE.Shape(), x = w / 2, y = d / 2;
      sh.moveTo(-x + r, -y); sh.lineTo(x - r, -y); sh.quadraticCurveTo(x, -y, x, -y + r);
      sh.lineTo(x, y - r); sh.quadraticCurveTo(x, y, x - r, y); sh.lineTo(-x + r, y);
      sh.quadraticCurveTo(-x, y, -x, y - r); sh.lineTo(-x, -y + r); sh.quadraticCurveTo(-x, -y, -x + r, -y);
      const g = new THREE.ExtrudeGeometry(sh, { depth: hgt, bevelEnabled: false, curveSegments: 6 });
      g.rotateX(-Math.PI / 2);
      return g;
    };
    const KEYCAP = { plain: new THREE.Color("#fbfbf3"), mod: new THREE.Color("#e3dfce"), accent: new THREE.Color("#f2b25c") };
    const capColor = new THREE.Color("#fbfbf3");
    const baseColorFor = (code, w, accent) => {
      if (accent === "accent") return KEYCAP.accent;
      if (accent === "mod") return KEYCAP.mod;
      if (accent === "plain") return KEYCAP.plain;
      return (code === "Enter" || code === "Backquote") ? KEYCAP.accent : ((w > 1 && code !== "Space") || /^(Alt|Meta|Control)/.test(code)) ? KEYCAP.mod : KEYCAP.plain;
    };

    const LAYOUTS = {};
    function buildLayout(id) {
      const meta = DATA.meta[id];
      const specs = DATA.layouts[id];
      if (!meta || !specs) return null;
      const group = new THREE.Group();
      scene.add(group);
      const totalUnits = meta.units, totalRows = meta.rows;
      const baseCenterX = DESK_DX + (7.5 - totalUnits / 2) * KB.unit;
      const baseZ = KB.z0 + totalRows / 2 * KB.unit;
      const base = new THREE.Mesh(roundedSlab(totalUnits * KB.unit + 0.2, totalRows * KB.unit + 0.2, 0.11, 0.1), mats.keyBase);
      base.position.set(baseCenterX, 0, baseZ);
      group.add(base);
      const keyMap = new Map();
      for (const spec of specs) {
        const span = spec.rowSpan || 1;
        const wx = DESK_DX + (7.5 - (spec.uStart + spec.uWidth / 2)) * KB.unit;
        const wz = KB.z0 + (totalRows - (spec.rowY + span / 2)) * KB.unit;
        const baseColor = baseColorFor(spec.code, spec.uWidth, spec.accent);
        const mesh = new THREE.Mesh(roundedSlab(spec.uWidth * KB.unit - 0.03, span * KB.unit - 0.03, 0.035, 0.09), mats.keyTop);
        mesh.geometry.translate(0, -0.045, 0);
        mesh.position.set(wx, 0.145, wz);
        group.add(mesh);
        keyMap.set(spec.code, { code: spec.code, label: spec.label, mesh, base: baseColor, ox: wx - baseCenterX, x: wx, z: wz, down: false, glow: 0 });
      }
      const mouseX = baseCenterX - totalUnits / 2 * KB.unit - 0.445;
      const layout = { id, totalUnits, totalRows, group, base, baseCenterX, keys: keyMap, mouseX, mouseZ: 1.08, mouseAt: V(mouseX, 0, 1.08) };
      LAYOUTS[id] = layout;
      return layout;
    }
    if (DATA && DATA.meta && DATA.layouts) {
      for (const id of Object.keys(DATA.meta)) buildLayout(id);
    }
    let activeLayout = LAYOUTS["65"] || Object.values(LAYOUTS)[0] || null;
    let keys = activeLayout ? activeLayout.keys : new Map();
    for (const layout of Object.values(LAYOUTS)) layout.group.visible = layout === activeLayout;

    /* ---------- 3D 鼠标 ---------- */
    const mouseGroup = new THREE.Group();
    if (activeLayout) {
      mouseGroup.position.copy(activeLayout.mouseAt);
      scene.add(mouseGroup);
      const mouseBody = new THREE.Mesh(new THREE.SphereGeometry(0.3, 24, 16), mats.keyTop);
      mouseBody.scale.set(0.7, 0.42, 1.2); mouseBody.position.y = 0.1; mouseGroup.add(mouseBody);
      const mouseRim = new THREE.Mesh(mouseBody.geometry, mats.ink);
      mouseRim.scale.set(0.77, 0.47, 1.27); mouseRim.position.y = 0.1; mouseGroup.add(mouseRim);
      const mouseBtn = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.02, 0.16), mats.ink);
      mouseBtn.position.set(0, 0.215, 0.24); mouseGroup.add(mouseBtn);
      const mouseWheel = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, 0.09), mats.accent);
      mouseWheel.position.set(0, 0.222, 0.16); mouseGroup.add(mouseWheel);
    }

    /* ---------- 模型组装：建模模块优先，缺失则占位白模 ---------- */
    const TEX = global.DAOSHI_TEX || null;
    const MODEL = global.DAOSHI_MODEL || null;
    const rig = { group: null, nodes: {}, joints: {}, metrics: {}, head: null, headMesh: null };

    const MDEF = { seatY: 0.35, shoulder: { x: 0.6, y: 1.55, z: 0.18 }, upperLen: 0.72, foreLen: 0.72, handR: 0.16, bodyTopY: 2.6 };

    function placeholderBody() {
      const g = new THREE.Group();
      const cushion = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), mats.robe);
      cushion.scale.set(0.9, 0.25, 0.7); cushion.position.set(0, MDEF.seatY, 0); g.add(cushion);
      const robe = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), mats.robe);
      robe.scale.set(0.62, 0.7, 0.45); robe.position.set(0, 0.95, 0); g.add(robe);
      const neck = new THREE.Object3D(); neck.position.set(0, 1.5, 0.18); g.add(neck);
      const shoulderL = new THREE.Object3D(); shoulderL.position.set(-0.5, 1.5, 0.18); g.add(shoulderL);
      const shoulderR = new THREE.Object3D(); shoulderR.position.set(0.5, 1.5, 0.18); g.add(shoulderR);
      scene.add(g);
      rig.group = { group: g };
      rig.nodes = { torso: robe, cushion, sleeveL: null, sleeveR: null, handL: null, handR: null, book: null, whisk: null };
      rig.joints = { neck, shoulderL, shoulderR, elbowL: null, elbowR: null, wristL: null, wristR: null };
      rig.metrics = Object.assign({}, MDEF);
    }

    if (MODEL && typeof MODEL.buildBody === "function") {
      try {
        const res = MODEL.buildBody(THREE, TEX);
        scene.add(res.group);
        rig.group = res;
        rig.nodes = res.nodes || {};
        rig.joints = res.joints || {};
        rig.metrics = Object.assign({}, MDEF, res.metrics || {});
      } catch (e) {
        if (options.onError) options.onError("pet3d:body " + String(e));
        placeholderBody();
      }
    } else {
      placeholderBody();
    }

    if (MODEL && typeof MODEL.buildHead === "function") {
      try {
        const headRes = MODEL.buildHead(THREE, TEX);
        const neck = rig.joints.neck || null;
        if (neck) neck.add(headRes.group); else rig.group.group.add(headRes.group);
        rig.head = headRes;
        rig.headMesh = headRes.nodes.head || headRes.group;
      } catch (e) {
        if (options.onError) options.onError("pet3d:head " + String(e));
        rig.headMesh = null;
      }
    }
    if (!rig.headMesh) {
      const headG = new THREE.Group(); headG.position.set(0, 2.05, 0.18);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.4, 28, 18), mats.hair); headG.add(head);
      const beard = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.34, 16), mats.beard);
      beard.position.set(0, -0.28, 0.28); headG.add(beard);
      const neck = rig.joints.neck || null;
      if (neck) neck.add(headG); else rig.group.group.add(headG);
      rig.headMesh = head;
      rig.head = { group: headG, nodes: { head, beard }, metrics: { headR: 0.4, eyeR: 0.08, eyeY: 0.05, mouthY: -0.18 } };
    }

    /* ---------- 香肠管肢体（PET_LIMB 缺失时的兜底绘制） ---------- */
    const SEG = 48, SIDES = 14, CAP = 5, RINGS = SEG + 1 + CAP;
    function makeSausage(mat, order) {
      const geo = new THREE.BufferGeometry(), index = [];
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(RINGS * SIDES * 3), 3));
      for (let r = 0; r < RINGS - 1; r++) for (let k = 0; k < SIDES; k++) {
        const a = r * SIDES + k, b = r * SIDES + (k + 1) % SIDES, c = a + SIDES, d = b + SIDES;
        index.push(a, b, c, b, d, c);
      }
      geo.setIndex(index);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      return mesh;
    }
    const sP = V(0, 0, 0), sT = V(0, 0, 0), sN = V(0, 0, 0), sB = V(0, 0, 0);
    function shapeSausage(mesh, path, radius, ref) {
      const pos = mesh.geometry.attributes.position;
      let n = 0, endR = 0;
      for (let r = 0; r < RINGS; r++) {
        let rad;
        if (r <= SEG) { const t = r / SEG; path.getPoint(t, sP); path.getTangent(t, sT); rad = radius(t); if (r === SEG) endR = rad; }
        else { const a = (r - SEG) / CAP * Math.PI / 2; path.getPoint(1, sP); path.getTangent(1, sT); sP.addScaledVector(sT, endR * Math.sin(a)); rad = endR * Math.cos(a); }
        sN.copy(ref).addScaledVector(sT, -ref.dot(sT)).normalize(); sB.crossVectors(sT, sN);
        for (let k = 0; k < SIDES; k++) {
          const a = k / SIDES * Math.PI * 2, c = Math.cos(a) * rad, d = Math.sin(a) * rad;
          pos.setXYZ(n, sP.x + sN.x * c + sB.x * d, sP.y + sN.y * c + sB.y * d, sP.z + sN.z * c + sB.z * d);
          n++;
        }
      }
      pos.needsUpdate = true;
    }

    const AX = V(1, 0, 0);
    const SHOULDER = { L: V(-0.5, 1.55, 0.18), R: V(0.5, 1.55, 0.18) };
    let LEG_R = 0.16;
    const REST = { L: V(-0.23, 0.35, 0.76), R: V(0.23, 0.35, 0.76) };
    const UP = { L: V(-0.46, 1.1, 0.9), R: V(0.46, 1.1, 0.9) };
    const paws = {};
    const ball = (r, mat, sx = 1, sy = 1, sz = 1) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 18), mat); m.scale.set(sx, sy, sz); return m; };
    for (const side of ["L", "R"]) {
      const rim = makeSausage(mats.line, 1), core = makeSausage(mats.robe, 2);
      scene.add(rim, core);
      const root = ball(1, mats.robe); scene.add(root);
      const foot = new THREE.Group(); scene.add(foot);
      const fr = add(foot, ball(1, mats.line, 0.216, 0.118, 0.325), 0, -0.012, 0.022);
      const ff = add(foot, ball(1, mats.robe, 0.2, 0.11, 0.31), 0, 0, 0);
      fr.renderOrder = 2; ff.renderOrder = 3;
      paws[side] = { side, rim, core, root, foot, pos: REST[side].clone(), to: REST[side].clone(), from: V(0, 0, 0), tapAt: -1e9, landed: true, landedAt: -1e9, pending: null, held: 0, mode: "rest" };
    }
    function add(parent, mesh, x, y, z) { mesh.position.set(x, y, z); parent.add(mesh); return mesh; }

    const tmpC = V(0, 0, 0), curve = new THREE.QuadraticBezierCurve3(V(0, 0, 0), V(0, 0, 0), V(0, 0, 0));
    let RIM_W = 0.03;
    const legRadius = t => LEG_R * mix(1.6, 0.8, smooth(0, 0.8, t));
    const rimRadius = t => legRadius(t) + RIM_W * smooth(0.3, 0.6, t);
    function drawLimb(p, shoulder) {
      const s = p.side === "L" ? -1 : 1, tip = tmpC.copy(p.pos);
      p.foot.position.copy(p.pos);
      tip.y += 0.05; tip.z -= 0.1;
      const dx = tip.x - shoulder.x, dz = tip.z - shoulder.z, drop = shoulder.y - tip.y;
      const slack = clamp(1 - drop / 1.25, 0, 1), far = Math.hypot(dx, dz);
      curve.v0.copy(shoulder); curve.v2.copy(tip);
      curve.v1.set(shoulder.x + dx * 0.5 + s * (0.1 * slack + 0.04 * far), tip.y + drop * (0.5 - 0.35 * slack) + 0.16 * far, shoulder.z + dz * 0.5 + 0.08 + 0.45 * slack + 0.1 * far);
      const out = smooth(0.6, 1.0, far), lifted = smooth(0.25, 0.7, p.pos.y);
      RIM_W = mix(0.03, 0.013, Math.max(out, lifted));
      shapeSausage(p.core, curve, legRadius, AX);
      shapeSausage(p.rim, curve, rimRadius, AX);
      p.root.position.copy(shoulder);
      p.root.scale.setScalar(legRadius(0) * 1.02);
    }

    /* ---------- 模块桥接 ---------- */
    const LIMB = global.PET_LIMB || null;
    const IDLE = global.PET_IDLE || null;

    let torsoBaseY = null;
    if (rig.nodes.torso) torsoBaseY = rig.nodes.torso.position.y;

    // 把 PET_IDLE 的输出回写到模型节点；节点缺失的通道静默跳过。
    // 基线映射：lid 压眼皮网格 squash；pupil 按 eyeR 偏移；brow/jaw/beard/whisk 给小角度旋转。
    function applyIdle(out, breath) {
      const nodes = rig.nodes, head = rig.headMesh;
      if (!out) {
        if (head) head.rotation.set(S.nod + S.thump * 0.05, S.turn, S.tilt);
        const torso = nodes.torso;
        if (torso) torso.scale.y = 1 + breath * 0.012;
        return;
      }
      const torso = nodes.torso;
      if (torso && out.torso) {
        torso.rotation.set(out.torso.rotX || 0, out.torso.rotY || 0, out.torso.rotZ || 0);
        if (torsoBaseY != null) torso.position.y = torsoBaseY + (out.torso.y || 0);
      }
      if (head && out.head) head.rotation.set(out.head.rotX || 0, out.head.rotY || 0, out.head.rotZ || 0);
      const lid = clamp(out.lid || 0, 0, 1);
      for (const k of ["lidL", "lidR"]) { const m = nodes[k]; if (m) m.scale.y = 1 - 0.9 * lid; }
      if (out.pupil) {
        const er = (rig.head && rig.head.metrics && rig.head.metrics.eyeR) || 0.08;
        for (const k of ["pupilL", "pupilR"]) {
          const m = nodes[k]; if (!m) continue;
          m.position.x = clamp(out.pupil.x || 0, -1, 1) * er * 0.5;
          m.position.y = clamp(out.pupil.y || 0, -1, 1) * er * 0.5;
        }
      }
      if (out.brow) {
        if (nodes.browL) nodes.browL.rotation.z = (out.brow.L || 0) * 0.2;
        if (nodes.browR) nodes.browR.rotation.z = -(out.brow.R || 0) * 0.2;
      }
      if (nodes.jaw && out.jaw != null) nodes.jaw.rotation.x = out.jaw * 0.15;
      if (nodes.beard && out.beard) nodes.beard.rotation.set(out.beard.rotX || 0, 0, out.beard.rotZ || 0);
      if (nodes.whisk && out.whisk) nodes.whisk.rotation.set(out.whisk.rotX || 0, 0, out.whisk.rotZ || 0);
    }

    /* ---------- 状态 ---------- */
    const RISE = 30, FALL = 46, STRIKE = RISE + FALL;
    const S = {
      last: performance.now(), lastKey: -1e9, lastMouse: -1e9, lastInput: performance.now(),
      sleepAt: 0, down: new Map(), thump: 0, thumpSide: 0, jolt: -1e9, rate: 0,
      turn: 0, nod: 0, tilt: 0, lid: 0, blinkAt: performance.now() + 2500, blinkUntil: 0,
      happyUntil: 0, bounceAt: -1e9, act: null, actUntil: 0, nextAct: performance.now() + 6000,
      gazeX: 0, gazeY: 0, pointer: null, phase: 0, lastSide: "L",
      alt: "L", spin: 0, spinning: false, mouseDown: false, wigX: 0, wigZ: 0, mouseLean: 0,
      sx: 0, fwd: 0, fwdGoal: 0, wheelAt: -1e9, wheelDir: 1, chips: [],
      pet: false, petSide: 0,
    };
    let sleepMinutes = options.sleepMinutes != null ? options.sleepMinutes : 5;
    let SLEEP_AFTER = (+sleepMinutes > 0 ? clamp(+sleepMinutes, 1, 120) : 1e12) * 60000;
    let idleActions = options.idleActions !== false;
    let showKeyboard = true, showMouse = true, followKeys = true, showKeyLabels = true;
    let lastStrikeAt = -1e9;
    let dead = false, afterRender = null;

    const sleeping = t => !!S.sleepAt && t > S.sleepAt;
    const wake = t => {
      if (S.sleepAt) { S.sleepAt = 0; S.blinkUntil = t + 320; S.blinkAt = t + 620; S.bounceAt = t + 150; }
      S.lastInput = t; S.act = null; S.nextAct = t + rnd(6000, 11000);
      resumeFrameLoop();
    };

    /* ---------- 键盘 / 鼠标调度 ---------- */
    const LEFT_HAND = new Set(["Escape", "F1", "F2", "F3", "F4", "F5", "Backquote", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Tab", "KeyQ", "KeyW", "KeyE", "KeyR", "KeyT", "CapsLock", "KeyA", "KeyS", "KeyD", "KeyF", "KeyG", "ShiftLeft", "KeyZ", "KeyX", "KeyC", "KeyV", "KeyB", "ControlLeft", "AltLeft", "MetaLeft"]);
    const pawFor = code => LEFT_HAND.has(code) ? "R" : "L";

    function land(p, t) {
      p.landed = true; p.landedAt = t;
      S.thump = 1; S.thumpSide = p.side === "L" ? -1 : 1; S.jolt = t;
      const k = p.pending; p.pending = null;
      if (!k) return;
      k.glow = 1; k.down = S.down.has(k.code);
      if (showKeyLabels) addChip(k);
    }
    function strike(side, x, z, t, key) {
      const p = paws[side];
      if (!p.landed) land(p, t);
      if (p.mode === "up") p.pos.copy(UP[side]);
      p.from.copy(p.pos); p.to.set(x, KEY_TOP + 0.09, z);
      p.tapAt = p.mode === "up" ? t - RISE : t;
      p.landed = false; p.pending = key || null; p.mode = "key";
      S.lastKey = t; lastStrikeAt = t; S.rate = Math.min(12, S.rate + 1); S.lastSide = side;
    }
    function keyDown(code, t = performance.now()) {
      if (S.down.has(code)) return;
      wake(t);
      const k = keys.get(code);
      let side, x, z;
      side = code === "Space" && t - S.lastMouse < 1600 ? (MOUSE_PAW === "L" ? "R" : "L") : pawFor(code);
      if (k) { x = k.x; z = k.z; if (code === "Space") x += (side === "L" ? -1 : 1) * 0.3; }
      else { x = (side === "L" ? -1 : 1) * 0.8; z = KB.z0 + 0.55; }
      const baseCenterX = activeLayout ? activeLayout.baseCenterX : 0;
      S.lastGazeOffset = k ? k.ox : ((side === "L" ? -1 : 1) * 0.8 - baseCenterX * DESK_DIR);
      S.down.set(code, side); strike(side, x, z, t, k); paws[side].held = 1;
    }
    function keyUp(code) {
      const side = S.down.get(code); if (!side) return;
      S.down.delete(code);
      const k = keys.get(code); if (k) k.down = false;
      if (![...S.down.values()].includes(side)) paws[side].held = 0;
      const c = S.chips.find(c => c.code === code && !c.gone); if (c) c.gone = performance.now();
    }

    /* ---------- 左右镜像（左手鼠标时键盘与鼠标互换） ---------- */
    let MOUSE_PAW = "L", DESK_DIR = 1;
    function setHanded(leftMouse) {
      DESK_DIR = leftMouse ? -1 : 1; MOUSE_PAW = leftMouse ? "R" : "L";
      for (const layout of Object.values(LAYOUTS)) {
        layout.base.position.x = layout.baseCenterX * DESK_DIR;
        layout.keys.forEach(k => { k.x = layout.baseCenterX * DESK_DIR + k.ox; k.mesh.position.x = k.x; });
        layout.mouseAt.x = layout.mouseX * DESK_DIR;
      }
      if (activeLayout) mouseGroup.position.copy(activeLayout.mouseAt);
    }
    function applyLayout(id) {
      const next = LAYOUTS[id] || LAYOUTS["65"] || null;
      if (!next) return;
      if (next === activeLayout) { next.group.visible = showKeyboard; return; }
      [...S.down.keys()].forEach(keyUp);
      shownKeys = new Set(); downAt.clear();
      for (const layout of Object.values(LAYOUTS)) {
        layout.group.visible = layout === next && showKeyboard;
        layout.keys.forEach(k => { k.down = false; k.glow = 0; k.mesh.position.y = 0.145; k.mesh.material.color.copy(k.base); });
      }
      activeLayout = next; keys = next.keys;
      mouseGroup.position.set(next.mouseAt.x, 0, next.mouseAt.z);
      S.wigX = 0; S.wigZ = 0; S.lastMouse = -1e9;
    }

    /* ---------- DOM 覆盖层：字母气泡 + 睡眠 Z ---------- */
    const zzz = document.createElement("div");
    zzz.className = "zzz";
    zzz.innerHTML = "<span>Z</span><span>Z</span><span>Z</span>";
    host.appendChild(zzz);
    function addChip(k) {
      const el = document.createElement("div");
      el.className = "chip";
      el.textContent = k.label;
      host.appendChild(el);
      S.chips.push({ el, k, code: k.code, born: performance.now(), gone: 0 });
    }

    /* ---------- 事件 ---------- */
    const offs = [];
    const on = (type, fn, opt) => { renderer.domElement.addEventListener(type, fn, opt); offs.push(() => renderer.domElement.removeEventListener(type, fn, opt)); };

    const petRay = new THREE.Raycaster(), petAt = new THREE.Vector2(), proj = V(0, 0, 0);
    function onHeadAt(clientX, clientY) {
      const r = renderer.domElement.getBoundingClientRect();
      petAt.set((clientX - r.left) / r.width * 2 - 1, -((clientY - r.top) / r.height * 2 - 1));
      petRay.setFromCamera(petAt, camera);
      const target = rig.headMesh && petRay.intersectObject(rig.headMesh, true).length ? rig.headMesh : null;
      if (!target) return 0;
      proj.setFromMatrixPosition(target.matrixWorld).project(camera);
      return petAt.x > proj.x ? -1 : 1;
    }
    on("pointermove", e => {
      const r = renderer.domElement.getBoundingClientRect();
      S.pointer = { x: (e.clientX - r.left) / r.width * 2 - 1, y: (e.clientY - r.top) / r.height * 2 - 1 };
      if (e.pointerType === "touch") return;
      const t = performance.now();
      wake(t); S.lastMouse = t;
      S.wigX = clamp(S.wigX + (e.movementX || 0) * 0.004, -0.16, 0.16);
      S.wigZ = clamp(S.wigZ - (e.movementY || 0) * 0.004, -0.12, 0.12);
    });
    on("pointerdown", e => {
      if (e.button !== 0) return;
      const t = performance.now(), side = onHeadAt(e.clientX, e.clientY);
      wake(t);
      if (side) { S.pet = true; S.petSide = side; S.happyUntil = 1e15; }
    });
    const endPet = () => { if (S.pet) { S.pet = false; S.happyUntil = performance.now() + 900; } };
    on("pointerup", endPet); on("pointercancel", endPet);

    /* ---------- 帧循环（忙闲帧率调度） ---------- */
    let raf = 0, pauseTimer = 0, paused = false;
    let refreshMs = 16.7, refreshSamples = 0, lastDirectFrame = 0;
    const manualRender = !!options.manualRender;
    function scheduleFrame() { if (!manualRender) raf = requestAnimationFrame(frame); }
    function resumeFrameLoop() {
      if (!paused || !pauseTimer) return;
      window.clearTimeout(pauseTimer); pauseTimer = 0; paused = false;
      if (!dead) raf = requestAnimationFrame(frame);
    }

    let shownKeys = new Set();
    const downAt = new Map();
    let buttonsDown = 0, buttonsAt = 0;
    const HOLD_MAX = 1400;
    const letGo = window.setInterval(() => {
      const t = performance.now();
      for (const [code, at] of downAt) if (t - at > HOLD_MAX) { keyUp(code); downAt.delete(code); }
      if (S.mouseDown && buttonsAt && t - buttonsAt > HOLD_MAX) S.mouseDown = false;
    }, 200);

    const ACT_MS = { stretch: 1700, yawn: 1900, lookL: 900, lookR: 900, tilt: 900, sway: 2200, book: 2600, beard: 2200, bow: 1500 };

    function frame() {
      const t = performance.now(), realDt = Math.min(1, (t - S.last) / 1000), dt = Math.min(0.05, realDt);
      S.last = t;
      if (!manualRender && lastDirectFrame > 0 && refreshSamples < 6) {
        const gap = t - lastDirectFrame;
        if (gap >= 3.2 && gap <= 25) { refreshMs = refreshSamples === 0 ? gap : Math.min(refreshMs, gap); refreshSamples += 1; }
      }
      const ease = k => 1 - Math.exp(-dt * k);

      if (!S.sleepAt && t - S.lastInput > SLEEP_AFTER) S.sleepAt = t;
      const typing = t - S.lastKey < 3000;
      const asleep = sleeping(t);
      const mouseOn = mouseGroup.visible && t - S.lastMouse < 1600 && !asleep;
      const mousing = mouseGroup.visible && t - S.lastMouse < 2200 && S.lastMouse > S.lastKey && !asleep;
      S.wigX *= Math.exp(-dt * 5); S.wigZ *= Math.exp(-dt * 5);
      S.mouseLean += ((mousing ? 1 : 0) - S.mouseLean) * ease(6);
      if (activeLayout) {
        mouseGroup.position.set(activeLayout.mouseAt.x + (DESK_DIR > 0 ? Math.min(S.wigX, 0.05) : Math.max(S.wigX, -0.05)), 0, activeLayout.mouseAt.z + S.wigZ);
      }
      const wheelK = Math.max(0, 1 - (t - S.wheelAt) / 260), wheelEase = wheelK > 0 ? Math.sin((1 - wheelK) * Math.PI) : 0;
      if (activeLayout) {
        const wheel = mouseGroup.children[3], btn = mouseGroup.children[2];
        if (wheel) wheel.position.z = 0.16 + S.wheelDir * 0.022 * wheelEase;
        if (btn) btn.material.color.copy(mats.ink).lerp(mats.accent, wheelEase);
      }
      S.rate *= Math.exp(-dt * 1.2);
      S.thump *= Math.exp(-dt * 13);

      if (dead) return;

      const settling = asleep && t - (S.sleepAt || 0) < 900;
      const busy = settling || (!asleep && (t - S.lastKey < 3000 || t - S.lastMouse < 2400 || S.pet || t < S.happyUntil || mouseOn || mousing || S.chips.length > 0));
      const w = host.clientWidth, h = host.clientHeight;
      if (!w || !h) { scheduleFrame(); return; }
      if (zzz) zzz.style.fontSize = (w * 0.063) + "px";
      if (renderer.domElement.width !== Math.round(w * renderer.getPixelRatio()) || renderer.domElement.height !== Math.round(h * renderer.getPixelRatio())) {
        renderer.setSize(w, h, false);
        camera.aspect = w / h; camera.updateProjectionMatrix();
      }
      camera.position.copy(CAM); camera.lookAt(LOOK);

      // 键盘高亮 / 下沉
      const jolt = 0.03 * Math.exp(-(t - S.jolt) / 55);
      if (activeLayout) activeLayout.group.position.y = -jolt;
      keys.forEach(k => {
        if (!k.down && k.glow > 0) k.glow = Math.max(0, k.glow - dt * 5);
        k.mesh.position.y = 0.145 - (k.down ? 0.045 : 0);
        k.mesh.material.color.copy(k.base).lerp(capColor, k.glow);
      });

      // 呼吸 / 动作调度
      S.phase += dt * (asleep ? 0.9 : 1.7 + Math.min(1.4, S.rate * 0.14));
      const breath = Math.sin(S.phase);
      const happy = t < S.happyUntil;
      const calm = idleActions && !typing && !asleep && !happy && !mousing && t - S.lastInput > 3500;
      if (calm && idleActions && t > S.nextAct) {
        const pool = ["lookL", "lookR", "tilt", "stretch", "yawn", "sway", "book", "beard"];
        S.act = pool[Math.floor(Math.random() * pool.length)];
        S.actUntil = t + (ACT_MS[S.act] || 1600);
        S.nextAct = t + rnd(7000, 15000);
      }
      if (S.act && (t > S.actUntil || !calm)) S.act = null;
      const actLeft = S.actUntil - t;

      // 视线
      const looking = typing && t - S.lastKey < 1000;
      const totalUnits = activeLayout ? activeLayout.totalUnits : 15;
      const look = looking ? clamp((S.lastGazeOffset || 0) / (totalUnits * KB.unit / 2), -1, 1) : 0;
      const follow = mousing && S.pointer;
      let pdx = 0, pdy = 0;
      if (follow) {
        proj.setFromMatrixPosition(rig.headMesh.matrixWorld).project(camera);
        pdx = S.pointer.x - proj.x; pdy = S.pointer.y + proj.y;
      }
      const turnT = asleep ? 0 : follow ? clamp(pdx * 0.5, -0.4, 0.4) : mousing ? -0.36 * DESK_DIR : looking ? look * 0.3 : S.act === "lookL" ? -0.45 : S.act === "lookR" ? 0.45 : S.pointer && !typing ? clamp(S.pointer.x, -1, 1) * 0.22 : 0;
      const nodT = asleep ? 0.5 : happy ? -0.12 : looking ? 0.3 : follow ? clamp(pdy * 0.5, -0.28, 0.4) : mousing ? 0.22 : S.pointer && !typing ? clamp(S.pointer.y * 0.2, -0.16, 0.2) : 0;
      const tiltT = asleep ? 0.16 : happy ? (S.petSide || -1) * 0.1 + Math.sin(t / 330) * 0.06 : 0;
      S.turn += (turnT - S.turn) * ease(7); S.nod += (nodT - S.nod) * ease(6); S.tilt += (tiltT - S.tilt) * ease(5);

      // 眨眼调度
      if (t > S.blinkAt) { S.blinkUntil = t + 130; S.blinkAt = t + rnd(2600, 5600); }
      const lidT = asleep || t < S.blinkUntil || happy ? 1 : 0;
      S.lid += (lidT - S.lid) * (1 - Math.exp(-realDt * (lidT > S.lid ? 34 : 16)));
      const gx = follow ? clamp(pdx * 2.2, -1, 1) : mousing ? -0.8 * DESK_DIR : looking ? look * 0.5 : S.pointer ? clamp(S.pointer.x * 1.2, -1, 1) : 0;
      const gy = follow ? clamp(pdy * 2.2, -1, 1) : looking || mousing ? 1 : S.pointer ? clamp(S.pointer.y * 1.3, -1, 1) : 0;
      S.gazeX += (gx - S.gazeX) * ease(9); S.gazeY += (gy - S.gazeY) * ease(9);

      // 待机层：优先交给 PET_IDLE（契约见 docs/anim-spec.md）；缺失时用内置最小动作。
      const idleState = asleep ? "asleep" : S.pet ? "pet" : happy ? "happy" : typing ? "typing" : mousing ? "mousing" : "idle";
      const actMs = S.act ? (ACT_MS[S.act] || 1600) : 1;
      const idleCtx = {
        t, dt, state: idleState, act: S.act, actU: clamp(1 - actLeft / actMs, 0, 1),
        gaze: { x: S.gazeX, y: S.gazeY }, sleeping: asleep, seed: Math.random(),
        pointer: S.pointer, model: rig, THREE,
      };
      let idleOut = null;
      if (IDLE && typeof IDLE.sample === "function") {
        try { idleOut = IDLE.sample(idleCtx) || null; }
        catch (e) { if (options.onError) options.onError("pet3d:idle " + String(e)); }
      }
      applyIdle(idleOut, breath);

      // 手臂 / 手掌：优先交给 PET_LIMB；缺失时用香肠管兜底
      for (const side of ["L", "R"]) {
        const p = paws[side], since = t - p.tapAt;
        if (since < STRIKE) {
          const k = 1 - Math.pow(1 - Math.min(1, since / 60), 3);
          p.pos.lerpVectors(p.from, p.to, k);
          p.pos.y = since < RISE ? mix(p.from.y, Math.max(p.from.y, p.to.y + 0.7), since / RISE) : mix(Math.max(p.from.y, p.to.y + 0.7), p.to.y - 0.03, Math.pow((since - RISE) / FALL, 2));
        } else {
          if (!p.landed) land(p, t);
          if (p.held) { p.pos.x += (p.to.x - p.pos.x) * ease(30); p.pos.z += (p.to.z - p.pos.z) * ease(30); p.pos.y += (p.to.y - 0.04 - p.pos.y) * ease(30); }
          else if (side === MOUSE_PAW && mouseOn && since > STRIKE + 110) {
            p.mode = "mouse";
            tmpC.copy(mouseGroup.position); tmpC.y = 0.3 - (S.mouseDown ? 0.05 : 0); tmpC.z += 0.02;
            p.pos.lerp(tmpC, ease(16));
          } else if (since > STRIKE + 110) {
            p.mode = "rest";
            p.pos.lerp(REST[side], ease(9));
          }
        }
        const j = rig.joints[side === "L" ? "shoulderL" : "shoulderR"];
        const shoulder = SHOULDER[side].clone();
        if (j) j.getWorldPosition(shoulder);
        if (LIMB && typeof LIMB.update === "function") {
          try {
            LIMB.update(idleCtx, {
              side, shoulder, paw: p, model: rig, nodes: rig.nodes, joints: rig.joints,
              metrics: rig.metrics, mats,
            });
          } catch (e) { if (options.onError) options.onError("pet3d:limb " + String(e)); drawLimb(p, shoulder); }
        } else {
          drawLimb(p, shoulder);
        }
      }

      renderer.render(scene, camera);

      // 气泡跟随
      S.chips = S.chips.filter(c => {
        const out = c.gone ? (t - c.gone) / 240 : 0;
        if (out >= 1) { c.el.remove(); return false; }
        proj.set(c.k.x, 0.75, c.k.z).project(camera);
        c.el.style.left = ((proj.x + 1) / 2 * w) + "px";
        c.el.style.top = ((1 - proj.y) / 2 * h - out * 8) + "px";
        c.el.style.opacity = String(Math.min(1, (t - c.born) / 80) * (1 - out));
        return true;
      });
      zzz.style.display = asleep ? "block" : "none";
      if (asleep) {
        rig.headMesh.getWorldPosition(proj); proj.x += 0.5; proj.y += 0.5; proj.project(camera);
        zzz.style.left = ((proj.x + 1) / 2 * w) + "px";
        zzz.style.top = ((1 - proj.y) / 2 * h) + "px";
      }

      if (afterRender) afterRender();
      if (manualRender) return;

      if (busy && (refreshSamples < 6 || refreshMs >= 13.5)) { paused = false; lastDirectFrame = t; raf = requestAnimationFrame(frame); return; }
      lastDirectFrame = 0;
      const spentMs = performance.now() - t;
      const budgetMs = busy ? 16.7 : asleep ? 85 : 55;
      const waitMs = Math.max(4, Math.round(budgetMs - spentMs - refreshMs * 0.35));
      raf = 0; paused = !busy;
      pauseTimer = window.setTimeout(() => { pauseTimer = 0; paused = false; raf = requestAnimationFrame(frame); }, waitMs);
    }

    /* ---------- 捕获帧 ---------- */
    let captureCanvas = null;
    const roundedRectPath = (ctx, x, y, w, h, r) => {
      const radius = Math.max(0, Math.min(r, w / 2, h / 2));
      ctx.beginPath();
      ctx.moveTo(x + radius, y); ctx.lineTo(x + w - radius, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
      ctx.lineTo(x + w, y + h - radius); ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
      ctx.lineTo(x + radius, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
      ctx.lineTo(x, y + radius); ctx.quadraticCurveTo(x, y, x + radius, y);
      ctx.closePath();
    };
    const captureDomText = (ctx, el, stageRect, scaleX, scaleY, opacity) => {
      const style = getComputedStyle(el), rect = el.getBoundingClientRect();
      if (style.display === "none" || style.visibility === "hidden" || rect.width <= 0 || rect.height <= 0) return;
      const alpha = parseFloat(style.opacity);
      ctx.save();
      ctx.globalAlpha = opacity * (Number.isFinite(alpha) ? alpha : 1);
      ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const x = (rect.left - stageRect.left + rect.width / 2) * scaleX;
      const y = (rect.top - stageRect.top + rect.height / 2) * scaleY;
      if (el.classList.contains("chip")) {
        const left = (rect.left - stageRect.left) * scaleX, top = (rect.top - stageRect.top) * scaleY;
        const width = rect.width * scaleX, height = rect.height * scaleY;
        const radius = Math.min(parseFloat(style.borderTopLeftRadius) || 7, rect.height / 2) * scaleX;
        ctx.shadowColor = "rgba(0,0,0,0.14)"; ctx.shadowBlur = 8 * scaleY; ctx.shadowOffsetY = 3 * scaleY;
        roundedRectPath(ctx, left, top, width, height, radius);
        ctx.fillStyle = style.backgroundColor; ctx.fill();
        ctx.shadowColor = "transparent";
        ctx.lineWidth = Math.max(1, parseFloat(style.borderTopWidth) || 1) * scaleX;
        ctx.strokeStyle = style.borderTopColor; ctx.stroke();
      } else {
        ctx.shadowColor = "rgba(30,24,10,0.22)"; ctx.shadowBlur = 2 * scaleY; ctx.shadowOffsetY = 2 * scaleY;
      }
      ctx.fillStyle = style.color;
      ctx.fillText(el.textContent || "", x, y, rect.width * scaleX * 0.95);
      ctx.restore();
    };
    function renderCaptureFrame(opacity) {
      const source = renderer.domElement, width = source.width, height = source.height;
      const stageRect = host.getBoundingClientRect();
      if (width < 8 || height < 8 || stageRect.width <= 0 || stageRect.height <= 0) return null;
      if (!captureCanvas) captureCanvas = document.createElement("canvas");
      if (captureCanvas.width !== width || captureCanvas.height !== height) { captureCanvas.width = width; captureCanvas.height = height; }
      const ctx = captureCanvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      const scaleX = width / stageRect.width, scaleY = height / stageRect.height;
      ctx.clearRect(0, 0, width, height);
      ctx.globalAlpha = clamp(opacity == null ? 1 : opacity, 0, 1);
      ctx.drawImage(source, 0, 0, width, height);
      if (getComputedStyle(zzz).display !== "none") {
        for (const span of zzz.querySelectorAll("span")) captureDomText(ctx, span, stageRect, scaleX, scaleY, opacity);
      }
      for (const chip of S.chips) captureDomText(ctx, chip.el, stageRect, scaleX, scaleY, opacity);
      return ctx.getImageData(0, 0, width, height);
    }

    /* ---------- 命中区域投影 ---------- */
    const hitBox = new THREE.Box3(), hitV = V(0, 0, 0);
    const hitRect = (box, pad) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
        hitV.set(x, y, z).project(camera);
        const px = (hitV.x + 1) / 2, py = (1 - hitV.y) / 2;
        if (px < x0) x0 = px; if (px > x1) x1 = px;
        if (py < y0) y0 = py; if (py > y1) y1 = py;
      }
      x0 = clamp(x0 - pad, 0, 1); y0 = clamp(y0 - pad, 0, 1); x1 = clamp(x1 + pad, 0, 1); y1 = clamp(y1 + pad, 0, 1);
      return [x0, y0, x1 - x0, y1 - y0];
    };
    const hitExpand = objs => {
      hitBox.makeEmpty();
      for (const o of objs) if (o) hitBox.expandByObject(o, true);
      return hitRect(hitBox, 0.012);
    };

    /* ---------- 对外 API ---------- */
    const plainTap = side => {
      const t = performance.now(), s = side === "Left" ? "R" : "L";
      wake(t);
      strike(s, (s === "L" ? -1 : 1) * rnd(0.45, 1.0), KB.z0 + rnd(0.35, 0.7), t, null);
    };

    const api = {
      setAfterRender(callback) { afterRender = callback; },
      captureFrame(opacity) { return renderCaptureFrame(opacity); },
      headSideAt(clientX, clientY) { return onHeadAt(clientX, clientY); },
      hitRegions() {
        if (!host.clientWidth || !host.clientHeight) return [];
        scene.updateMatrixWorld(true);
        const bodyObjs = [rig.group && rig.group.group, paws.L.rim, paws.L.core, paws.L.root, paws.L.foot, paws.R.rim, paws.R.core, paws.R.root, paws.R.foot];
        const regions = [
          hitExpand([rig.headMesh]),
          hitExpand(bodyObjs),
        ];
        if (showKeyboard && activeLayout) regions.push(hitExpand([activeLayout.group]));
        if (showMouse && activeLayout) regions.push(hitExpand([mouseGroup]));
        return regions;
      },
      setPointerNdc(x, y) { S.pointer = { x, y }; },
      setLayout(id) { applyLayout(id); },
      setMouseActive() { const t = performance.now(); wake(t); S.lastMouse = t; },
      nudgeMouse(dx, dy) { S.wigX = clamp(S.wigX + dx, -0.16, 0.16); S.wigZ = clamp(S.wigZ - dy, -0.12, 0.12); },
      setInput(keySet, buttonSet) {
        for (const code of shownKeys) if (!keySet.has(code)) { keyUp(code); downAt.delete(code); }
        if (followKeys) {
          for (const code of keySet) if (!shownKeys.has(code)) { keyDown(code); downAt.set(code, performance.now()); }
        }
        shownKeys = new Set(keySet);
        const t = performance.now(), n = buttonSet.size;
        if (n !== buttonsDown) { wake(t); S.lastMouse = t; S.mouseDown = n > 0; buttonsDown = n; buttonsAt = n > 0 ? t : 0; }
      },
      tap(side) {
        if (!followKeys) { plainTap(side); return; }
        const at = performance.now();
        window.setTimeout(() => { if (!dead && lastStrikeAt < at && !S.down.size && !shownKeys.size) plainTap(side); }, 45);
      },
      setOptions(o) {
        if ("showKeyboard" in o) { showKeyboard = !!o.showKeyboard; if (activeLayout) activeLayout.group.visible = showKeyboard; }
        if ("showMouse" in o) { showMouse = !!o.showMouse; mouseGroup.visible = showMouse; }
        if ("followKeys" in o) { followKeys = !!o.followKeys; if (!followKeys) { [...S.down.keys()].forEach(keyUp); shownKeys.clear(); downAt.clear(); } }
        if ("leftMouse" in o) setHanded(!!o.leftMouse);
        if ("sleepMinutes" in o && !(options.sleepMinutes > 0)) { SLEEP_AFTER = (+o.sleepMinutes > 0 ? clamp(+o.sleepMinutes, 1, 120) : 1e12) * 60000; }
        if ("idleActions" in o) { idleActions = !!o.idleActions; S.act = null; S.nextAct = performance.now() + rnd(6000, 11000); }
        if ("showKeyLabels" in o) { showKeyLabels = !!o.showKeyLabels; if (!showKeyLabels) S.chips.forEach(c => c.el.remove()); S.chips = []; }
      },
      mouseMoved() {
        const t = performance.now(); wake(t); S.lastMouse = t;
        S.wigX = clamp(S.wigX + rnd(-0.07, 0.07), -0.16, 0.16);
        S.wigZ = clamp(S.wigZ + rnd(-0.06, 0.06), -0.12, 0.12);
      },
      mouseWheel(dir) {
        const t = performance.now(); wake(t); S.lastMouse = t;
        S.wheelAt = t; S.wheelDir = Math.sign(dir) || 1;
        S.wigX = clamp(S.wigX + rnd(-0.02, 0.02), -0.16, 0.16);
      },
      clear() {
        wake(performance.now());
        [...S.down.keys()].forEach(keyUp);
        shownKeys.clear(); downAt.clear();
        buttonsDown = 0; buttonsAt = 0; S.mouseDown = false;
      },
      state() {
        const t = performance.now();
        return sleeping(t) ? "sleeping"
          : S.pet || t < S.happyUntil ? "petting"
            : t - S.lastKey < 3000 ? "typing"
              : showMouse && t - S.lastMouse < 2200 ? "mouse"
                : "idle";
      },
      idleAction() { return S.act || ""; },
      fastForwardToSleep() { S.sleepAt = performance.now(); S.lastKey = -1e9; S.lastMouse = -1e9; },
      debug: {
        forceAct(name) {
          const t = performance.now();
          S.act = name;
          S.actUntil = t + (ACT_MS[name] || 1600);
          S.nextAct = S.actUntil + 8000;
        },
        sleep() { S.sleepAt = performance.now(); S.act = null; },
        wake() { wake(performance.now()); },
      },
      destroy() {
        dead = true; afterRender = null;
        window.clearInterval(letGo);
        window.clearTimeout(pauseTimer);
        cancelAnimationFrame(raf);
        offs.forEach(f => f());
        S.chips.forEach(c => c.el.remove());
        zzz.remove();
        renderer.dispose();
        renderer.domElement.remove();
      },
    };

    if (manualRender) {
      const renderTimer = window.setInterval(() => { if (!dead) frame(); }, 33);
      const origDestroy = api.destroy;
      api.destroy = () => { window.clearInterval(renderTimer); origDestroy(); };
    } else {
      scheduleFrame();
    }
    return api;
  }

  global.PET3D = { create };
})(window);
