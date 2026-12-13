(function(g){ g.__RIG_MANIFEST_INLINE__ = {"canvas": 1440, "parts": [{"name": "body", "file": "body.png", "z": 10, "pivot": [719, 923]}, {"name": "hairBack", "file": "hair-back.png", "z": 5, "pivot": [702, 655]}, {"name": "head", "file": "head.png", "z": 20, "pivot": [761, 500]}, {"name": "beard", "file": "beard.png", "z": 22, "pivot": [708, 600]}, {"name": "whisk", "file": "whisk.png", "z": 25, "pivot": [579, 587]}, {"name": "armUpperL", "file": "arm-upper-L.png", "z": 15, "pivot": [581, 704]}, {"name": "armForeL", "file": "arm-fore-L.png", "z": 16, "pivot": [548, 792]}, {"name": "handL", "file": "hand-L.png", "z": 30, "pivot": [594, 604]}, {"name": "armUpperR", "file": "arm-upper-R.png", "z": 15, "pivot": [968, 706]}, {"name": "armForeR", "file": "arm-fore-R.png", "z": 16, "pivot": [939, 798]}, {"name": "handR", "file": "hand-R.png", "z": 30, "pivot": [882, 743]}, {"name": "book", "file": "book.png", "z": 18, "pivot": [845, 705]}], "anchors": {"neck": [719, 560], "eyeCenter": [719, 500], "wristL": [594, 604], "wristR": [882, 743], "shoulderL": [600, 640], "shoulderR": [840, 640]}, "patches": []}; })(typeof window!=="undefined"?window:globalThis);
/*!
 * 木雁山人 · 桌面仙人 —— 2D 降级渲染路径（保留）
 *
 * 本文件是 3D 引擎（public/vendor/pet3d.js）不可用时的回退实现，由
 * window.createDaoshi2D(host, options) 暴露，不要直接被外壳调用。
 * 内容与早期 2D 分层骨骼/sprite 实现一致：rig 模式读取 /rig/manifest.json
 * 按部件叠图，sprite 回退用 public/poses 整图；接口语义保持一致（setInput / hitRegions / headSideAt / captureFrame …）。
 *
 * 画面坐标固定在 660×480 的虚拟画布上，按窗口等比缩放并居中。
 */
window.createDaoshi2D = function (host, options) {
  "use strict";
  options = options || {};

  const DATA = window.DAOSHI_LAYOUTS;
  if (!DATA) throw new Error("keyboard layout data is missing");

  /* ================= 画布 ================= */
  const VW = 660;
  const VH = 480;
  const CX = 330; // 画面中线

  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute;left:0;top:0;display:block;touch-action:none;";
  host.appendChild(canvas);
  const ctx = canvas.getContext("2d");

  let stageW = 0;
  let stageH = 0;
  let scale = 1;
  let offX = 0;
  let offY = 0;
  let dpr = 1;

  function resize() {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!w || !h) return false;
    dpr = 1; // 固定 1，避免透明窗口 DPI 缩放导致绘制坐标系错位
    const pw = Math.max(8, Math.round(w * dpr));
    const ph = Math.max(8, Math.round(h * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    stageW = w;
    stageH = h;
    scale = Math.min(w / VW, h / VH);
    offX = (w - VW * scale) / 2;
    offY = (h - VH * scale) / 2;
    return true;
  }

  /* ================= 小工具 ================= */
  const now = () => performance.now();
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mix = (a, b, t) => a + (b - a) * t;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const easeOut = (u) => 1 - (1 - u) * (1 - u);
  const easeIn = (u) => u * u;
  const smooth = (u) => u * u * (3 - 2 * u);
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mixColor = (a, b, t) => {
    const x = hex(a);
    const y = hex(b);
    return `rgb(${x.map((v, i) => Math.round(mix(v, y[i], t))).join(",")})`;
  };
  const rr = (x, y, w, h, r) => {
    const q = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + q, y);
    ctx.arcTo(x + w, y, x + w, y + h, q);
    ctx.arcTo(x + w, y + h, x, y + h, q);
    ctx.arcTo(x, y + h, x, y, q);
    ctx.arcTo(x, y, x + w, y, q);
    ctx.closePath();
  };
  const ellipse = (x, y, rx, ry, rot = 0) => {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
  };
  const fillStroke = (fill, stroke, lw = 2.2) => {
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      ctx.stroke();
    }
  };

  /* ================= 美术与构图常量 ================= */
  // 姿势图目录（另一路重绘 poses2 时只改这一个常量即可）
  const SPRITE_DIR = "/poses";
  const RIG_MANIFEST = "/rig/manifest.json";

  // 人物构图：内容高度占舞台 78%~84%，横向略偏右，脚靠近舞台底边
  const FIG_H_RATIO = 0.815;
  const FIG_X_OFFSET = 22;
  const FEET_Y = VH - 24;
  // 键盘是左下角道具：宽度不超过舞台 46%，带一点微旋转，允许被下边缘裁切
  const KB_MAX_W = VW * 0.46;
  const KB_ROT = -0.08;
  const KB_PAD = 7;

  // 动作切换弧线：预备（下沉收缩）→ 落位（交叉换图）→ 回弹（轻微过冲）
  const POSE_PREP_MS = 130;
  const POSE_SWAP_MS = 130;
  const POSE_SETTLE_MS = 170;

  // 头身分切（sprite 回退模式用）：切在包围盒高度的 40% 处，上下羽化
  const HEAD_CUT_RATIO = 0.40;
  const HEAD_LAG_MS = 120; // 头部相对身体的滞后时间

  // 眨眼：90~130ms 一次，间隔 2.5~6.5s，偶尔连眨两下
  const BLINK_MIN = 2500;
  const BLINK_MAX = 6500;
  const BLINK_MIN_DUR = 90;
  const BLINK_MAX_DUR = 130;

  // 纸面手绘配色：暖白纸色 + 暖灰墨线，最多两个明暗层级
  const C = {
    ink: "#5b5348",
    inkSoft: "rgba(91,83,72,0.55)",
    keyPlain: "#f7f1e3",
    keyMod: "#e9e3d3",
    keyAccent: "#d98a6a",
    keyHit: "#f0c66f",
    chip: "#fffdf5",
    hairLine: "#a9b3b5",
    shadow: "rgba(58,52,40,0.14)",
    deskWash: "rgba(116,104,86,0.06)",
    keyShade: "rgba(91,83,72,0.08)",
  };
  const FONT = '"PingFang SC","Microsoft YaHei UI","Microsoft YaHei",system-ui,sans-serif';

  /* ================= 姿势表 ================= */
  const POSES = {
    idle: "a1",
    smile: "a2",
    squint: "a3",
    rest: "a4",
    divine: "a5",
    beard: "a6",
    book: "b1",
    stretch: "b2",
    yawn: "b3",
    bow: "b4",
    lookL: "b5",
    lookR: "b6",
  };

  /* ================= 工具：alpha 包围盒测量 ================= */
  function measureAlpha(img) {
    if (!img || !img.naturalWidth) return null;
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    let d;
    try {
      d = g.getImageData(0, 0, c.width, c.height).data;
    } catch (e) {
      return null;
    }
    const w = c.width;
    const h = c.height;
    let l = w;
    let r = 0;
    let t = h;
    let b = 0;
    let any = false;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (d[(y * w + x) * 4 + 3] > 10) {
          any = true;
          if (x < l) l = x;
          if (x > r) r = x;
          if (y < t) t = y;
          if (y > b) b = y;
        }
      }
    }
    if (!any) return null;
    return { l, t, r, b, w: r - l + 1, h: b - t + 1, cx: (l + r) / 2, bb: b };
  }

  /* ================= sprite 回退资源 ================= */
  // 每张整图加载后实测 alpha 包围盒，并按头身分切出两层（羽化过渡），
  // 这样回退模式也能做头部跟随与滞后，而不是整张图一起动。
  const spriteRecs = new Map();

  function splitLayers(img, bbox) {
    const cutY = bbox.t + bbox.h * HEAD_CUT_RATIO;
    const feather = bbox.h * 0.07;
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const make = (keepTop) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      g.globalCompositeOperation = "destination-in";
      const grd = g.createLinearGradient(0, cutY - feather, 0, cutY + feather);
      if (keepTop) {
        grd.addColorStop(0, "rgba(0,0,0,1)");
        grd.addColorStop(1, "rgba(0,0,0,0)");
      } else {
        grd.addColorStop(0, "rgba(0,0,0,0)");
        grd.addColorStop(1, "rgba(0,0,0,1)");
      }
      g.fillStyle = grd;
      g.fillRect(0, 0, w, h);
      return c;
    };
    return { headC: make(true), bodyC: make(false), cutY };
  }

  function spriteRec(name) {
    const f = POSES[name] || POSES.idle;
    let rec = spriteRecs.get(f);
    if (!rec) {
      const img = new Image();
      img.decoding = "async";
      rec = { img, loaded: false, bbox: null, headC: null, bodyC: null, cutY: 0 };
      img.onload = () => {
        rec.bbox = measureAlpha(img) || { l: 0, t: 0, r: img.naturalWidth - 1, b: img.naturalHeight - 1, w: img.naturalWidth, h: img.naturalHeight, cx: img.naturalWidth / 2, bb: img.naturalHeight - 1 };
        const layers = splitLayers(img, rec.bbox);
        rec.headC = layers.headC;
        rec.bodyC = layers.bodyC;
        rec.cutY = layers.cutY;
        rec.loaded = true;
      };
      img.onerror = () => {
        rec.loaded = false;
      };
      img.src = `${SPRITE_DIR}/${f}.png`;
      spriteRecs.set(f, rec);
    }
    return rec;
  }
  Object.keys(POSES).forEach((k) => spriteRec(k));

  /* ================= rig 分层资源 ================= */
  // 素材契约：manifest.json 里 parts 每项 { name, file, z, pivot:[x,y] }，
  // anchors 给肩/肘/腕/颈/眼/嘴的 1440 画布像素坐标；patches 给面部补丁。
  const rig = {
    state: "loading", // loading | ready | sprite
    canvas: 1440,
    parts: [],
    partsMap: {},
    patches: [],
    patchesMap: {},
    anchors: {},
    bbox: null,
  };

  function rigPart(name) {
    return rig.partsMap[name] || null;
  }

  function loadRig() {
    let controller = null;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      const body = rigPart("body");
      if (!body || !body.loaded) {
        rig.state = "sprite";
        return;
      }
      // 实测各部件 alpha 包围盒的并集，落位不依赖写死的人物尺寸
      let l = rig.canvas;
      let t = rig.canvas;
      let r = 0;
      let b = 0;
      let any = false;
      for (const p of rig.parts) {
        if (!p.loaded) continue;
        const bb = measureAlpha(p.img);
        if (!bb) continue;
        any = true;
        l = Math.min(l, bb.l);
        t = Math.min(t, bb.t);
        r = Math.max(r, bb.r);
        b = Math.max(b, bb.b);
      }
      rig.bbox = any
        ? { l, t, r, b, w: r - l + 1, h: b - t + 1, cx: (l + r) / 2, bb: b }
        : { l: 0, t: 0, r: rig.canvas - 1, b: rig.canvas - 1, w: rig.canvas, h: rig.canvas, cx: rig.canvas / 2, bb: rig.canvas - 1 };
      rig.state = "ready";
    };

    const boot = async () => {
      try {
        let m = null;
        if (global.__RIG_MANIFEST_INLINE__) {
          m = global.__RIG_MANIFEST_INLINE__;
        } else {
          controller = new AbortController();
          const timer = window.setTimeout(() => controller.abort(), 4000);
          const res = await fetch(RIG_MANIFEST, { cache: "no-store", signal: controller.signal });
          window.clearTimeout(timer);
          if (!res.ok) throw new Error(`manifest ${res.status}`);
          m = await res.json();
        }
        if (!m || !Array.isArray(m.parts) || !m.parts.length) throw new Error("bad manifest");
        rig.canvas = m.canvas || 1440;
        rig.anchors = m.anchors || {};
        rig.parts = m.parts.map((p) => ({
          name: p.name,
          file: p.file,
          z: p.z == null ? 10 : p.z,
          pivot: Array.isArray(p.pivot) && p.pivot.length === 2 ? p.pivot : [rig.canvas / 2, rig.canvas / 2],
          img: new Image(),
          loaded: false,
          err: false,
        }));
        rig.patches = (m.patches || []).map((p) => ({
          name: p.name,
          file: p.file,
          anchor: p.anchor || "eyeCenter",
          mask: Array.isArray(p.mask) && p.mask.length === 4 ? p.mask : null,
          img: new Image(),
          loaded: false,
          err: false,
          masked: null,
        }));
        rig.parts.forEach((p) => (rig.partsMap[p.name] = p));
        rig.patches.forEach((p) => (rig.patchesMap[p.name] = p));
        const all = [...rig.parts, ...rig.patches];
        let done = 0;
        const step = () => {
          done += 1;
          if (done >= all.length) finish();
        };
        all.forEach((p) => {
          p.img.onload = () => {
            p.loaded = true;
            step();
          };
          p.img.onerror = () => {
            p.err = true;
            step();
          };
          p.img.src = `/rig/${p.file}`;
        });
        if (!all.length) finish();
        window.setTimeout(finish, 5000); // 兜底：个别部件超时就按已有的画
      } catch (e) {
        rig.state = "sprite";
      }
    };
    void boot();
  }

  const renderMode = () => (rig.state === "ready" ? "rig" : "sprite");

  /* ================= 键盘布局与桌面摆放 ================= */
  const MOUSE_W = 32;
  const MOUSE_H = 46;
  const MOUSE_GAP = 20;

  function buildLayout(id) {
    const meta = DATA.meta[id] || DATA.meta["65"];
    const specs = DATA.layouts[id] || DATA.layouts["65"];
    const unit = Math.min(24, KB_MAX_W / meta.units);
    const keys = new Map();
    for (const s of specs) {
      const span = s.rowSpan || 1;
      const wide = s.uWidth > 1 && s.code !== "Space";
      const base = s.accent === "accent"
        ? C.keyAccent
        : s.accent === "mod"
          ? C.keyMod
          : s.accent === "plain"
            ? C.keyPlain
            : s.code === "Enter" || s.code === "Backquote"
              ? C.keyAccent
              : wide || /^(Alt|Meta|Control)/.test(s.code)
                ? C.keyMod
                : C.keyPlain;
      keys.set(s.code, {
        code: s.code,
        label: s.label,
        // 键盘朝向仙人：画面上是旋转 180° 的样子（空格靠近他，Esc/F 区靠近观众）。
        x: (meta.units - (s.uStart + s.uWidth / 2)) * unit,
        y: (meta.rows - (s.rowY + span / 2)) * unit,
        w: s.uWidth * unit - 2.4,
        h: span * unit - 2.4,
        base,
        down: false,
        glow: 0,
        px: 0,
        py: 0,
      });
    }
    return { id, unit, kbW: meta.units * unit, kbH: meta.rows * unit, keys };
  }

  const LAYOUTS = { 65: buildLayout("65"), 98: buildLayout("98"), 104: buildLayout("104") };
  let activeLayout = LAYOUTS["65"];
  let keys = activeLayout.keys;

  let showKeyboard = true;
  let showMouse = true;
  let followKeys = false;
  let showKeyLabels = true;
  let idleActions = options.idleActions !== false;
  let SLEEP_AFTER = (options.sleepMinutes > 0 ? clamp(+options.sleepMinutes, 1, 120) : 5) * 60000;
  let DESK_DIR = 1;
  let kbLeft = 0;
  let kbTop = 0;
  let kbCx = 0;
  let kbCy = 0;
  let kbW = 0;
  let kbH = 0;
  let mouseBaseX = 0;
  let mouseBaseY = 0;
  let feetY = FEET_Y;

  function placeDesk() {
    const L = activeLayout;
    kbW = L.kbW;
    kbH = L.kbH;
    // 键盘缩在画面左下角，允许被下边缘裁掉一点
    kbCx = 40 + kbW / 2;
    kbCy = VH - kbH / 2 - 18;
    kbLeft = kbCx - kbW / 2;
    kbTop = kbCy - kbH / 2;
    for (const k of L.keys.values()) {
      k.px = kbLeft + k.x;
      k.py = kbTop + KB_PAD + k.y;
    }
    mouseBaseX = kbCx - DESK_DIR * (L.kbW / 2 + KB_PAD + MOUSE_GAP + MOUSE_W / 2);
    mouseBaseY = kbTop + KB_PAD + L.kbH * 0.52;
    feetY = FEET_Y;
  }

  function setHanded(leftMouse) {
    DESK_DIR = leftMouse ? -1 : 1;
    placeDesk();
  }

  function applyLayout(id) {
    const next = LAYOUTS[id] || LAYOUTS["65"];
    for (const code of [...S.down.keys()]) keyUp(code);
    shownKeys = new Set();
    downAt.clear();
    for (const layout of Object.values(LAYOUTS)) {
      for (const k of layout.keys.values()) {
        k.down = false;
        k.glow = 0;
      }
    }
    activeLayout = next;
    keys = next.keys;
    placeDesk();
    S.wigX = 0;
    S.wigY = 0;
    S.lastMouse = -1e9;
  }

  /* ================= 状态 ================= */
  const S = {
    lastInput: now(),
    lastKey: -1e9,
    lastMouse: -1e9,
    lastGazeOffset: 0,
    sleepAt: 0,
    pet: false,
    petSide: 1,
    happyUntil: 0,
    pointer: null,
    gazeX: 0,
    gazeY: 0,
    headRot: 0,
    headYaw: 0,
    act: null,
    actStart: 0,
    actUntil: 0,
    nextAct: now() + 6000,
    mouseDown: false,
    wheelAt: -1e9,
    wheelDir: 1,
    wigX: 0,
    wigY: 0,
    jolt: -1e9,
    chips: [],
    clouds: [],
    nextCloud: 0,
    smileUntil: 0,
    nextSmile: 0,
    down: new Map(),
    blink: { at: -1e9, dur: 110, next: now() + rnd(BLINK_MIN, BLINK_MAX), double: 0, secondAt: 0 },
    smileU: 0,
    events: [],
  };
  const sleeping = (t) => S.sleepAt !== 0 && t > S.sleepAt;

  const ACT_MS = { beard: 3400, book: 3800, divine: 4600, stretch: 2600, yawn: 2300, sway: 3600, lookL: 1500, lookR: 1500, bow: 2200 };
  const ACT_POOL = ["beard", "beard", "book", "divine", "divine", "stretch", "yawn", "sway", "lookL", "lookR", "bow"];

  let dead = false;
  let raf = 0;
  let timer = 0;
  let renderTimer = 0;
  let afterRender = null;
  let lastFrameAt = now();
  let debugTicks = 0;

  function wake(t) {
    if (S.sleepAt) {
      S.sleepAt = 0;
      S.jolt = t;
    }
    S.lastInput = t;
    S.act = null;
    S.nextAct = t + rnd(6000, 11000);
  }

  /* ================= 按键 ================= */
  const LEFT_HAND = new Set([
    "Escape", "F1", "F2", "F3", "F4", "F5", "Backquote", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5",
    "Tab", "KeyQ", "KeyW", "KeyE", "KeyR", "KeyT", "CapsLock", "KeyA", "KeyS", "KeyD", "KeyF", "KeyG",
    "ShiftLeft", "KeyZ", "KeyX", "KeyC", "KeyV", "KeyB", "ControlLeft", "AltLeft", "MetaLeft",
  ]);
  const handFor = (code) => (LEFT_HAND.has(code) ? "R" : "L");

  let shownKeys = new Set();
  let buttonsDown = 0;
  let buttonsAt = 0;
  let lastStrikeAt = -1e9;
  const downAt = new Map();

  function keyDown(code, t = now()) {
    if (S.down.has(code)) return;
    wake(t);
    const k = keys.get(code) || null;
    S.lastGazeOffset = k ? k.px - kbCx : 0;
    S.down.set(code, handFor(code));
    S.lastKey = t;
    lastStrikeAt = t;
    S.events.push({ code, down: true, t });
    if (k) {
      k.glow = 1;
      k.down = true;
      if (showKeyLabels) S.chips.push({ label: k.label, x: k.px, y: k.py - 6, code: k.code, born: t, gone: 0 });
    }
  }

  function keyUp(code) {
    const side = S.down.get(code);
    if (!side) return;
    S.down.delete(code);
    const k = keys.get(code);
    if (k) k.down = false;
    S.events.push({ code, down: false, t: now() });
    const chip = S.chips.find((c) => c.code === code && !c.gone);
    if (chip) chip.gone = now();
  }

  // 系统偶尔不报告按键松开（比如 macOS 上按住 Command 时松开其它键），所以按键会自己弹起。
  const letGo = window.setInterval(() => {
    const t = now();
    for (const [code, at] of downAt) {
      if (t - at > 1400) {
        keyUp(code);
        downAt.delete(code);
      }
    }
    if (S.mouseDown && buttonsAt && t - buttonsAt > 1400) S.mouseDown = false;
  }, 200);

  function plainTap(side) {
    const t = now();
    wake(t);
    S.lastKey = t;
    lastStrikeAt = t;
  }

  /* ================= 指针 ================= */
  const offs = [];
  const on = (target, type, fn, opt) => {
    target.addEventListener(type, fn, opt);
    offs.push(() => target.removeEventListener(type, fn, opt));
  };

  const toVirtual = (clientX, clientY) => {
    const r = canvas.getBoundingClientRect();
    return {
      x: (clientX - r.left - offX) / scale,
      y: (clientY - r.top - offY) / scale,
    };
  };

  const HEAD_RX = 70;
  const HEAD_RY = 72;

  const headAt = (clientX, clientY) => {
    if (!stageW) return 0;
    const p = toVirtual(clientX, clientY);
    const dx = (p.x - pose.headX) / HEAD_RX;
    const dy = (p.y - (pose.headY - 4)) / HEAD_RY;
    if (dx * dx + dy * dy > 1) return 0;
    return p.x < pose.headX ? -1 : 1;
  };

  on(canvas, "pointerdown", (e) => {
    if (e.button !== 0) return;
    const t = now();
    const side = headAt(e.clientX, e.clientY);
    wake(t);
    if (!side) return;
    S.pet = true;
    S.petSide = side;
    S.happyUntil = 1e15;
  });
  const endPet = () => {
    if (!S.pet) return;
    S.pet = false;
    S.happyUntil = now() + 800;
  };
  on(canvas, "pointerup", endPet);
  on(canvas, "pointercancel", endPet);
  on(canvas, "pointerleave", endPet);
  on(canvas, "pointermove", (e) => {
    const r = host.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      S.pointer = { x: clamp(((e.clientX - r.left) / r.width) * 2 - 1, -1, 1), y: clamp(((e.clientY - r.top) / r.height) * 2 - 1, -1, 1) };
    }
    if (e.pointerType === "touch") return;
    const t = now();
    wake(t);
    S.lastMouse = t;
  });

  /* ================= 姿势与帧状态 ================= */
  const pose = {
    headX: CX,
    headY: 130,
    headRot: 0,
    bodyLift: 0,
    headLift: 0,
    asleep: false,
    taiji: 0,
    name: "idle",
    prev: "idle",
    at: -1e9,
    active: false,
  };

  function pickPose(t, asleep, typing, mousing, happy) {
    const act = S.act;
    if (asleep) return "rest";
    if (act) {
      if (act === "sway") return "smile";
      // 左看/右看只转头，不换整身图（头部层做水平位移与旋转）
      if (act === "lookL" || act === "lookR") return "idle";
      if (POSES[act]) return act;
    }
    if (happy) return "squint";
    if (mousing) return "idle";
    if (typing) return "idle";
    return t < S.smileUntil ? "smile" : "idle";
  }

  // 头部滞后历史：头跟着身子慢半拍
  const lagHist = [];
  function laggedLift(t, cur) {
    const target = t - HEAD_LAG_MS;
    for (let i = lagHist.length - 1; i >= 0; i -= 1) {
      if (lagHist[i].t <= target) return lagHist[i].lift;
    }
    return cur;
  }

  // 每帧共享给 RIG_ANIM / RIG_ARMS 的上下文
  const animCtx = {
    t: 0,
    dt: 0.016,
    asleep: false,
    gazeX: 0,
    gazeY: 0,
    act: null,
    actU: 0,
    breath: 0,
    bodyLift: 0,
    headLift: 0,
    pet: false,
    happy: false,
    blinkU: 0,
    smileU: 0,
    headYaw: 0,
    stretch: 0,
    bodySway: 0,
    bodySx: 1,
    bodySy: 1,
    trans: { u: 0, prep: 1, swap: 1, settle: 1 },
  };

  function update(t, dt) {
    const k = (rate) => 1 - Math.exp(-dt * rate);

    if (!S.sleepAt && SLEEP_AFTER < 1e11 && t - S.lastInput > SLEEP_AFTER) {
      S.sleepAt = t;
      S.act = null;
    }
    const asleep = sleeping(t);
    const typing = t - S.lastKey < 2600;
    const mousing = showMouse && t - S.lastMouse < 2200;

    if (idleActions && !S.act && !asleep && !typing && !mousing && !S.pet && t - S.lastInput > 3500 && t > S.nextAct) {
      S.act = ACT_POOL[Math.floor(Math.random() * ACT_POOL.length)];
      S.actStart = t;
      S.actUntil = t + (ACT_MS[S.act] || 1600);
      S.nextAct = t + rnd(9000, 16000);
    }
    if (S.act && (t > S.actUntil || asleep || S.pet || typing || mousing)) S.act = null;
    const act = S.act;
    const actU = act ? clamp((t - S.actStart) / (ACT_MS[act] || 1600), 0, 1) : 0;

    for (const key of keys.values()) {
      if (key.glow > 0.01) key.glow *= Math.exp(-dt / 110);
      else key.glow = 0;
    }

    // 眼神
    let gx = 0;
    let gy = 0;
    if (mousing && S.pointer) {
      gx = S.pointer.x * 3.2;
      gy = S.pointer.y * 2.2;
    } else if (typing) {
      gx = clamp(S.lastGazeOffset / 70, -1, 1) * 3.2;
      gy = 2.4;
    } else if (act === "lookL") gx = -4.4;
    else if (act === "lookR") gx = 4.4;
    S.gazeX += (gx - S.gazeX) * k(10);
    S.gazeY += (gy - S.gazeY) * k(10);

    // 头转方向（b5/b6 只动头）
    const yawTarget = act === "lookL" ? -1 : act === "lookR" ? 1 : 0;
    S.headYaw += (yawTarget - S.headYaw) * k(9);

    // 身体倾斜
    const happy = S.pet || t < S.happyUntil;
    let rot = S.gazeX * 0.9;
    if (act === "sway") rot += Math.sin((t - S.actStart) / 340) * 5;
    if (S.pet) rot += S.petSide * 6;
    else if (t < S.happyUntil) rot += S.petSide * 4 * ((S.happyUntil - t) / 800);
    if (asleep) rot += 6;
    S.headRot += (rot - S.headRot) * k(9);

    const breath = Math.sin(t / (asleep ? 1500 : 900));
    const dip = t - S.jolt < 170 ? Math.sin(((t - S.jolt) / 170) * Math.PI) * 2.2 : 0;
    const stretch = act === "stretch" ? Math.sin(actU * Math.PI) : 0;

    // 呼吸只作用于 body 层纵向缩放；头单独一层、相位滞后
    const bodySx = 1 - breath * 0.006 - stretch * 0.012;
    const bodySy = 1 + breath * 0.010 + stretch * 0.03;
    const bodyLift = breath * 1.2 + (asleep ? 3 : 0) - stretch * 5 + dip;

    lagHist.push({ t, lift: bodyLift });
    while (lagHist.length > 2 && lagHist[0].t < t - HEAD_LAG_MS - 250) lagHist.shift();
    const headLift = mix(laggedLift(t, bodyLift), bodyLift, 0.25);

    pose.asleep = asleep;
    pose.headRot = S.headRot;
    pose.bodyLift = bodyLift;
    pose.headLift = headLift;
    pose.taiji += ((act === "divine" ? Math.min(1, Math.min(actU, 1 - actU) * 6) : 0) - pose.taiji) * k(10);

    // 眨眼调度
    const bl = S.blink;
    if (bl.double > 0 && t >= bl.secondAt) {
      bl.at = t;
      bl.dur = rnd(BLINK_MIN_DUR, BLINK_MAX_DUR);
      bl.double -= 1;
    } else if (t >= bl.next) {
      bl.at = t;
      bl.dur = rnd(BLINK_MIN_DUR, BLINK_MAX_DUR);
      if (Math.random() < 0.35) bl.double = 1;
    }
    const blinkU = clamp((t - bl.at) / bl.dur, 0, 1);
    if (blinkU >= 1) {
      if (bl.double > 0) {
        bl.secondAt = t + 150;
      } else {
        bl.next = t + rnd(BLINK_MIN, BLINK_MAX);
      }
    }

    // 微笑强度（嘴巴补丁用）
    const smileTarget = S.pet || happy ? 1 : t < S.smileUntil ? 0.6 : 0;
    S.smileU += (smileTarget - S.smileU) * k(8);

    // 闲下来的时候时不时笑一下，别一直板着脸
    if (!S.act && !asleep && !typing && !mousing && !S.pet && t > S.nextSmile) {
      S.smileUntil = t + 1900;
      S.nextSmile = t + rnd(13000, 26000);
    }

    // 换姿势：记录切换时刻，绘制阶段按弧线推进
    const want = pickPose(t, asleep, typing, mousing, happy);
    if (want !== pose.name) {
      pose.prev = pose.name;
      pose.name = want;
      pose.at = t;
      pose.active = true;
    }
    const q = t - pose.at;
    const prep = clamp(q / POSE_PREP_MS, 0, 1);
    const swap = clamp((q - POSE_PREP_MS) / POSE_SWAP_MS, 0, 1);
    const settle = clamp((q - POSE_PREP_MS - POSE_SWAP_MS) / POSE_SETTLE_MS, 0, 1);
    if (settle >= 1) pose.active = false;

    animCtx.t = t;
    animCtx.dt = dt;
    animCtx.asleep = asleep;
    animCtx.gazeX = S.gazeX;
    animCtx.gazeY = S.gazeY;
    animCtx.act = act;
    animCtx.actU = actU;
    animCtx.breath = breath;
    animCtx.bodyLift = bodyLift;
    animCtx.headLift = headLift;
    animCtx.pet = S.pet;
    animCtx.happy = happy;
    animCtx.blinkU = blinkU;
    animCtx.smileU = S.smileU;
    animCtx.headYaw = S.headYaw;
    animCtx.stretch = stretch;
    animCtx.bodySway = S.headRot * 0.16;
    animCtx.bodySx = bodySx;
    animCtx.bodySy = bodySy;
    animCtx.trans = { u: clamp(q / (POSE_PREP_MS + POSE_SWAP_MS + POSE_SETTLE_MS), 0, 1), prep, swap, settle };

    // 头/身的几何（命中区、气泡、Z 都靠它）——在绘制前按当前模式填好
    const geo = currentGeo();
    const headAnchor = headAnchorPoint(geo);
    pose.headX = figX() + S.gazeX * 1.1 + S.headYaw * 6;
    pose.headY = headAnchor.y + headLift * 0.35;

    if (S.pet && t > S.nextCloud) {
      S.clouds.push({ x: pose.headX + rnd(-44, 44), y: pose.headY - 46, born: t, seed: rnd(0, 6.28) });
      S.nextCloud = t + 430;
    }

    const busy = t - S.lastInput < 4000 || t - S.lastMouse < 2600 || S.act || S.pet || S.chips.length || S.clouds.length || pose.taiji > 0.02;
    return busy;
  }

  /* ================= 几何换算 ================= */
  function figX() {
    return CX + FIG_X_OFFSET;
  }

  // 当前模式下人物内容包围盒（源像素），rig 用实测并集，sprite 用整图实测
  function currentBbox() {
    if (renderMode() === "rig" && rig.bbox) return rig.bbox;
    const rec = spriteRec(pose.name);
    return rec.bbox || { l: 0, t: 0, r: 719, b: 719, w: 720, h: 720, cx: 360, bb: 719 };
  }

  function currentGeo() {
    const bb = currentBbox();
    const u = (FIG_H_RATIO * VH) / bb.h;
    return { bb, u, figX: figX(), feetY };
  }

  // 源像素 → 虚拟坐标
  function Xof(geo, x) {
    return geo.figX + (x - geo.bb.cx) * geo.u;
  }
  function Yof(geo, y) {
    return geo.feetY + (y - geo.bb.bb) * geo.u;
  }

  function headAnchorPoint(geo) {
    if (renderMode() === "rig") {
      const neck = rig.anchors.neck;
      if (Array.isArray(neck) && neck.length === 2) return { x: Xof(geo, neck[0]), y: Yof(geo, neck[1]) };
      const head = rigPart("head");
      if (head) return { x: Xof(geo, head.pivot[0]), y: Yof(geo, head.pivot[1]) };
    }
    const rec = spriteRec(pose.name);
    if (rec.cutY) return { x: Xof(geo, rec.bbox.cx), y: Yof(geo, rec.cutY) };
    return { x: geo.figX, y: geo.feetY - geo.bb.h * geo.u * 0.6 };
  }

  /* ================= 动画库容错接入 ================= */
  // RIG_ANIM.sample(ctx) → { body, head, armL, armR, whisk, book, eyes:{lid,gx,gy,smile}, alpha }
  // RIG_ARMS.update(ctx) → { L:{upper, fore, hand:{x,y,rot,state,idx,thumb}}, R:{...} }
  const animLib = () => window.RIG_ANIM || null;
  const armsLib = () => window.RIG_ARMS || null;

  function defaultAnim() {
    const settle = animCtx.trans.settle;
    const settleScale = 1 + 0.022 * Math.sin(settle * Math.PI) * (1 - settle * 0.35);
    const settleDy = -2.5 * Math.sin(settle * Math.PI);
    return {
      body: {
        dx: 0,
        dy: animCtx.bodyLift * 0.35 + settleDy,
        rot: animCtx.bodySway,
        sx: animCtx.bodySx * settleScale,
        sy: animCtx.bodySy * settleScale,
      },
      head: { dx: animCtx.gazeX * 4 + animCtx.headYaw * 6, dy: animCtx.headLift * 0.35, rot: animCtx.gazeX * 4 + animCtx.headYaw * 6, sx: 1, sy: 1 },
      armL: { rot: 0 },
      armR: { rot: 0 },
      whisk: { dx: 0, dy: Math.sin(animCtx.t / 700) * 1.5 },
      book: {},
      eyes: { lid: animCtx.blinkU, gx: animCtx.gazeX, gy: animCtx.gazeY, smile: animCtx.smileU },
      alpha: 1,
    };
  }

  function sampleAnim() {
    const lib = animLib();
    if (lib && typeof lib.sample === "function") {
      try {
        return lib.sample(animCtx) || {};
      } catch (e) {
        return defaultAnim();
      }
    }
    return defaultAnim();
  }

  function sampleArms() {
    const lib = armsLib();
    if (lib && typeof lib.update === "function") {
      try {
        return lib.update(animCtx) || null;
      } catch (e) {
        return null;
      }
    }
    return null;
  }

  /* ================= 绘制：台面 / 阴影 / 键盘 / 鼠标 ================= */
  function drawDesk() {
    if (!showKeyboard && !showMouse) return;
    ctx.save();
    ellipse(kbCx, kbCy + kbH * 0.2, kbW * 0.62, kbH * 0.85);
    ctx.fillStyle = C.deskWash;
    ctx.fill();
    ctx.restore();
  }

  function drawContactShadow() {
    const geo = currentGeo();
    const rx = geo.bb.w * geo.u * 0.42;
    ctx.save();
    ellipse(geo.figX, feetY + 8, rx, 14);
    ctx.fillStyle = C.shadow;
    ctx.fill();
    ellipse(geo.figX, feetY + 6, rx * 0.6, 8);
    ctx.fillStyle = "rgba(58,52,40,0.08)";
    ctx.fill();
    ctx.restore();
  }

  function drawKeyboard() {
    if (!showKeyboard) return;
    const L = activeLayout;
    ctx.save();
    ctx.translate(kbCx, kbCy);
    ctx.rotate(KB_ROT);
    ctx.translate(-kbCx, -kbCy);

    // 纸面底盘：暖白纸色 + 暖灰墨线，无硬黑描边、无重投影
    rr(kbLeft - KB_PAD, kbTop, L.kbW + KB_PAD * 2, L.kbH + KB_PAD * 2, 10);
    fillStroke(C.keyMod, C.ink, 1.4);

    for (const k of L.keys.values()) {
      const press = k.down ? 1.6 : 0;
      const color = k.glow > 0.01 ? mixColor(k.base, C.keyHit, Math.min(1, k.glow)) : k.base;
      rr(k.px - k.w / 2, k.py - k.h / 2 + press, k.w, k.h, 4);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = C.inkSoft;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      // 第二个明暗层级：键面下半条极淡的墨色水洗
      if (!k.down) {
        rr(k.px - k.w / 2 + 1.5, k.py + k.h / 2 - Math.min(5, k.h * 0.3), k.w - 3, Math.min(5, k.h * 0.3), 3);
        ctx.fillStyle = C.keyShade;
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawMouse() {
    if (!showMouse) return;
    const mx = mouseBaseX + S.wigX;
    const my = mouseBaseY + S.wigY + (S.mouseDown ? 2 : 0);
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(KB_ROT);
    ctx.translate(-mx, -my);
    ellipse(mx, my, MOUSE_W / 2, MOUSE_H / 2);
    fillStroke(C.keyPlain, C.ink, 1.5);
    ctx.beginPath();
    ctx.moveTo(mx, my - MOUSE_H / 2 + 2);
    ctx.lineTo(mx, my - 2);
    ctx.moveTo(mx - MOUSE_W / 2 + 2, my - 2);
    ctx.lineTo(mx + MOUSE_W / 2 - 2, my - 2);
    ctx.strokeStyle = C.inkSoft;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    const wheel = Math.max(0, 1 - (now() - S.wheelAt) / 380);
    rr(mx - 2.6, my - MOUSE_H / 2 + 7 + S.wheelDir * wheel * 3, 5.2, 10, 2.6);
    fillStroke(wheel > 0.02 ? mixColor("#8ba2a7", C.keyHit, wheel) : "#8ba2a7", C.inkSoft, 1.1);
    ctx.restore();
  }

  /* ================= 绘制：rig 分层骨架 ================= */
  function partTransform(partName, anim, armSide) {
    if (partName === "body") return anim.body || {};
    if (partName === "head") return anim.head || {};
    if (partName === "book") return anim.book || {};
    if (partName === "whisk") return anim.whisk || {};
    if (partName === "armUpperL" || partName === "armForeL" || partName === "handL") return anim.armL || {};
    if (partName === "armUpperR" || partName === "armForeR" || partName === "handR") return anim.armR || {};
    if (armSide) return anim[armSide === "L" ? "armL" : "armR"] || {};
    return {};
  }

  function drawPartImage(geo, img, pivot, tr, extraRotDeg) {
    if (!img || !img.naturalWidth) return;
    const ax = Xof(geo, pivot[0]);
    const ay = Yof(geo, pivot[1]);
    ctx.save();
    ctx.translate(ax + (tr.dx || 0), ay + (tr.dy || 0));
    ctx.rotate(((tr.rot || 0) + (extraRotDeg || 0)) * Math.PI / 180);
    ctx.scale(tr.sx || 1, tr.sy || 1);
    ctx.translate(-pivot[0] * geo.u, -pivot[1] * geo.u);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const dw = rig.canvas * geo.u;
    ctx.drawImage(img, 0, 0, rig.canvas, rig.canvas, 0, 0, dw, dw);
    ctx.restore();
  }

  // 手部：坐标来自 RIG_ARMS 的 IK 结果；press 状态优先用单独下压的手型部件
  function drawHand(geo, part, armSide, handData) {
    const wrist = rig.anchors[armSide === "L" ? "wristL" : "wristR"];
    const hx = handData && typeof handData.x === "number" ? handData.x : Xof(geo, wrist ? wrist[0] : part.pivot[0]);
    const hy = handData && typeof handData.y === "number" ? handData.y : Yof(geo, wrist ? wrist[1] : part.pivot[1]);
    const hrot = handData && typeof handData.rot === "number" ? handData.rot : 0;
    const state = handData && handData.state ? handData.state : "rest";
    const pressPart = state === "press" ? rigPart(`${part.name}-press`) : null;
    const img = pressPart && pressPart.loaded ? pressPart.img : part.img;
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(hrot * Math.PI / 180);
    ctx.translate(-part.pivot[0] * geo.u, -part.pivot[1] * geo.u);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const dw = rig.canvas * geo.u;
    ctx.drawImage(img, 0, 0, rig.canvas, rig.canvas, 0, 0, dw, dw);
    ctx.restore();
  }

  function armAngle(seg, fallback) {
    if (!seg) return fallback;
    if (typeof seg === "number") return seg;
    if (typeof seg.angle === "number") return seg.angle;
    if (typeof seg.rot === "number") return seg.rot;
    return fallback;
  }

  function drawRigFigure(geo, anim, arms) {
    const sorted = [...rig.parts].sort((a, b) => a.z - b.z);
    const armData = { L: arms && arms.L, R: arms && arms.R };

    for (const part of sorted) {
      if (!part.loaded) continue;
      const tr = partTransform(part.name, anim);
      const side = part.name.endsWith("L") ? "L" : part.name.endsWith("R") ? "R" : null;
      const a = side ? armData[side] : null;

      if (part.name === "handL" || part.name === "handR") {
        drawHand(geo, part, side, a ? a.hand : null);
        continue;
      }
      let extraRot = 0;
      if (a) {
        if (part.name === "armUpperL" || part.name === "armUpperR") extraRot = armAngle(a.upper, 0);
        else if (part.name === "armForeL" || part.name === "armForeR") extraRot = armAngle(a.fore, 0);
      }
      drawPartImage(geo, part.img, part.pivot, tr, extraRot);
    }

    // drawPatches(geo, anim); // 本衍生版用完整立绘头，五官已画死，跳过面部补丁避免黄块
  }

  /* ---- 面部补丁：羽化椭圆遮罩 + 三段混合 ---- */
  function ensureMasked(patch, geo) {
    if (patch.masked) return patch.masked;
    const img = patch.img;
    if (!img.naturalWidth) return null;
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const anchor = rig.anchors[patch.anchor] || [rig.canvas / 2, rig.canvas / 2];
    let cx = anchor[0];
    let cy = anchor[1];
    let rx = rig.canvas * 0.16;
    let ry = rig.canvas * 0.09;
    if (patch.mask) {
      cx = patch.mask[0] * rig.canvas;
      cy = patch.mask[1] * rig.canvas;
      rx = patch.mask[2] * rig.canvas;
      ry = patch.mask[3] * rig.canvas;
    } else if (patch.anchor === "mouthCenter") {
      rx = rig.canvas * 0.11;
      ry = rig.canvas * 0.06;
    }
    g.globalCompositeOperation = "destination-in";
    g.save();
    g.translate(cx, cy);
    g.scale(rx, ry);
    const grd = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    grd.addColorStop(0, "rgba(0,0,0,1)");
    grd.addColorStop(0.72, "rgba(0,0,0,1)");
    grd.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grd;
    g.beginPath();
    g.arc(0, 0, 1, 0, Math.PI * 2);
    g.fill();
    g.restore();
    patch.masked = c;
    return c;
  }

  function drawPatchImage(geo, patch, alpha, headTr) {
    if (alpha <= 0.02) return;
    const anchor = rig.anchors[patch.anchor] || [rig.canvas / 2, rig.canvas / 2];
    const masked = ensureMasked(patch, geo);
    if (!masked) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    const ax = Xof(geo, anchor[0]);
    const ay = Yof(geo, anchor[1]);
    ctx.translate(ax + (headTr.dx || 0), ay + (headTr.dy || 0));
    ctx.rotate(((headTr.rot || 0)) * Math.PI / 180);
    ctx.translate(-anchor[0] * geo.u, -anchor[1] * geo.u);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const dw = rig.canvas * geo.u;
    ctx.drawImage(masked, 0, 0, rig.canvas, rig.canvas, 0, 0, dw, dw);
    ctx.restore();
  }

  function drawPatches(geo, anim) {
    const eyes = anim.eyes || {};
    const lid = clamp(eyes.lid == null ? animCtx.blinkU : eyes.lid, 0, 1);
    // 睁眼 → 半闭 → 闭眼 三段羽化混合，不硬切
    const aOpen = clamp(1 - lid * 2, 0, 1);
    const aHalf = lid <= 0.5 ? lid * 2 : (1 - lid) * 2;
    const aClosed = clamp((lid - 0.5) * 2, 0, 1);
    const headTr = anim.head || {};

    const eyeOpen = rigPart("eyeOpen") || rig.patchesMap.eyeOpen;
    const eyeHalf = rig.patchesMap.eyeHalf;
    const eyeClosed = rig.patchesMap.eyeClosed;
    if (eyeOpen && eyeOpen.loaded) drawPatchImage(geo, eyeOpen, aOpen, headTr);
    if (eyeHalf && eyeHalf.loaded) drawPatchImage(geo, eyeHalf, aHalf, headTr);
    if (eyeClosed && eyeClosed.loaded) drawPatchImage(geo, eyeClosed, aClosed, headTr);

    const smile = clamp(eyes.smile == null ? animCtx.smileU : eyes.smile, 0, 1);
    const open = animCtx.act === "yawn" ? 1 : 0;
    const mouthNeutral = rig.patchesMap.mouthNeutral;
    const mouthSmile = rig.patchesMap.mouthSmile;
    const mouthOpen = rig.patchesMap.mouthOpen;
    if (mouthNeutral && mouthNeutral.loaded) drawPatchImage(geo, mouthNeutral, open > 0 ? 0 : 1 - smile, headTr);
    if (mouthSmile && mouthSmile.loaded) drawPatchImage(geo, mouthSmile, smile, headTr);
    if (mouthOpen && mouthOpen.loaded) drawPatchImage(geo, mouthOpen, open, headTr);
  }

  /* ================= 绘制：sprite 回退模式 ================= */
  function drawSpriteLayer(geo, rec, layer, tr, alpha) {
    if (alpha <= 0.02 || !rec.loaded) return;
    const img = layer === "head" ? rec.headC : rec.bodyC;
    if (!img) return;
    const pivot = layer === "head" ? [rec.bbox.cx, rec.cutY] : [rec.bbox.cx, rec.bbox.bb];
    ctx.save();
    ctx.globalAlpha = alpha;
    const ax = Xof(geo, pivot[0]);
    const ay = Yof(geo, pivot[1]);
    ctx.translate(ax + (tr.dx || 0), ay + (tr.dy || 0));
    ctx.rotate(((tr.rot || 0)) * Math.PI / 180);
    ctx.scale(tr.sx || 1, tr.sy || 1);
    ctx.translate(-pivot[0] * geo.u, -pivot[1] * geo.u);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const dw = img.naturalWidth * geo.u;
    ctx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight, 0, 0, dw, dw);
    ctx.restore();
  }

  function drawSpriteFigure(geo, anim) {
    const trans = animCtx.trans;
    // 预备阶段旧姿势下沉收缩；落位阶段 prev→cur 交叉；回弹阶段轻微过冲
    const prevAlpha = trans.swap < 1 ? 1 - easeOut(trans.swap) : 0;
    const curAlpha = easeOut(trans.swap);
    const prepSink = (1 - easeOut(trans.prep)) * 4;
    const prepSy = 1 - (1 - easeOut(trans.prep)) * 0.04;
    const settleScale = 1 + 0.022 * Math.sin(trans.settle * Math.PI) * (1 - trans.settle * 0.35);
    const settleDy = -2.5 * Math.sin(trans.settle * Math.PI);

    const body = anim.body || {};
    const bodyTr = {
      dx: body.dx || 0,
      dy: (body.dy || anim.bodyLift * 0.35) + settleDy,
      rot: body.rot || 0,
      sx: (body.sx || anim.bodySx) * settleScale,
      sy: (body.sy || anim.bodySy) * settleScale * prepSy,
    };
    const head = anim.head || {};
    const headTr = {
      dx: head.dx || 0,
      dy: (head.dy || 0) + settleDy,
      rot: head.rot || 0,
      sx: 1,
      sy: 1,
    };

    if (prevAlpha > 0.02) {
      const prev = spriteRec(pose.prev);
      drawSpriteLayer(geo, prev, "body", { ...bodyTr, dy: bodyTr.dy + prepSink }, prevAlpha);
      drawSpriteLayer(geo, prev, "head", { ...headTr, dy: headTr.dy + prepSink }, prevAlpha);
    }
    const cur = spriteRec(pose.name);
    drawSpriteLayer(geo, cur, "body", bodyTr, curAlpha);
    drawSpriteLayer(geo, cur, "head", headTr, curAlpha);
  }

  function drawFigure(t) {
    const geo = currentGeo();
    const anim = sampleAnim();
    const arms = sampleArms();
    if (renderMode() === "rig") drawRigFigure(geo, anim, arms);
    else drawSpriteFigure(geo, anim);
  }

  /* ================= 浮层：气泡 / Z / 祥云 / 太极 ================= */
  function taijiAnchor(geo) {
    return { x: geo.figX - geo.bb.w * geo.u * 0.15, y: geo.feetY - geo.bb.h * geo.u * 0.55 };
  }

  function drawTaiji(x, y, r, rot, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2);
    ctx.arc(0, r / 2, r / 2, Math.PI / 2, -Math.PI / 2, true);
    ctx.arc(0, -r / 2, r / 2, Math.PI / 2, -Math.PI / 2);
    ctx.closePath();
    ctx.fillStyle = C.ink;
    ctx.fill();
    ellipse(0, -r / 2, r * 0.16, r * 0.16);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ellipse(0, r / 2, r * 0.16, r * 0.16);
    ctx.fillStyle = C.ink;
    ctx.fill();
    ctx.restore();
  }

  function drawCloud(x, y, r) {
    ctx.beginPath();
    ctx.arc(x - r * 0.8, y, r * 0.66, Math.PI * 0.5, Math.PI * 1.5);
    ctx.arc(x, y - r * 0.55, r * 0.78, Math.PI, Math.PI * 2);
    ctx.arc(x + r * 0.9, y, r * 0.66, Math.PI * 1.5, Math.PI * 0.5);
    ctx.closePath();
    fillStroke("#ffffff", C.hairLine, 1.4);
  }

  function drawOverlays(t) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // 按键字母气泡
    S.chips = S.chips.filter((c) => {
      const out = c.gone ? (t - c.gone) / 260 : 0;
      if (out >= 1) return false;
      const age = t - c.born;
      const a = Math.min(1, age / 80) * (1 - out);
      const x = c.x;
      const y = c.y - 22 - out * 10 - Math.min(8, age / 40);
      ctx.globalAlpha = a;
      ctx.font = `600 15px ${FONT}`;
      const w = Math.max(24, ctx.measureText(c.label).width + 14);
      rr(x - w / 2, y - 11, w, 22, 7);
      fillStroke(C.chip, C.ink, 1.4);
      ctx.fillStyle = C.ink;
      ctx.fillText(c.label, x, y + 0.5);
      ctx.globalAlpha = 1;
      return true;
    });

    // 入定时的 Z
    if (pose.asleep) {
      for (let i = 0; i < 3; i += 1) {
        const ph = (t / 2100 + i / 3) % 1;
        ctx.globalAlpha = Math.sin(ph * Math.PI) * 0.85;
        ctx.font = `700 ${Math.round(12 + ph * 10)}px ${FONT}`;
        ctx.fillStyle = C.ink;
        ctx.fillText("Z", pose.headX + 46 + ph * 26, pose.headY - 42 - ph * 40);
      }
      ctx.globalAlpha = 1;
    }

    // 摸头时冒出的小祥云
    S.clouds = S.clouds.filter((c) => {
      const ph = (t - c.born) / 1300;
      if (ph >= 1) return false;
      ctx.globalAlpha = (1 - ph) * 0.95;
      drawCloud(c.x + Math.sin(ph * 5 + c.seed) * 5, c.y - ph * 30, 8 + ph * 4);
      ctx.globalAlpha = 1;
      return true;
    });

    // 掐指一算时的小太极
    if (pose.taiji > 0.02) {
      const geo = currentGeo();
      const a = taijiAnchor(geo);
      drawTaiji(a.x, a.y - 26, 13, t / 420, pose.taiji);
    }
  }

  function draw(t) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offX, dpr * offY);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    // 桌子/键盘在后，人物在前；手层在人物最上层，保证盖住按下的键
    drawDesk();
    drawContactShadow();
    drawKeyboard();
    drawMouse();
    drawFigure(t);
    drawOverlays(t);
  }

  /* ================= 帧循环 ================= */
  const manualRender = !!options.manualRender;

  function frame() {
    raf = 0;
    timer = 0;
    if (dead) return;
    const t = now();
    const dt = Math.min(0.05, Math.max(0.001, (t - lastFrameAt) / 1000));
    lastFrameAt = t;
    if (!resize()) {
      schedule(true);
      return;
    }
    const busy = update(t, dt);
    draw(t);
    if (afterRender) afterRender();
    schedule(busy);
  }

  function schedule(busy) {
    if (dead || manualRender) return;
    if (busy) {
      raf = requestAnimationFrame(frame);
      return;
    }
    timer = window.setTimeout(() => {
      timer = 0;
      raf = requestAnimationFrame(frame);
    }, 70);
  }

  /* ================= 抓帧（Windows 7 兼容模式用） ================= */
  let captureCanvas = null;
  function renderCaptureFrame(opacity) {
    if (canvas.width < 8 || canvas.height < 8) return null;
    if (!captureCanvas) captureCanvas = document.createElement("canvas");
    if (captureCanvas.width !== canvas.width || captureCanvas.height !== canvas.height) {
      captureCanvas.width = canvas.width;
      captureCanvas.height = canvas.height;
    }
    const c2 = captureCanvas.getContext("2d", { willReadFrequently: true });
    if (!c2) return null;
    c2.clearRect(0, 0, captureCanvas.width, captureCanvas.height);
    c2.globalAlpha = clamp(opacity, 0, 1);
    c2.drawImage(canvas, 0, 0);
    return c2.getImageData(0, 0, captureCanvas.width, captureCanvas.height);
  }

  /* ================= 启动 ================= */
  placeDesk();
  loadRig();
  S.nextSmile = now() + rnd(9000, 15000);
  if (manualRender) {
    renderTimer = window.setInterval(() => {
      if (debugTicks < 3 && options.onDebug) {
        debugTicks += 1;
        options.onDebug("render:timer");
      }
      frame();
    }, 33);
  } else {
    schedule(true);
  }

  /* ================= 对外接口 ================= */
  return {
    setAfterRender(callback) {
      afterRender = callback;
    },
    captureFrame(opacity) {
      return renderCaptureFrame(opacity);
    },
    headSideAt(clientX, clientY) {
      return headAt(clientX, clientY);
    },
    hitRegions() {
      if (!stageW || !stageH) return [];
      const box = (x, y, w, h, pad = 1.5) => {
        const x0 = clamp((offX + (x - pad) * scale) / stageW, 0, 1);
        const y0 = clamp((offY + (y - pad) * scale) / stageH, 0, 1);
        const x1 = clamp((offX + (x + w + pad) * scale) / stageW, 0, 1);
        const y1 = clamp((offY + (y + h + pad) * scale) / stageH, 0, 1);
        return [x0, y0, x1 - x0, y1 - y0];
      };
      const L = activeLayout;
      const regions = [
        box(pose.headX - HEAD_RX, pose.headY - HEAD_RY + 6, HEAD_RX * 2, HEAD_RY * 1.9),
        box(pose.headX - 96, pose.headY + HEAD_RY, 192, feetY - pose.headY - HEAD_RY + 6),
      ];
      if (showKeyboard) regions.push(box(kbLeft - KB_PAD, kbTop, L.kbW + KB_PAD * 2, L.kbH + KB_PAD * 2));
      if (showMouse) regions.push(box(mouseBaseX + S.wigX - MOUSE_W / 2, mouseBaseY + S.wigY - MOUSE_H / 2, MOUSE_W, MOUSE_H));
      return regions;
    },
    setPointerNdc(x, y) {
      S.pointer = { x, y };
    },
    setLayout(id) {
      applyLayout(id);
    },
    setMouseActive() {
      const t = now();
      wake(t);
      S.lastMouse = t;
    },
    nudgeMouse(dx, dy) {
      S.wigX = clamp(S.wigX + dx * 110, -20, 20);
      S.wigY = clamp(S.wigY + dy * 110, -14, 14);
    },
    mouseMoved() {
      const t = now();
      wake(t);
      S.lastMouse = t;
      S.wigX = clamp(S.wigX + rnd(-8, 8), -20, 20);
      S.wigY = clamp(S.wigY + rnd(-6, 6), -14, 14);
    },
    mouseWheel(dir) {
      const t = now();
      wake(t);
      S.lastMouse = t;
      S.wheelAt = t;
      S.wheelDir = Math.sign(dir) || 1;
      S.wigX = clamp(S.wigX + rnd(-3, 3), -20, 20);
    },
    setInput(keySet, buttonSet) {
      for (const code of shownKeys) {
        if (!keySet.has(code)) {
          keyUp(code);
          downAt.delete(code);
        }
      }
      if (followKeys) {
        for (const code of keySet) {
          if (!shownKeys.has(code)) {
            keyDown(code);
            downAt.set(code, now());
          }
        }
      }
      shownKeys = new Set(keySet);
      const t = now();
      const n = buttonSet.size;
      if (n !== buttonsDown) {
        wake(t);
        S.lastMouse = t;
        S.mouseDown = n > 0;
        buttonsDown = n;
        buttonsAt = n > 0 ? t : 0;
      }
    },
    tap(side) {
      if (!followKeys) {
        plainTap(side);
        return;
      }
      const at = now();
      window.setTimeout(() => {
        if (!dead && lastStrikeAt < at && !S.down.size && !shownKeys.size) plainTap(side);
      }, 45);
    },
    setOptions(o) {
      if ("showKeyboard" in o) {
        showKeyboard = !!o.showKeyboard;
        placeDesk();
      }
      if ("showMouse" in o) showMouse = !!o.showMouse;
      if ("followKeys" in o) {
        followKeys = !!o.followKeys;
        if (!followKeys) {
          for (const code of [...S.down.keys()]) keyUp(code);
          shownKeys = new Set();
          downAt.clear();
        }
      }
      if ("leftMouse" in o) setHanded(!!o.leftMouse);
      if ("sleepMinutes" in o && !(options.sleepMinutes > 0)) {
        SLEEP_AFTER = (+o.sleepMinutes > 0 ? clamp(+o.sleepMinutes, 1, 120) : 1e12) * 60000;
      }
      if ("idleActions" in o) {
        idleActions = !!o.idleActions;
        S.act = null;
        S.nextAct = now() + rnd(6000, 11000);
      }
      if ("showKeyLabels" in o) {
        showKeyLabels = !!o.showKeyLabels;
        if (!showKeyLabels) S.chips = [];
      }
    },
    clear() {
      wake(now());
      for (const code of [...S.down.keys()]) keyUp(code);
      shownKeys = new Set();
      downAt.clear();
      buttonsDown = 0;
      buttonsAt = 0;
      S.mouseDown = false;
    },
    state() {
      const t = now();
      return sleeping(t)
        ? "sleeping"
        : S.pet || t < S.happyUntil
          ? "petting"
          : t - S.lastKey < 3000
            ? "typing"
            : showMouse && t - S.lastMouse < 2200
              ? "mouse"
              : "idle";
    },
    idleAction() {
      return S.act || "";
    },
    fastForwardToSleep() {
      S.sleepAt = now();
      S.lastKey = -1e9;
      S.lastMouse = -1e9;
    },
    /** 开发调试用：浏览器预览里可以在控制台通过 __pet.api.debug 调用。 */
    debug: {
      forceAct(name) {
        const t = now();
        S.act = name;
        S.actStart = t;
        S.actUntil = t + (ACT_MS[name] || 1600);
        S.nextAct = S.actUntil + 8000;
      },
      sleep() {
        S.sleepAt = now();
        S.act = null;
      },
      wake() {
        wake(now());
      },
    },
    destroy() {
      dead = true;
      afterRender = null;
      window.clearInterval(letGo);
      window.clearInterval(renderTimer);
      window.clearTimeout(timer);
      cancelAnimationFrame(raf);
      offs.forEach((f) => f());
      canvas.remove();
    },
  };
};
