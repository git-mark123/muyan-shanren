/*!
 * pet-anim.js —— Q 版山人 Canvas 桌宠渲染器（透明背景 / 事件驱动）
 *
 * 由 pet-anim-proto 原型改造而来：保留立绘头身分切 + transform 动画、
 * 视线/眨眼/闲置动作平滑过渡与程序化敲键小手；去掉标题栏、演示按钮、
 * 深色底与自动 demo。对外暴露 window.createPetAnim(host, options)，
 * 方法语义与 window.createDaoshi2D 一致，供 daoshi.js 工厂优先选用。
 *
 * 虚拟画布 1280×800，按等比缩放居中绘制到 host；canvas 每帧 clearRect，
 * 不填任何底色，适合透明置顶窗口 / 绿幕抓帧。
 */
(function (global) {
  "use strict";

  if (typeof global.createPetAnim === "function") return;

  var SELF_SRC = (document.currentScript && document.currentScript.src) || "";

  global.createPetAnim = function (host, options) {
    options = options || {};
    host = host || document.body;

    var W = 1280, H = 800, PI2 = Math.PI * 2, RAD = Math.PI / 180;
    var canvas = document.createElement("canvas");
    canvas.style.cssText = "position:absolute;left:0;top:0;display:block;touch-action:none;background:transparent;";
    host.appendChild(canvas);
    var g = canvas.getContext("2d");
    var DATA = global.DAOSHI_LAYOUTS;
    if (!g || !DATA) {
      if (options.onError) options.onError("pet-anim: 2d context 或键盘布局缺失");
      canvas.remove();
      return null;
    }

    /* ================= 小工具 ================= */
    function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
    function lerp(a, b, t) { return a + (b - a) * t; }
    function easeInOut(t) { t = clamp(t, 0, 1); return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
    function smoothstep(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
    function smoothK(dt, tau) { return 1 - Math.exp(-dt / tau); }
    function roundRect(x, y, w, h, r) {
      r = Math.min(r, w / 2, h / 2);
      g.beginPath();
      g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r);
      g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r);
      g.arcTo(x, y, x + w, y, r); g.closePath();
    }
    var seed = 0.37, CLOCK = 0;
    function rnd() { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }
    function nowMs() { return CLOCK || performance.now(); }
    function spriteURL(name) {
      try {
        if (SELF_SRC) return new URL("../sprites/" + name + ".png", SELF_SRC).href;
      } catch (e) { /* fall through */ }
      return location.origin + "/sprites/" + name + ".png";
    }

    /* ================= 画布尺寸 ================= */
    var dpr = clamp(+options.pixelRatio || 1, 1, 3);
    var manualRender = !!options.manualRender;
    var stageW = 0, stageH = 0, scale = 1, offX = 0, offY = 0;
    function resize() {
      var w = host.clientWidth || 660, h = host.clientHeight || 480;
      if (!w || !h) return false;
      stageW = w; stageH = h;
      var pw = Math.max(8, Math.round(w * dpr)), ph = Math.max(8, Math.round(h * dpr));
      if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
      scale = Math.min(w / W, h / H);
      offX = (w - W * scale) / 2;
      offY = (h - H * scale) / 2;
      return true;
    }

    /* ================= 立绘资源 ================= */
    var POSES = ["idle", "typing", "sleep", "happy", "beard", "book", "divine", "stretch", "yawn", "like"];
    var IMG = {}, loaded = 0;
    var EYES = {
      idle: [[191, 230], [319, 229]], beard: [[191, 230], [319, 229]],
      book: [[191, 230], [319, 229]], divine: [[191, 230], [319, 229]],
      stretch: [[191, 234], [319, 233]], yawn: [[191, 230], [319, 229]],
      happy: [[191, 230], [319, 229]], typing: [[191, 230], [319, 229]],
      like: [[191, 230], [319, 229]],
      sleep: null
    };
    POSES.forEach(function (name) {
      var im = new Image();
      im.onload = function () {
        IMG[name] = im; loaded++;
        if (options.onDebug) options.onDebug("sprite:" + name);
      };
      im.onerror = function () {
        if (options.onError) options.onError("pet-anim: 立绘加载失败 " + name);
      };
      im.src = spriteURL(name);
    });

    /* ================= 键盘几何（斜俯视透视） =================
     * 桌面被略微俯看：后沿窄而高、前沿宽而低，构成梯形；键帽再向上挤出厚度，
     * 于是键盘有了体积，人物也才有「站在桌后」的位置关系。
     * 所有键位用 (u, v) 参数坐标：u 从左到右，v 从后沿到前沿。
     */
    var KB = {
      by: 530, bx0: 431, bx1: 761,   // 后沿（窄，比前沿窄约 13%）
      fy: 680, fx0: 406, fx1: 786,   // 前沿（宽）
      depth: 150, extrude: 13        // 纵深像素、底座厚度
    };
    var MOUSE = { x: 816, y: 596, w: 74, h: 70 };
    var U = 36, KB_ROWS = 5;
    var KBX = KB.fx0, KBY = KB.by, KB_W = KB.fx1 - KB.fx0;
    var KEYS = [], KEYMAP = {}, hotKeys = [], kbBgGrad = null;

    function kbPoint(u, v) {
      var lx = lerp(KB.bx0, KB.fx0, v), rx = lerp(KB.bx1, KB.fx1, v);
      return { x: lx + (rx - lx) * u, y: lerp(KB.by, KB.fy, v) };
    }
    function kbRowWidth(v) { return lerp(KB.bx1 - KB.bx0, KB.fx1 - KB.fx0, v); }
    function kbQuad(u0, u1, v0, v1) {
      return [kbPoint(u0, v0), kbPoint(u1, v0), kbPoint(u1, v1), kbPoint(u0, v1)];
    }
    function quadPath(q) {
      g.beginPath();
      g.moveTo(q[0].x, q[0].y); g.lineTo(q[1].x, q[1].y);
      g.lineTo(q[2].x, q[2].y); g.lineTo(q[3].x, q[3].y);
      g.closePath();
    }
    /** 圆角四边形路径：q 为 [左上,右上,右下,左下] 四点，r 为圆角半径（自动 clamp 到边长）。 */
    function roundQuad(q, r) {
      r = Math.min(r, Math.abs(q[1].x - q[0].x) / 2, Math.abs(q[3].x - q[0].x) / 2,
                    Math.abs(q[2].y - q[1].y) / 2, Math.abs(q[3].y - q[2].y) / 2);
      g.beginPath();
      g.moveTo(q[0].x + r, q[0].y);
      g.arcTo(q[1].x, q[1].y, q[2].x, q[2].y, r);
      g.arcTo(q[2].x, q[2].y, q[3].x, q[3].y, r);
      g.arcTo(q[3].x, q[3].y, q[0].x, q[0].y, r);
      g.arcTo(q[0].x, q[0].y, q[1].x, q[1].y, r);
      g.closePath();
    }
    /** 手部在桌面上的落点（略上抬一点，避免压在键帽描边上）。 */
    function handPoint(u, v) {
      var p = kbPoint(u, v);
      return { x: p.x, y: p.y - 5 };
    }
    function applyLayout(id) {
      id = DATA.layouts[id] ? id : "65";
      activeLayout = id;
      var meta = (DATA.meta && DATA.meta[id]) || { units: 15, rows: 5 };
      var units = +meta.units || 15, rows = +meta.rows || 5;
      U = (KB.fx1 - KB.fx0) / units; KB_ROWS = rows;
      KBX = KB.fx0; KB_W = KB.fx1 - KB.fx0;
      KEYS = []; KEYMAP = {};
      var dv = 2 / KB.depth;
      (DATA.layouts[id] || []).forEach(function (k) {
        var span = k.rowSpan || 1;
        var u0 = k.uStart / units, u1 = (k.uStart + k.uWidth) / units;
        var v0 = k.rowY / rows, v1 = (k.rowY + span) / rows;
        var du = 2 / kbRowWidth((v0 + v1) / 2);
        var rec = { code: k.code, label: k.label, accent: k.accent || "", hit: -1e9 };
        rec.quad = kbQuad(u0 + du, u1 - du, v0 + dv, v1 - dv);
        rec.v = (v0 + v1) / 2;
        var xs = rec.quad.map(function (p) { return p.x; });
        var ys = rec.quad.map(function (p) { return p.y; });
        rec.x = Math.min.apply(null, xs); rec.y = Math.min.apply(null, ys);
        rec.w = Math.max.apply(null, xs) - rec.x;
        rec.h = Math.max.apply(null, ys) - rec.y;
        KEYS.push(rec); KEYMAP[rec.code] = rec;
      });
      KEYS.sort(function (a, b) { return a.v - b.v; });   // 后排先画，前排压在上面
      // 键盘几何固定，渐变对象可复用：避免每帧给 ~70 个键帽重建渐变（渲染热点）
      kbBgGrad = g.createLinearGradient(0, KB.by, 0, KB.fy);
      kbBgGrad.addColorStop(0, "#fcf8ef"); kbBgGrad.addColorStop(0.52, "#efe9db"); kbBgGrad.addColorStop(1, "#d8d0bf");
      KEYS.forEach(function (k) {
        k.gradNormal = g.createLinearGradient(0, k.y, 0, k.y + k.h);
        k.gradNormal.addColorStop(0, "#ffffff"); k.gradNormal.addColorStop(1, "#e9e3d5");
        k.gradMod = g.createLinearGradient(0, k.y, 0, k.y + k.h);
        k.gradMod.addColorStop(0, "#f2eee3"); k.gradMod.addColorStop(1, "#d9d2c1");
        k.gradHot = g.createLinearGradient(0, k.y, 0, k.y + k.h);
        k.gradHot.addColorStop(0, "#fffbe8"); k.gradHot.addColorStop(1, "#e8c469");
      });
      hotKeys.length = 0;
      var f = KEYMAP["KeyF"], j = KEYMAP["KeyJ"];
      REST.L = f ? { x: f.x + f.w * 0.5, y: f.y + f.h * 0.62 } : handPoint(0.352, 0.5);
      REST.R = j ? { x: j.x + j.w * 0.5, y: j.y + j.h * 0.62 } : handPoint(0.648, 0.5);
    }

    var LEFT_CODES = new Set(["Backquote", "Tab", "CapsLock", "ShiftLeft", "ControlLeft",
      "Digit1", "Digit2", "Digit3", "Digit4", "Digit5",
      "KeyQ", "KeyW", "KeyE", "KeyR", "KeyT", "KeyA", "KeyS", "KeyD", "KeyF", "KeyG",
      "KeyZ", "KeyX", "KeyC", "KeyV", "KeyB"]);
    function sideFor(code) {
      var side = code === "Space" || !LEFT_CODES.has(code) ? "L" : "R";
      return leftMouse ? (side === "L" ? "R" : "L") : side;
    }
    function mouseSide() { return leftMouse ? "L" : "R"; }
    function mouseRest() {
      return { x: MOUSE.x + MOUSE.w * 0.50, y: MOUSE.y + MOUSE.h * 0.30 };
    }
    function restFor(side) {
      var base = leftMouse ? REST[side === "L" ? "R" : "L"] : REST[side];
      var t = nowMs();
      if (showMouse && side === mouseSide() && t - lastMouseAt < 2600 && t - lastKeyAt > 900) {
        return mouseRest();
      }
      return base;
    }

    /* ================= 状态 ================= */
    // 人物站在键盘后方，下摆被键盘后沿遮住；略微缩小以获得接近两头身的观感。
    var FIG_SCALE = 0.64;
    var FIG_X = 598 - 256 * FIG_SCALE;
    var FIG_Y = 613 - 768 * FIG_SCALE;
    // 人物因跟随鼠标产生的水平位移（舞台单位）。
    // 桌影、灵气穗、点击热区都必须跟着它走，否则「人动了、影子和热区没动」立刻穿帮。
    var SLIDE = 0;
    var REST = { L: { x: 0, y: 0 }, R: { x: 0, y: 0 } };
    var S = {
      pointer: { x: 0.24, y: -0.04 }, wigX: 0, wigY: 0, wheelBump: 0,
      // 头后佛光：halo 亮度（鼠标一动就亮，静下来回落到常亮底光），
      // poHaloX/Y 是光环「指向」的交点（平滑后的光标方向），shiftAt 是浮尘节流。
      halo: 0.45, poHaloX: 0, poHaloY: 0, shiftAt: 0, poX: 0, poY: 0,
      headX: 0, headY: 0, eyeX: 0,
      blink: { mode: "wait", t: 0, delay: 5200, lid: 0, dbl: false },
      sleeping: false, act: null, nextIdle: 9600, idleGaze: 0,
      pose: "idle",   // 当前主姿态（直接切换，不叠化）
      // 变换平滑缓存：把「目标变换」与「渲染变换」分离，逐帧缓动逼近，形成关键帧过渡
      smooth: { headRot: 0, headDy: 0, bodySy: 0, bounce: 0, bodyDy: 0 },
      bubbles: [],
      dust: [],
      qi: [],
      hands: {
        L: { cur: { x: 0, y: 0 }, task: null, down: 0, lift: 0, label: "—" },
        R: { cur: { x: 0, y: 0 }, task: null, down: 0, lift: 0, label: "—" }
      }
    };
    // 脸保持画好的原样：不转头、不做任何鼠标驱动的位移/旋转/眼神高光，轮廓一个像素不动。
    // 鼠标的一切反馈只发生在画面里的鼠标道具与桌面浮尘上。
    // 动画仍只切换画好的整张立绘（伸懒腰/打哈欠/摸胡子/看书/施法/开心）+ 整体呼吸。
    var ACTS = {
      stretch: { dur: 2200, pose: "stretch" },
      yawn: { dur: 2000, pose: "yawn" },
      beard: { dur: 2100, pose: "beard" },
      book: { dur: 1900, pose: "book" },
      divine: { dur: 2300, pose: "divine" },
      happy: { dur: 1500, pose: "happy", bounce: 2.6 },
      like: { dur: 2000, pose: "like", bounce: 1.4 }
    };
    var activeLayout = "65";
    var sleepMinutes = +options.sleepMinutes;
    var SLEEP_AFTER = sleepMinutes > 0 ? clamp(sleepMinutes, 1, 120) * 60000 : 5 * 60000;
    var idleActions = options.idleActions !== false;
    var showKeyboard = true, showMouse = true, followKeys = true, leftMouse = false, showKeyLabels = true;
    var shownKeys = new Set(), buttonsDown = 0;
    var lastKeyAt = -1e9, lastMouseAt = -1e9, petUntil = 0, lastActivity = performance.now();
    var mouseClickAt = -1e9, wheelAt = -1e9, wheelDir = 0;

    applyLayout("65");
    ["L", "R"].forEach(function (s) { S.hands[s].cur = { x: REST[s].x, y: REST[s].y }; });

    function wake(t) { S.sleeping = false; lastActivity = t; }
    function triggerAct(name, t) {
      if (!name) return;
      if (name === "blink") { S.blink.mode = "close"; S.blink.t = 0; return; }
      if (name === "sleep") { S.sleeping = !S.sleeping; return; }
      if (!ACTS[name]) return;
      S.act = { name: name, start: t, dur: ACTS[name].dur };
    }
    function pressCode(code, label) {
      var key = KEYMAP[code];
      if (!key) return;
      var now = nowMs();
      // 打字时切「捧书看书」姿态，并在键帽上触发高亮爆发 + 波纹扩散特效
      key.hit = now;
      if (hotKeys.indexOf(key) < 0) hotKeys.push(key);
      lastKeyAt = now; lastActivity = now;
    }
    /**
     * 用户动鼠标 → 角色切「拂尘」这一帧（divine.png：手持拂尘、左手掐诀）。
     * 这就是「用鼠标时用拂尘那个动画」：动作幅度大、一眼看得出人物在回应你，
     * 而且只切这一张画好的整帧，不做叠化、不改脸。
     * 手一直用鼠标就一直保持，停下 1.5 秒后自然回到静立。
     */
    function reactToMouse(kind, now) {
      var a = S.act;
      // 已经在演拂尘：把结束时间往后推（u 不归零 → 不会重头播一遍、不闪）
      if (a && a.name === "divine") {
        a.dur = Math.max(a.dur, (now - a.start) + 1500);
        return;
      }
      // 别的闲置动作刚演到一半：这帧先不抢，免得动作被拦腰截断
      if (a && now - a.start < a.dur * 0.45) return;
      S.act = { name: "divine", start: now, dur: 1500 };
    }
    function pressMouse(button) {
      var now = nowMs();
      // 角色对「按键」的回应放在 showMouse 判断之前：就算道具鼠标被隐藏，
      // 左/右/中键点下去也一定有可见反馈（切拂尘帧 + 浮尘 + 佛光脉冲）。
      reactToMouse("click", now);
      dustPuff(now, 8, 1.15);
      lastMouseAt = now; lastActivity = now;
      // 右键 / 中键：额外一簇浮尘并把佛光顶到最亮，确保「右键有反应」一眼可见。
      if (button !== "left" && button !== "Left") {
        dustPuff(now, 6, 1.2);
        S.halo = 1;
      }
      if (!showMouse) return;
      var side = mouseSide(), h = S.hands[side];
      var target = mouseRest();
      h.task = {
        start: { x: h.cur.x, y: h.cur.y }, target: target, t0: now,
        prep: 30, travel: clamp(80 + Math.hypot(target.x - h.cur.x, target.y - h.cur.y) * 0.45, 90, 220),
        press: 110, total: 0
      };
      h.task.total = 30 + h.task.travel + 110;
      h.label = "●";
      mouseClickAt = now;
    }
    function tapSide(side) {
      side = side === "Right" || side === "R" || side === "r" ? "R" : "L";
      var now = nowMs(), h = S.hands[side];
      var target = { x: FIG_X + 256 * FIG_SCALE + (side === "L" ? -118 : 118),
        y: FIG_Y + 205 * FIG_SCALE };
      h.task = { start: { x: h.cur.x, y: h.cur.y }, target: target, t0: now,
        prep: 45, travel: 210, press: 230, total: 485 };
      h.label = "♥";
      S.bubbles.push({ x: target.x, y: target.y, label: "♥", t0: now, side: side });
      petUntil = now + 900; lastActivity = now;
    }

    /* ================= 动画采样 ================= */
    function updateBlink(dt) {
      var b = S.blink;
      // 固定睁眼：彻底禁用眨眼状态机，任何时刻 lid 恒为 0（含睡眠）
      b.lid = 0;
      b.mode = "wait"; b.t = 0; b.dbl = false;
    }
    function updateHands(now, dt) {
      ["L", "R"].forEach(function (side) {
        var h = S.hands[side], k = h.task, rest = restFor(side);
        h.lift += (0 - h.lift) * smoothK(dt, 70);
        h.down += (0 - h.down) * smoothK(dt, 60);
        if (k) {
          var e = now - k.t0;
          if (e < k.prep) {
            var q = e / k.prep;
            h.cur.x = lerp(k.start.x, k.start.x + (k.target.x - k.start.x) * 0.05, q);
            h.cur.y = lerp(k.start.y, k.start.y - 3, q);
            h.lift = 6.5 * q;
          } else if (e < k.prep + k.travel) {
            var u = (e - k.prep) / k.travel, s = easeInOut(u);
            h.cur.x = lerp(k.start.x, k.target.x, s);
            h.cur.y = lerp(k.start.y, k.target.y, s) - Math.sin(Math.PI * u) * 22;
            h.lift = 6.5 * (1 - u);
          } else if (e < k.total) {
            h.cur.x = k.target.x; h.cur.y = k.target.y; h.down = 3;
          } else {
            h.task = null;
          }
        }
        if (!h.task) {
          h.cur.x += (rest.x - h.cur.x) * smoothK(dt, 190);
          h.cur.y += (rest.y - h.cur.y) * smoothK(dt, 190);
        }
      });
    }
    function sampleRig(now, dt) {
      var t = now / 1000;
      if (!S.sleeping && SLEEP_AFTER < 1e11 && now - lastActivity > SLEEP_AFTER) {
        S.sleeping = true; S.act = null;
      }
      // 主姿态直接切换（不叠化）：idle/book/sleep 之间即时换立绘，
      // 连贯性由下方逐帧缓动的姿态变换保证。
      S.pose = S.sleeping ? "sleep" : (now - lastKeyAt < 3000 ? "book" : "idle");
      // 角色对鼠标「零反应」：不追光标、不转头、眼珠不动、眼睛里不画任何跟着鼠标跑的高光。
      // 鼠标交互全部落在道具与浮尘上——人就像没看见鼠标，只有桌面上的东西在动。
      S.eyeX = 0; S.headY = 0;
      // 道具滑动再加一层 90ms 低通：上游若直接给阶跃，道具也是“滑过去”而不是“跳过去”。
      S.poX = (S.poX || 0) + ((S.pointer.x || 0) - (S.poX || 0)) * smoothK(dt, 90);
      S.poY = (S.poY || 0) + ((S.pointer.y || 0) - (S.poY || 0)) * smoothK(dt, 90);
      // —— 佛光 ——
      // 强度：光标一静就慢慢回落，但不会全灭（头后常亮一圈底光）。
      var quiet = now - lastMouseAt;
      var haloTarget = quiet < 90 ? 1.0
        : (quiet < 1500 ? 1.0 - (quiet - 90) / 1410 * 0.55 : 0.45);
      var hCur = S.halo == null ? 0.45 : S.halo;
      S.halo = hCur + (haloTarget - hCur) * smoothK(dt, 190);
      // 指向：用再平滑一层的指针，光环不会跟着手抖抽动。
      S.poHaloX = (S.poHaloX || 0) + ((S.poX || 0) - (S.poHaloX || 0)) * smoothK(dt, 170);
      S.poHaloY = (S.poHaloY || 0) + ((S.poY || 0) - (S.poHaloY || 0)) * smoothK(dt, 170);

      S.wigX *= Math.exp(-dt / 420); S.wigY *= Math.exp(-dt / 420);
      updateBlink(dt);
      if (!S.act && now > S.nextIdle && !S.sleeping && idleActions) {
        var pool = ["stretch", "yawn", "beard", "book", "divine", "happy", "like"];
        triggerAct(pool[Math.floor(rnd() * pool.length)], now);
        // 静止切换放慢到约 10 秒一次、节奏稳定：不再几秒一换显得手忙脚乱。
        S.nextIdle = now + 9600 + rnd() * 900;
      }
      updateHands(now, dt);
      var breath = 0.5 - 0.5 * Math.cos(PI2 * t / 3.6);
      var sway = Math.sin(PI2 * t / 11 + 0.6);
      var headBreath = Math.sin(PI2 * (t - 0.14) / 3.6);
      var act = S.act, env = 0, a = null;
      if (act) {
        var u = (now - act.start) / act.dur;
        if (u >= 1) S.act = null;
        else {
          a = ACTS[act.name];
          // 加长缓入缓出窗口：前 40% 缓入、后 35% 缓出，中间 25% 为稳定保持期，
          // 用 smoothstep 波形让动作进出都有充分的关键帧过渡，消除生硬切换。
          var inW = 0.40, outW = 0.35;
          env = u < inW ? smoothstep(u / inW) : (u > 1 - outW ? smoothstep((1 - u) / outW) : 1);
        }
      }
      // 头部不再做任何形变：呼吸/摇摆只作用于「整张立绘」的仿射变换。
      // 转头由 frame() 切换到画好的角度帧完成，与这里的变换无关。
      var tBodySy = (S.sleeping ? 0.016 : 0.024) * breath;
      // 只有「开心」这类动作自带整图上跳；滚轮不再让整图跳动（角色对鼠标零反应）。
      var tBounce = (a && a.bounce ? a.bounce * Math.abs(Math.sin(PI2 * t / 0.5)) * env : 0);
      var sm = S.smooth;
      var kSy = smoothK(dt, 160), kB = smoothK(dt, 90);
      sm.bodySy += (tBodySy - sm.bodySy) * kSy;
      sm.bounce += (tBounce - sm.bounce) * kB;
      var tr = {
        body: {
          // 只保留恒定的呼吸式微摆：11 秒一个来回，整图绕脚底刚性旋转，五官不变形。
          // 不再跟随鼠标做任何整图平移 / 倾身 —— 角色的身体一动不动，鼠标交互全部
          // 交给画面里那只鼠标道具自己演（它才是“鼠标”，角色只是被它带着有反应）。
          rot: 0.55 * sway * (S.sleeping ? 0.4 : 1),
          sx: 1 - 0.008 * breath,
          sy: 1 + sm.bodySy,
          dx: 0,
          dy: (S.sleeping ? 7 : 0) + sm.bounce
        }
      };
      return { tr: tr, env: env, act: act, lid: 0 };
    }

    /* ================= 绘制 ================= */
    // 全新方案：立绘是「一张张画出来的完整 PNG」，转头就是切到对应角度的那张画。
    // 不再有头身分切、不再有逐带压缩、不再有遮罩渐隐 —— 从根上不存在接缝/毛刺/断口/卡顿。
    // 只对整张图施加极轻微的「整体」呼吸与摇摆（仿射变换，整图同步，绝无分层错位）。
    var FIG_H = 768;
    function figureTransform(tr) {
      var ax = FIG_X + 256 * FIG_SCALE + (tr.body.dx || 0) * FIG_SCALE;
      var ay = FIG_Y + FIG_H * 0.92 * FIG_SCALE + tr.body.dy * FIG_SCALE;
      g.translate(ax, ay);
      g.rotate(tr.body.rot * RAD);
      g.scale(FIG_SCALE * tr.body.sx, FIG_SCALE * tr.body.sy);
      g.translate(-256, -FIG_H * 0.92);
    }
    // 眼睛坐标仍需与整图同步；整图只有统一仿射，直接复用 figureTransform 即可。
    function headTransform(tr) { figureTransform(tr); }
    /* ================= 头后佛光 · 星盘 =================
     * 用户要的：不是黄圆盘、也不是一堆放射光条，而是一具「星盘」——
     * 同心圆 + 度刻度 + 经线格 + 环带上的星点（二十八宿）。
     * 鼠标指向哪边，那个方向上的星就被点亮：白核 + 四芒星芒，是全图最亮的点；
     * 其余星星只留一点底色微光，托盘因此永远有一圈「星」。
     * 画在立绘之前（被脸和身子挡住，只在头周围露出来），脸一个像素都不碰。
     */
    var HALO_R = 142;
    // 不规则星座：不再等角铺 28 颗，而是手摆几组星官（疏密、星等、半径都不一样），
    // 组内有连线，组外散落几颗孤星 —— 看上去是「星空/星座」，不是戴着一圈项链。
    // 角度用度数书写（画布里 0°=右、-90°=上、90°=下），下半圈会被肩挡住。
    // 每项：[角度°, 半径系数, 星等, 底色亮度, 组号(-1=孤星)]
    var HALO_SPEC = [
      [-168,1.03,1.15,.38,0], [-152,0.95,0.85,.28,0], [-137,1.06,1.30,.44,0], [-124,0.92,0.80,.26,0],
      [-108,1.00,1.05,.36,1], [ -95,0.94,1.45,.48,1], [ -83,1.07,0.90,.30,1], [ -71,0.98,1.15,.38,1],
      [ -58,1.04,0.85,.28,2], [ -45,0.93,1.25,.42,2], [ -33,1.08,0.80,.26,2],
      [ -21,0.97,1.00,.34,3], [ -10,1.05,1.20,.40,3], [   8,0.94,0.85,.28,3],
      [ 170,1.06,1.10,.36,4], [ 158,0.90,0.75,.24,4],
      [-178,1.02,0.90,.30,-1], [  24,0.98,1.00,.32,-1], [-115,1.09,0.70,.22,-1],
      [ -64,0.88,0.80,.26,-1], [ -28,1.10,0.75,.24,-1]
    ];
    // 组内连线索引：每个星官连成折线/三角，被点亮那颗所在的线会一起发亮。
    var HALO_LINES = [
      [0,1],[1,2],[2,3],              // 左勺
      [4,5],[5,6],[6,7],[4,7],        // 顶冠
      [8,9],[9,10],[8,10],            // 右上三角
      [11,12],[12,13],                // 右侧散
      [14,15]                         // 左下双星
    ];
    var HALO_STARS = (function () {
      var arr = [], sd = 8128, D = Math.PI / 180;
      function nx() { sd = (sd * 1103515245 + 12345) & 0x7fffffff; return sd / 0x7fffffff; }
      for (var i = 0; i < HALO_SPEC.length; i++) {
        var s = HALO_SPEC[i];
        arr.push({
          a: s[0] * D, r: s[1], s: s[2], b: s[3], grp: s[4],
          ph: nx() * PI2
        });
      }
      return arr;
    })();
    function haloDot(x, y, size, alpha, col) {
      g.globalAlpha = alpha; g.fillStyle = col;
      g.beginPath(); g.arc(x, y, size, 0, PI2); g.fill();
    }
    // 星在盘上的「可见度」：盘的下半圈会被肩和胡子挡住，那一段的星不参与点亮。
    // 0.56 ≈ 水平线往下 34°，与立绘实际轮廓基本吻合。
    function starVis(st) {
      return clamp((0.56 - Math.sin(st.a)) / 0.14, 0, 1);
    }
    // 某颗星此刻的点亮强度：越正对鼠标越亮（用于非最亮那些星的余光）
    function starLit(st, ang, mag, hasDir) {
      if (!hasDir) return 0;
      var d = Math.max(0, Math.cos(st.a - ang));
      return Math.pow(d, 7) * (0.30 + 0.70 * mag) * starVis(st);
    }
    // 四芒星芒：两枚细菱形叠成十字，只给最亮那颗
    function haloFlare(x, y, len, wid, alpha, col) {
      g.globalAlpha = alpha; g.fillStyle = col;
      for (var k = 0; k < 2; k++) {
        g.save(); g.translate(x, y); g.rotate(k ? Math.PI / 4 : 0);
        var l = k ? len * 0.60 : len, w = k ? wid * 0.60 : wid;
        g.beginPath();
        g.moveTo(-l, 0); g.lineTo(0, -w); g.lineTo(l, 0); g.lineTo(0, w);
        g.closePath(); g.fill(); g.restore();
      }
    }
    function drawHalo(now, tr) {
      var t = now / 1000;
      var halo = clamp(S.halo == null ? 0.38 : S.halo, 0, 1);
      if (S.sleeping) halo *= 0.5;
      if (halo < 0.02) return;
      var dy = (tr && tr.body ? (tr.body.dy || 0) : 0) * FIG_SCALE;
      var px = (S.poHaloX || 0), py = (S.poHaloY || 0);
      var mag = Math.min(1, Math.sqrt(px * px + py * py));
      var hasDir = mag > 0.03;
      // 鼠标停在正中时没有方向，星盘默认朝上点亮
      var ang = hasDir ? Math.atan2(py, px) : -Math.PI / 2;
      var R = HALO_R;
      // 星盘整体朝鼠标方向挪一点点
      var hx = FIG_X + 255 * FIG_SCALE + SLIDE + Math.cos(ang) * 6 * mag;
      var hy = FIG_Y + 198 * FIG_SCALE + dy + Math.sin(ang) * 4 * mag;
      // 极轻的呼吸脉动：盘是活的，不是贴上去的一张圆片
      halo *= 1 + 0.045 * Math.sin(t * 1.15);
      var spin = t * 0.045;      // 刻度盘极慢自转（星不动，盘动）

      // 先定出「指向哪颗星」：在所有还露在外面的星里，挑离鼠标方向最近的那颗。
      // 鼠标朝下（星被肩挡住）时，就落到最近的那颗可见星上，绝不会亮在看不见的地方。
      var best = 0, bestScore = -2;
      for (var b0 = 0; b0 < HALO_STARS.length; b0++) {
        var st0 = HALO_STARS[b0];
        if (starVis(st0) <= 0.05) continue;
        // +0.02 的偏心项：鼠标正下方这种平局时，亮星落向鼠标所在的那一侧（左右）
        var side = px >= 0 ? Math.max(0, Math.cos(st0.a)) : Math.max(0, -Math.cos(st0.a));
        var sc = Math.cos(st0.a - ang) + 0.02 * side;
        if (sc > bestScore) { bestScore = sc; best = b0; }
      }
      var lightAng = hasDir ? HALO_STARS[best].a : ang;
      // 被点亮那颗的强度：至少也有 0.55，保证「指哪儿哪儿有星亮」看得见
      var bestLit = hasDir
        ? (0.30 + 0.70 * mag) * (0.55 + 0.45 * Math.max(0, bestScore))
        : 0;
      g.save();
      g.lineCap = "round";

      // —— 1) 底光：一团很淡的暖晕托住整个星座，不再沿某个圆特别亮 ——
      var rg = g.createRadialGradient(hx, hy, R * 0.20, hx, hy, R * 1.30);
      rg.addColorStop(0.00, "rgba(255,246,220,0)");
      rg.addColorStop(0.58, "rgba(255,238,190," + (0.035 * halo) + ")");
      rg.addColorStop(0.82, "rgba(255,230,164," + (0.10 * halo) + ")");
      rg.addColorStop(1.00, "rgba(238,192,104,0)");
      g.fillStyle = rg;
      g.beginPath(); g.arc(hx, hy, R * 1.30, 0, PI2); g.fill();

      // —— 2) 星位：每颗星先算好位置，后面连线和点亮都复用 ——
      for (var s = 0; s < HALO_STARS.length; s++) {
        var st = HALO_STARS[s];
        st._x = hx + Math.cos(st.a) * R * st.r;
        st._y = hy + Math.sin(st.a) * R * st.r;
      }

      // —— 3) 星座连线：组内折线，指到那颗时它连的线一起亮 ——
      g.strokeStyle = "#ffe6ab";
      for (var li = 0; li < HALO_LINES.length; li++) {
        var ln = HALO_LINES[li], s1 = HALO_STARS[ln[0]], s2 = HALO_STARS[ln[1]];
        var touch = hasDir && (best === ln[0] || best === ln[1]);
        var lineA = halo * (touch ? 0.20 + 0.55 * bestLit : 0.11);
        if (starVis(s1) < 0.05 && starVis(s2) < 0.05) lineA *= 0.25;
        g.globalAlpha = lineA; g.lineWidth = touch ? 1.7 : 0.9;
        g.beginPath(); g.moveTo(s1._x, s1._y); g.lineTo(s2._x, s2._y); g.stroke();
      }

      // —— 4) 指向针：从盘心射向被点亮那颗的一根细针 ——
      if (hasDir) {
        var bsTip = HALO_STARS[best];
        var dirLen = R * bsTip.r;
        g.save(); g.translate(hx, hy); g.rotate(lightAng);
        var tail = R * 0.52, tip = dirLen - 6, sh = dirLen - 13;
        var ng = g.createLinearGradient(tail, 0, tip, 0);
        ng.addColorStop(0.00, "rgba(255,240,200,0)");
        ng.addColorStop(0.55, "rgba(255,244,214," + (0.26 * halo) + ")");
        ng.addColorStop(1.00, "rgba(255,252,236," + (0.58 * halo * (0.4 + 0.6 * mag)) + ")");
        g.fillStyle = ng;
        g.beginPath();
        g.moveTo(tail, 0);
        g.lineTo(sh, -1.7); g.lineTo(tip, 0); g.lineTo(sh, 1.7);
        g.closePath(); g.fill();
        g.restore();
      }

      // —— 5) 群星：朝鼠标那一侧的点亮，每颗在自己的不规则位置上微闪 ——
      for (var s2 = 0; s2 < HALO_STARS.length; s2++) {
        var st2 = HALO_STARS[s2];
        var lit = starLit(st2, ang, mag, hasDir);
        var tw = 0.74 + 0.26 * Math.sin(t * 1.6 + st2.ph);    // 各自的微闪
        var rr = 4.6 + 3.6 * lit;
        var gr = g.createRadialGradient(st2._x, st2._y, 0, st2._x, st2._y, rr);
        gr.addColorStop(0, "rgba(255,250,232," + (halo * (st2.b + 0.5 * lit) * tw) + ")");
        gr.addColorStop(1, "rgba(255,226,156,0)");
        g.globalAlpha = 1; g.fillStyle = gr;
        g.beginPath(); g.arc(st2._x, st2._y, rr, 0, PI2); g.fill();
        haloDot(st2._x, st2._y, st2.s * (0.92 + 0.95 * lit), halo * (st2.b + 0.45 * lit) * tw,
          lit > 0.42 ? "#fffdf2" : "#ffecc0");
      }

      // —— 6) 被点亮的那颗：白核 + 四芒星芒 + 光晕，全图最亮，落在它自己的位置 ——
      if (hasDir && bestLit > 0.02) {
        var bs = HALO_STARS[best];
        var bx = bs._x, by = bs._y;
        var ga = halo * (0.30 + 0.70 * bestLit);
        var hr = 24 + 24 * bestLit;
        var gg = g.createRadialGradient(bx, by, 0, bx, by, hr);
        gg.addColorStop(0.00, "rgba(255,255,252," + (0.96 * ga) + ")");
        gg.addColorStop(0.22, "rgba(255,248,220," + (0.58 * ga) + ")");
        gg.addColorStop(1.00, "rgba(255,226,150,0)");
        g.globalAlpha = 1; g.fillStyle = gg;
        g.beginPath(); g.arc(bx, by, hr, 0, PI2); g.fill();
        haloFlare(bx, by, 16 + 22 * bestLit, 2.4 + 1.8 * bestLit, halo * (0.46 + 0.54 * bestLit), "#fffdf6");
        g.globalAlpha = halo; g.fillStyle = "#ffffff";
        g.beginPath(); g.arc(bx, by, 2.2 + 2.6 * bestLit, 0, PI2); g.fill();
      }
      g.restore();
    }

    function drawFigure(name, alpha, tr) {
      var im = IMG[name]; if (!im) return;
      g.save(); g.globalAlpha = alpha;
      figureTransform(tr);
      g.drawImage(im, 0, 0, 512, FIG_H);
      g.restore();
    }
    function drawLids(name, lid, tr) {
      var eyes = EYES[name]; if (!eyes || lid < 0.02) return;
      g.save(); headTransform(tr);
      eyes.forEach(function (e) {
        var ex = e[0], ey = e[1];
        // 眼睑：底部固定盖到瞳孔下缘(ey+18)，顶部随 lid 从 ey-30 下移，形成"从上往下闭眼"
        var top = ey - 30 + 48 * lid;   // lid=1 时 top=ey+18，完全盖住
        var cy = (top + (ey + 18)) / 2;
        var hh = (ey + 18 - top) / 2;
        if (hh <= 0.5) return;
        var gr = g.createLinearGradient(0, top, 0, ey + 18);
        gr.addColorStop(0, "#f7d9c2"); gr.addColorStop(1, "#eec8ad");
        g.fillStyle = gr;
        g.beginPath(); g.ellipse(ex, cy, 52, hh, 0, 0, PI2); g.fill();
        // 闭眼到一定程度后画深棕色下弯睫毛线
        if (lid > 0.55) {
          g.globalAlpha = (lid - 0.55) / 0.45;
          g.strokeStyle = "#5a3a28"; g.lineWidth = 3.2; g.lineCap = "round";
          g.beginPath(); g.moveTo(ex - 40, ey - 2);
          g.quadraticCurveTo(ex, ey + 16, ex + 40, ey - 2); g.stroke();
          g.globalAlpha = 1;
        }
      });
      g.restore();
    }
    function drawGaze(name, lid, tr) {
      var eyes = EYES[name]; if (!eyes || lid > 0.72) return;
      // 眼神偏移：eyeX/headY 现在按整屏归一化后可达 ±1.0（旧版 tanh 压缩只有 ±0.5），
      // 系数相应减半，让眼球内部高光的绝对位移量保持原样，不跑出眼眶。
      // 整体“看向”由身体平移 + 绕脚底倾斜承担，眼球只做点睛。
      var ox = S.eyeX * 11, oy = S.headY * 8;
      g.save(); headTransform(tr);
      eyes.forEach(function (e) {
        var ex = e[0], ey = e[1];
        g.save();
        // 瞳孔暗影：跟着鼠标明显偏移，形成"眼珠转过去"的观感
        g.globalAlpha = 0.26 * (1 - lid);
        g.fillStyle = "#3b2216";
        g.beginPath(); g.ellipse(ex + ox * 0.7, ey + oy * 0.6, 7.4, 8.4, 0, 0, PI2); g.fill();
        // 主高光：放大到能看清在移动
        g.globalAlpha = 0.92 * (1 - lid);
        g.fillStyle = "#fffdf7";
        g.beginPath(); g.arc(ex + ox + 3.4, ey + oy - 4.8, 3.5, 0, PI2); g.fill();
        // 次高光
        g.globalAlpha = 0.45 * (1 - lid);
        g.beginPath(); g.arc(ex + ox - 2.8, ey + oy + 3.0, 1.8, 0, PI2); g.fill();
        g.restore();
      });
      g.restore();
    }
    /** 键位中心点坐标 */
    function keyCenter(k, sink) {
      return { x: k.x + k.w / 2, y: k.y + k.h / 2 + (sink || 0) };
    }
    function drawKeyboard(now) {
      // 底座：外扩一圈的圆角梯形，先铺一层下移的暗面作为厚度，再盖顶面（米白，与鼠标同色）。
      var base = kbQuad(-0.05, 1.05, -0.075, 1.045);
      var pad = KB.extrude;
      var bottom = base.map(function (p) { return { x: p.x, y: p.y + pad }; });
      var KBR = 30;   // 底座圆角半径

      g.save();
      g.shadowColor = "rgba(40,35,28,.34)"; g.shadowBlur = 24; g.shadowOffsetY = 12;
      roundQuad(bottom, KBR); g.fillStyle = "#b7ad99"; g.fill();
      g.restore();
      roundQuad(bottom, KBR); g.fillStyle = "#b7ad99"; g.fill();

      roundQuad(base, KBR);
      // 米白底座：渐变在 applyLayout 中缓存复用
      g.fillStyle = kbBgGrad; g.fill();
      g.strokeStyle = "rgba(92,85,72,.58)"; g.lineWidth = 2; g.stroke();

      KEYS.forEach(function (k) {          // 已按纵深排序，靠前的键压在靠后的键上
        // 按键特效持续 650ms：按下瞬间高亮爆发 + 向外扩散波纹
        var age = now - k.hit, hot = age >= 0 && age < 650;
        var q = hot ? 1 - age / 650 : 0;
        var sink = hot ? 2.4 * (age < 120 ? 1 - age / 120 : 0) : 0;
        var d = 3 + 2.2 * k.v;            // 键帽侧壁高度（越靠前越高）
        var top = k.quad.map(function (p) { return { x: p.x, y: p.y + sink }; });
        var wall = top.map(function (p) { return { x: p.x, y: p.y + d }; });
        var kr = clamp(Math.min(k.w, k.h) * 0.32, 3, 7);  // 键帽圆角

        // 键帽侧壁（深色，按下时略下沉）
        g.save();
        if (hot) { g.shadowColor = "rgba(255,214,110," + (0.85 * q) + ")"; g.shadowBlur = 22 * q; }
        roundQuad(wall, kr);
        g.fillStyle = hot ? "#c9a94f" : (k.accent === "mod" ? "#c3bbaa" : "#cbc3b1");
        g.fill();
        g.restore();

        // 键帽顶面（渐变在 applyLayout 中缓存，按 hot/mod/normal 复用）
        roundQuad(top, kr);
        g.fillStyle = hot ? k.gradHot : (k.accent === "mod" ? k.gradMod : k.gradNormal); g.fill();
        g.strokeStyle = hot ? "rgba(180,130,40,.9)" : "rgba(120,112,96,.5)";
        g.lineWidth = 1.1; g.stroke();

        // 键帽标签（深色文字，白键盘上清晰可读）
        if (showKeyLabels && k.label && !k.accent) {
          var fs = clamp(k.w * 0.40, 7, 11);
          g.font = 'bold ' + fs.toFixed(1) + 'px "Microsoft YaHei",sans-serif';
          g.textAlign = "center"; g.textBaseline = "middle";
          g.fillStyle = hot ? "#5a4210" : "#6b665a";
          g.fillText(k.label, k.x + k.w / 2, k.y + k.h / 2 + sink + 1);
        }
      });

      // —— 按键神奇特效：向外扩散波纹（画在最上层）——
      // 只遍历近期有按键的 hotKeys，不再每帧扫全部 ~70 个键。
      for (var hi = hotKeys.length - 1; hi >= 0; hi--) {
        if (now - hotKeys[hi].hit >= 650) hotKeys.splice(hi, 1);
      }
      hotKeys.forEach(function (k) {
        var age = now - k.hit;
        if (age < 0 || age >= 650) return;
        var c = keyCenter(k, 0);
        var cx = c.x, cy = c.y;
        var rr = Math.max(6, Math.min(k.w, k.h) * 0.4);

        // 中心爆闪：按下最初 130ms 金色强光
        if (age < 130) {
          var flash = 1 - age / 130;
          g.save();
          g.globalAlpha = flash;
          var fr = g.createRadialGradient(cx, cy, 0, cx, cy, rr * 3.2);
          fr.addColorStop(0, "rgba(255,255,255,.95)");
          fr.addColorStop(0.4, "rgba(255,236,170,.75)");
          fr.addColorStop(1, "rgba(255,210,100,0)");
          g.fillStyle = fr;
          g.beginPath(); g.arc(cx, cy, rr * 3.2, 0, PI2); g.fill();
          g.restore();
        }

        // 放大版按键：从真实键位「弹起」而非悬空贴片——起跳 lift≈0，随回弹升到 -13px；
        // 原键位留一处凹陷暗面作视觉锚点；放大峰值 1.42，最后 140ms 淡出。
        var bUp = Math.min(1, age / 110);
        var bigScale = 1 + 0.42 * (1 + 1.7 * Math.pow(bUp - 1, 3) + 0.7 * Math.pow(bUp - 1, 2)); // easeOutBack 回弹
        var bigFade = age > 480 ? Math.max(0, 1 - (age - 480) / 140) : 1;
        var lift = -2 - 11 * smoothstep(bUp);
        if (bigFade > 0.01) {
          // 原键位凹陷暗面：把放大键帽「锚」在键盘上，消除悬浮贴片感
          g.save();
          g.globalAlpha = 0.32 * bUp * bigFade;
          roundQuad(k.quad, clamp(Math.min(k.w, k.h) * 0.32, 3, 7));
          g.fillStyle = "#a89e88"; g.fill();
          g.restore();
          var bq = k.quad.map(function (p) {
            return { x: cx + (p.x - cx) * bigScale, y: cy + (p.y - cy) * bigScale + lift };
          });
          var bkr = clamp(Math.min(k.w, k.h) * 0.30 * bigScale, 5, 12);
          g.save();
          g.globalAlpha = bigFade;
          g.shadowColor = "rgba(40,32,16,.45)"; g.shadowBlur = 18; g.shadowOffsetY = 8;
          roundQuad(bq, bkr);
          var bgr = g.createLinearGradient(0, bq[0].y, 0, bq[2].y);
          bgr.addColorStop(0, "#ffffff"); bgr.addColorStop(1, "#e6dfcf");
          g.fillStyle = bgr; g.fill();
          g.shadowColor = "transparent";
          g.strokeStyle = "rgba(90,80,62,.85)"; g.lineWidth = 1.8; g.stroke();
          if (k.label) {
            var bfs = clamp(k.w * 0.52 * bigScale, 9, 18);
            g.font = 'bold ' + bfs.toFixed(1) + 'px "Microsoft YaHei",sans-serif';
            g.textAlign = "center"; g.textBaseline = "middle";
            g.fillStyle = "#4a4236";
            g.fillText(k.label, cx, cy + lift);
          }
          g.restore();
        }

        // 多层向外扩散波纹（错峰启动，形成连续涟漪）
        var rings = 3;
        for (var ri = 0; ri < rings; ri++) {
          var st = ri * 150;
          var local = age - st;
          if (local < 0 || local > 600) continue;
          var pu = local / 600;
          var sp = pu * pu * (3 - 2 * pu);                 // smoothstep 先快后慢
          var ringR = rr + sp * (rr * 7 + ri * 16);
          var ringA = (1 - pu) * (0.9 - ri * 0.22);
          if (ringA <= 0) continue;
          g.save();
          g.strokeStyle = "rgba(224,168,48," + ringA + ")";
          g.lineWidth = 3.2 * (1 - pu) + 0.8;
          g.shadowColor = "rgba(255,200,100," + ringA + ")";
          g.shadowBlur = 15 * (1 - pu) + 3;
          g.beginPath(); g.arc(cx, cy, ringR, 0, PI2); g.stroke();
          g.restore();
        }
      });
    }
    /** 桌沿在人物身上投下的接触阴影，让「站在桌后」读得出来。 */
    function drawDeskShade() {
      var cx = FIG_X + 256 * FIG_SCALE + SLIDE;
      g.save();
      g.translate(cx, KB.by - 6);
      g.scale(1, 0.28);
      var rg = g.createRadialGradient(0, 0, 18, 0, 0, 210);
      rg.addColorStop(0, "rgba(30,26,20,.40)");
      rg.addColorStop(0.55, "rgba(30,26,20,.15)");
      rg.addColorStop(1, "rgba(30,26,20,0)");
      g.fillStyle = rg;
      g.beginPath(); g.arc(0, 0, 210, 0, PI2); g.fill();
      g.restore();
    }
    /** 画面里那只鼠标的坐标：随系统光标在桌面上滑动，让「鼠标在动」这件事被画出来。 */
    function mousePos() {
      // 以前只有 ±4 源像素 ≈ 1 个屏幕像素，等于没动。放大到 ±18/±11，
      // 约占道具自身宽度的 1/4，肉眼能直接看出「它在被推着走」。
      return { x: MOUSE.x + (S.poX || 0) * 12, y: MOUSE.y + (S.poY || 0) * 9 };
    }
    function drawMouse(now) {
      if (!showMouse) return;
      var mp = mousePos();
      var x = mp.x, y = mp.y, w = MOUSE.w, h = MOUSE.h;
      var cx = x + w * 0.5, cy = y + h * 0.5;
      var wx = x + w * 0.5, wy = y + 34;           // 滚轮中心

      /* ---------- 时间轴 ---------- */
      // 左键：0→70ms 压下（快），70→620ms 弹回（慢）。压得深、留得久，才看得见。
      var ca = now - mouseClickAt;
      var press = ca < 0 ? 0 : (ca < 70 ? 1 - Math.pow(1 - ca / 70, 2) : clamp(1 - (ca - 70) / 550, 0, 1));
      var sink = press * 6.5;
      // 滚轮：0→820ms。整体浮起再落回，同时花纹一格一格往上/下滚。
      var wa = now - wheelAt;
      var wheelOn = wa >= 0 && wa < 820;
      var lift = wheelOn ? Math.sin((wa / 820) * Math.PI) * 3.4 : 0;

      /* ---------- 影子 ---------- */
      g.save();
      g.shadowColor = "rgba(0,0,0,.34)"; g.shadowBlur = 18; g.shadowOffsetY = 10;
      roundRect(x + 5, y + 8 - sink * 0.5, w, h, 40);
      g.fillStyle = "rgba(40,35,28,.16)"; g.fill();
      g.restore();

      /* ---------- 鼠标本体 ---------- */
      g.save();
      // 按下时绕底部枢轴压扁 4%：白壳被手指压下去，比单纯平移更有说服力
      if (press > 0.01) {
        var sq = 1 - press * 0.04;
        g.translate(cx, y + h);
        g.scale(sq, 1 - press * 0.015);
        g.translate(-cx, -(y + h));
      }
      g.translate(0, sink - lift);
      var gr = g.createLinearGradient(x, y, x + w, y + h);
      gr.addColorStop(0, "#fcf8ef"); gr.addColorStop(0.52, "#ece6d8"); gr.addColorStop(1, "#cfc7b6");
      roundRect(x, y, w, h, 40); g.fillStyle = gr; g.fill();
      g.strokeStyle = "rgba(92,85,72,.58)"; g.lineWidth = 2.2; g.stroke();
      // 中缝
      g.strokeStyle = "rgba(104,96,80,.62)"; g.lineWidth = 1.8;
      g.beginPath(); g.moveTo(cx, y + 2); g.lineTo(cx, y + h * 0.40); g.stroke();
      // 左键按下：靠「内阴影 + 折痕 + 折痕亮边」表达下沉。
      // 大色块会变成一坨褐色补丁；薄薄的明暗关系才像白壳子上真有一个键被按下去。
      if (press > 0.02) {
        g.save();
        roundRect(x, y, w, h, 40); g.clip();
        // 1) 顶左角内阴影：上沿挡光，形成一个“坑”
        var ig = g.createRadialGradient(x + w * 0.20, y + h * 0.10, 2, x + w * 0.20, y + h * 0.10, w * 0.66);
        ig.addColorStop(0, "rgba(88,70,38," + (0.62 * press) + ")");
        ig.addColorStop(0.50, "rgba(88,70,38," + (0.26 * press) + ")");
        ig.addColorStop(1, "rgba(96,78,44,0)");
        g.fillStyle = ig; g.fillRect(x, y, w, h);
        // 2) 折痕：按键下沿的分界，是“按下去了”最硬的线索
        g.globalAlpha = 0.85 * press;
        g.strokeStyle = "#51401f"; g.lineWidth = 3.0; g.lineCap = "round";
        g.beginPath();
        g.moveTo(x + 6, y + h * 0.31);
        g.quadraticCurveTo(x + w * 0.24, y + h * 0.36, x + w * 0.47, y + h * 0.26);
        g.stroke();
        // 3) 折痕下缘一道亮边：面是凹的，下沿会抓到光
        g.globalAlpha = 0.55 * press;
        g.strokeStyle = "#fffaf0"; g.lineWidth = 1.6;
        g.beginPath();
        g.moveTo(x + 6, y + h * 0.335);
        g.quadraticCurveTo(x + w * 0.24, y + h * 0.385, x + w * 0.47, y + h * 0.285);
        g.stroke();
        g.restore();
      }

      /* ---------- 滚轮：花纹按档位滚动 ---------- */
      g.save();
      roundRect(wx - 5, wy - 13, 10, 26, 5);
      g.fillStyle = "#d8b46a"; g.fill();
      g.strokeStyle = "#8f6d2e"; g.lineWidth = 1.2; g.stroke();
      // 把花纹裁在轮子里面，滚动时不会溢出
      roundRect(wx - 5, wy - 13, 10, 26, 5); g.clip();
      g.strokeStyle = "rgba(78,56,18,.78)"; g.lineWidth = 1.5;
      for (var i = 0; i < 6; i++) {
        var phase = S.wheelStep || 0;
        var ty = wy - 13 + ((i * 4.34 + phase) % 26 + 26) % 26;
        g.beginPath(); g.moveTo(wx - 4, ty); g.lineTo(wx + 4, ty); g.stroke();
      }
      g.restore();

      /* ---------- 按键分界：滚轮下方一道极淡的横向缝，暗示左右键 ---------- */
      g.strokeStyle = "rgba(150,140,120,.34)"; g.lineWidth = 1.6;
      g.beginPath(); g.moveTo(x + w * 0.16, y + h * 0.60); g.lineTo(x + w * 0.84, y + h * 0.60); g.stroke();
      g.restore();

      /* ---------- 滚轮方向箭头：三枚chevron顺着方向一路走 ---------- */
      if (wheelOn) {
        var up = wheelDir > 0;
        for (var c = 0; c < 3; c++) {
          var p = ((wa / 640) + c / 3) % 1;
          var aa = Math.sin(p * Math.PI) * (1 - wa / 1100) * Math.min(1, (820 - wa) / 140);
          if (aa <= 0.02) continue;
          var off = 15 + p * 26;
          var yy = up ? wy - off : wy + off;
          g.save();
          g.globalAlpha = aa;
          g.strokeStyle = "#c8912a";
          g.lineWidth = 3.0; g.lineCap = "round";
          var d = up ? 1 : -1;
          g.beginPath();
          g.moveTo(wx - 5, yy + 4 * d); g.lineTo(wx, yy - 1 * d); g.lineTo(wx + 5, yy + 4 * d);
          g.stroke();
          g.restore();
        }
      }

      /* ---------- 点击：桌面涟漪 + 金色碎点 ---------- */
      if (ca >= 0 && ca < 640) {
        // 两圈涟漪，错开 120ms 出发
        for (var ri = 0; ri < 2; ri++) {
          var ru = (ca - ri * 120) / 620;
          if (ru <= 0 || ru >= 1) continue;
          var ringA = (1 - ru) * 0.34;
          g.save();
          g.strokeStyle = "rgba(201,169,97," + ringA + ")";
          g.lineWidth = 1.8 * (1 - ru) + 0.5;
          g.beginPath();
          g.ellipse(cx, cy + h * 0.46, 16 + ru * 46, (16 + ru * 46) * 0.34, 0, 0, PI2);
          g.stroke();
          g.restore();
        }
        // 碎点：7 颗，按固定角度散开，衰减后消失（无状态、可重入）
        var sp = ca / 420;
        if (sp < 1) {
          for (var si = 0; si < 7; si++) {
            var ang = -Math.PI * 0.15 - si * (Math.PI * 0.7 / 6);
            var dist = 10 + sp * (26 + si * 2.2);
            var sa = (1 - sp) * 0.85;
            g.save();
            g.globalAlpha = sa;
            g.fillStyle = si % 2 ? "#e8bd55" : "#fff1c4";
            g.shadowColor = "rgba(230,180,70,.9)"; g.shadowBlur = 8;
            g.beginPath();
            g.arc(x + w * 0.24 + Math.cos(ang) * dist, y + h * 0.20 + Math.sin(ang) * dist,
                  2.4 * (1 - sp) + 0.7, 0, PI2);
            g.fill();
            g.restore();
          }
        }
      }
    }
    /* ================= 灵气施法 =================
     * 立绘里的仙人本来就拿着拂尘与书，因此不再另画程序化双手（会变成四只手）。
     * 每次敲键 / 点鼠标，从对应袖口飞出一道金色灵气，沿弧线命中键帽并炸开涟漪。
     */
    function qiStart(side) {
      // 拂尘的白色马尾穗子就在人物左上，灵气自穗梢甩出
      return { x: 470 + SLIDE + (side === "L" ? -6 : 6), y: 272 + (side === "L" ? 0 : 10) };
    }
    function emitQi(side, tx, ty, label, now, w, h) {
      var o = qiStart(side);
      S.qi.push({ x0: o.x, y0: o.y, x1: tx, y1: ty, side: side, label: label, t0: now,
                  kw: w || 26, kh: h || 16 });
      if (S.qi.length > 20) S.qi.shift();
    }
    function qiBezier(q, t) {
      var mt = 1 - t;
      var bend = (q.side === "L" ? -1 : 1) * 46;
      var cx = (q.x0 + q.x1) / 2 + bend;
      var cy = (q.y0 + q.y1) / 2 - 52;
      return { x: mt * mt * q.x0 + 2 * mt * t * cx + t * t * q.x1,
               y: mt * mt * q.y0 + 2 * mt * t * cy + t * t * q.y1 };
    }
    function drawAmbientQi(now) {
      for (var s = 0; s < 2; s++) {
        var sx = 470 + SLIDE + (s === 0 ? -6 : 6), sy = 272 + (s === 0 ? 0 : 10);
        for (var k = 0; k < 3; k++) {
          var ph = ((now / 2600) + k * 0.34 + s * 0.17) % 1;
          var px = sx + Math.sin(ph * PI2 + s * 1.7) * 20 * (1 - ph);
          var py = sy - ph * 52;
          var a = Math.sin(ph * Math.PI) * 0.30;
          if (a <= 0.01) continue;
          g.save();
          g.globalAlpha = a;
          g.fillStyle = "#f0cd7a";
          g.shadowColor = "rgba(224,176,74,.9)"; g.shadowBlur = 10;
          g.beginPath(); g.arc(px, py, 1.6 + 1.8 * (1 - ph), 0, PI2); g.fill();
          g.restore();
        }
      }
    }
    /* ================= 鼠标浮尘 =================
     * 用鼠标时角色一动不动，桌面上的浮尘替它「回应」：
     * 一簇金色微粒从鼠标周围涌起、散开、上飘、淡出，沿用环境灵气同一套粒子语言，
     * 所以看起来是同一片空气在动，而不是人又动了一下。
     */
    function dustPuff(now, n, power) {
      power = power || 1;
      var mp = mousePos();
      var cx = mp.x + MOUSE.w * 0.5, cy = mp.y + MOUSE.h * 0.5;
      for (var i = 0; i < n; i++) {
        // 生成点放在道具轮廓外的椭圆环上（半径 46/44 > 道具 37/35），保证不压住壳子
        var ang = -Math.PI + rnd() * Math.PI;
        var rr = 1 + rnd() * 0.18;
        S.dust.push({
          x: cx + Math.cos(ang) * 41 * rr,
          y: cy + Math.sin(ang) * 39 * rr,
          vx: Math.cos(ang) * (8 + rnd() * 14) * power,
          vy: Math.sin(ang) * (6 + rnd() * 10) * power - (10 + rnd() * 6) * power,
          r: 1.0 + rnd() * 1.5,
          t0: now, life: 480 + rnd() * 380
        });
      }
      while (S.dust.length > 64) S.dust.shift();
    }
    /** 鼠标一动就腾起的浮尘：从人物两侧的桌沿升起、向外上飘，绕开身体，绝不糊脸。 */
    function dustPuffSide(now, n, power) {
      power = power || 1;
      var bx = FIG_X + 256 * FIG_SCALE + SLIDE;
      var by = FIG_Y + 632 * FIG_SCALE;
      for (var i = 0; i < n; i++) {
        var side = rnd() < 0.5 ? -1 : 1;
        S.dust.push({
          x: bx + side * (152 + rnd() * 116),
          y: by - rnd() * 44,
          vx: side * (2 + rnd() * 9) * power,
          vy: -(13 + rnd() * 21) * power,
          r: 1.1 + rnd() * 1.7,
          t0: now, life: 560 + rnd() * 460
        });
      }
      while (S.dust.length > 110) S.dust.shift();
    }
    function drawDust(now) {
      for (var i = S.dust.length - 1; i >= 0; i--) {
        var d = S.dust[i], age = now - d.t0, u = age / d.life;
        if (u >= 1) { S.dust.splice(i, 1); continue; }
        // 阻尼上飘：起手很快，被空气刹住后再缓缓升起，像真的浮尘
        var e = 1 - Math.exp(-age / 170);
        var px = d.x + d.vx * e * 1.7;
        var py = d.y + d.vy * e * 1.7 - age * 0.020;
        var a = (1 - u) * (u < 0.18 ? u / 0.18 : 1) * 0.50;
        g.save();
        g.globalAlpha = a;
        g.fillStyle = "#f0cf86";
        // 每粒都不带模糊：模糊叠在一起会变成一片黄雾，糊住道具
        g.beginPath(); g.arc(px, py, d.r * (1 - u * 0.55), 0, PI2); g.fill();
        g.restore();
      }
    }
    function drawQi(now) {
      var DUR = 760;
      for (var i = S.qi.length - 1; i >= 0; i--) {
        var q = S.qi[i], age = now - q.t0;
        if (age > DUR) { S.qi.splice(i, 1); continue; }
        var u = age / DUR;

        // —— 施法源：拂尘梢短促闪光 + 星芒 ——
        if (u < 0.34) {
          var s = u / 0.34, o = qiStart(q.side);
          g.save();
          g.globalAlpha = (1 - s) * 0.95;
          g.fillStyle = "#fff4cf";
          g.shadowColor = "rgba(255,206,96,1)"; g.shadowBlur = 18 + 10 * (1 - s);
          g.beginPath(); g.arc(o.x, o.y, 3 + s * 9, 0, PI2); g.fill();
          g.strokeStyle = "#ffe7a0"; g.lineWidth = 1.5;
          for (var a = 0; a < 4; a++) {
            var an = a * Math.PI / 2 + s * 0.6;
            g.beginPath();
            g.moveTo(o.x + Math.cos(an) * (6 + s * 8), o.y + Math.sin(an) * (6 + s * 8));
            g.lineTo(o.x + Math.cos(an) * (12 + s * 16), o.y + Math.sin(an) * (12 + s * 16));
            g.stroke();
          }
          g.restore();
        }

        // —— 受法目标：键帽升金色光柱 + 扩散涟漪 + 上浮符文 ——
        var rise = clamp((u - 0.06) / 0.18, 0, 1);
        var fade = clamp((1 - u) / 0.42, 0, 1);
        if (rise <= 0 || fade <= 0) continue;
        g.save();
        var hw = q.kw * 0.44, topY = q.y1 - 82 * rise;
        var col = g.createLinearGradient(0, q.y1, 0, topY);
        col.addColorStop(0, "rgba(255,226,140," + (0.95 * fade) + ")");
        col.addColorStop(0.5, "rgba(240,193,92," + (0.5 * fade) + ")");
        col.addColorStop(1, "rgba(236,186,80,0)");
        g.fillStyle = col;
        g.beginPath();
        g.moveTo(q.x1 - hw, q.y1 + 3);
        g.lineTo(q.x1 + hw, q.y1 + 3);
        g.lineTo(q.x1 + hw * 0.35, topY);
        g.lineTo(q.x1 - hw * 0.35, topY);
        g.closePath(); g.fill();
        // 键帽顶面亮光
        g.globalAlpha = fade * 0.9;
        g.fillStyle = "#fff3cf";
        g.shadowColor = "rgba(255,214,110,1)"; g.shadowBlur = 16;
        g.beginPath(); g.ellipse(q.x1, q.y1, hw * 0.9, 4, 0, 0, PI2); g.fill();
        g.shadowBlur = 0;
        // 扩散涟漪（两圈）
        var w = u;
        g.strokeStyle = "#edc165"; g.lineWidth = 2.4 * (1 - w) + 0.4;
        g.globalAlpha = fade * 0.8;
        g.beginPath(); g.ellipse(q.x1, q.y1 + 2, 8 + w * 30, 3 + w * 11, 0, 0, PI2); g.stroke();
        g.globalAlpha = fade * 0.45;
        g.beginPath(); g.ellipse(q.x1, q.y1 + 2, 5 + w * 18, 2 + w * 7, 0, 0, PI2); g.stroke();
        // 上浮符文点
        g.globalAlpha = fade * 0.8; g.fillStyle = "#fff0bd";
        for (var r = 0; r < 3; r++) {
          var rp = (u * 1.4 + r * 0.33) % 1;
          g.beginPath();
          g.arc(q.x1 + Math.sin(rp * 6.28 + r) * 5, q.y1 - rp * 58, 2 - rp, 0, PI2);
          g.fill();
        }
        g.restore();
      }
    }

    function drawBubbles(now) {
      for (var i = S.bubbles.length - 1; i >= 0; i--) {
        var b = S.bubbles[i], age = now - b.t0;
        if (age > 1400) { S.bubbles.splice(i, 1); continue; }
        var u = age / 1400, alpha = Math.pow(1 - u, 1.6);
        if (alpha < 0.22) continue;
        g.save(); g.globalAlpha = alpha;
        var bx = b.x, by = b.y - 30 - 56 * easeInOut(u);
        g.shadowColor = "rgba(216,180,106,.7)"; g.shadowBlur = 14;
        roundRect(bx - 17, by - 16, 34, 30, 9);
        g.fillStyle = "#fffaf0"; g.fill();
        g.shadowBlur = 0; g.strokeStyle = "#d8b46a"; g.lineWidth = 1.4; g.stroke();
        g.fillStyle = "#7a5a20"; g.font = 'bold 15px "Microsoft YaHei",sans-serif';
        g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(b.label, bx, by);
        g.restore();
      }
    }

    /* ================= 帧循环 ================= */
    var raf = 0, timer = 0, renderTimer = 0, lastFrame = 0, afterRender = null, dead = false, debugTicks = 0;
    var dbgPose = null;
    function frame(now) {
      raf = 0; timer = 0;
      if (dead) return;
      now = typeof now === "number" ? now : performance.now();
      CLOCK = now;
      var dt = lastFrame ? Math.min(64, now - lastFrame) : 16;
      lastFrame = now;
      if (!resize()) { schedule(); return; }
      var r = sampleRig(now, dt);
      // 与 figureTransform 中 (tr.body.dx)*FIG_SCALE 完全一致，供桌影/灵气/热区补偿。
      SLIDE = (r.tr.body.dx || 0) * FIG_SCALE;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offX, dpr * offY);
      g.lineJoin = "round"; g.lineCap = "round";
      // 遮挡顺序：人物 → 桌面道具（压住下摆）→ 手（越过桌沿落在键上）
      // 用户要求：脸一个像素都不动。只切画好的整张立绘，不叠视线高光、不画眼睑、
      // 不转头。整图只有极轻呼吸/弹跳。鼠标只驱动键盘打字，不碰脸。
      var base = S.pose;                       // idle / book / sleep
      var pose = base;
      if (dbgPose) pose = dbgPose;              // 调试：钉住某一画好的帧（仅 debug 接口设置）
      if (r.act && r.env > 0.10) {
        var an = r.act.name;
        if (ACTS[an] && ACTS[an].pose && IMG[ACTS[an].pose]) {
          pose = ACTS[an].pose;
        }
      }
      if (!IMG[pose]) pose = "idle";
      // 佛光必须先画：它在头后面，被脸和身子压住，只在轮廓外露出来。
      drawHalo(now, r.tr);
      drawFigure(pose, 1, r.tr);
      // 不再叠任何「眼睛里跟着鼠标跑的高光」：脸是画好的原样，一个点都不加。
      drawDeskShade();
      if (showKeyboard) drawKeyboard(now);
      drawDust(now);
      if (showMouse) drawMouse(now);
      drawAmbientQi(now);
      drawQi(now);
      drawBubbles(now);
      if (afterRender) afterRender();
      schedule();
    }
    function schedule() {
      if (dead || manualRender) return;
      raf = requestAnimationFrame(frame);
    }
    if (manualRender) {
      renderTimer = window.setInterval(function () {
        if (debugTicks < 3 && options.onDebug) { debugTicks++; options.onDebug("render:timer"); }
        frame();
      }, 33);
    } else {
      schedule();
    }

    /* ================= 抓帧与命中 ================= */
    var captureCanvas = null;
    function captureFrame(opacity) {
      if (canvas.width < 8 || canvas.height < 8) return null;
      if (!captureCanvas) captureCanvas = document.createElement("canvas");
      if (captureCanvas.width !== canvas.width || captureCanvas.height !== canvas.height) {
        captureCanvas.width = canvas.width; captureCanvas.height = canvas.height;
      }
      var c2 = captureCanvas.getContext("2d", { willReadFrequently: true });
      if (!c2) return null;
      c2.setTransform(1, 0, 0, 1, 0, 0);
      c2.clearRect(0, 0, captureCanvas.width, captureCanvas.height);
      c2.globalAlpha = clamp(opacity, 0, 1);
      c2.drawImage(canvas, 0, 0);
      return c2.getImageData(0, 0, captureCanvas.width, captureCanvas.height);
    }
    function box(x, y, w, h, pad) {
      pad = pad || 0;
      var x0 = clamp((offX + (x - pad) * scale) / stageW, 0, 1);
      var y0 = clamp((offY + (y - pad) * scale) / stageH, 0, 1);
      var x1 = clamp((offX + (x + w + pad) * scale) / stageW, 0, 1);
      var y1 = clamp((offY + (y + h + pad) * scale) / stageH, 0, 1);
      return [x0, y0, x1 - x0, y1 - y0];
    }
    function hitRegions() {
      if (!stageW || !stageH) return [];
      var cx = FIG_X + 256 * FIG_SCALE + SLIDE;
      var regions = [
        box(cx - 155, FIG_Y + 28, 310, 320, 2),
        box(cx - 130, FIG_Y + 330, 260, 290, 2)
      ];
      if (showKeyboard) {
        regions.push(box(KB.fx0 - 50, KB.by - 30, (KB.fx1 - KB.fx0) + 100, (KB.fy - KB.by) + 80, 2));
      }
      if (showMouse) {
        // 道具会随光标微滑，热区必须跟着走，否则「点得到的位置」和「看到的位置」对不上。
        var mm = mousePos();
        regions.push(box(mm.x - 10, mm.y - 10, MOUSE.w + 20, MOUSE.h + 20, 2));
      }
      return regions;
    }
    function headSideAt(clientX, clientY) {
      var r = canvas.getBoundingClientRect();
      if (!r.width || !r.height || !scale) return 0;
      var sx = (clientX - r.left) / r.width * stageW;
      var sy = (clientY - r.top) / r.height * stageH;
      var vx = (sx - offX) / scale, vy = (sy - offY) / scale;
      var cx = FIG_X + 256 * FIG_SCALE, cy = FIG_Y + 210 * FIG_SCALE;
      var nx = (vx - cx) / 150, ny = (vy - cy) / 150;
      if (nx * nx + ny * ny > 1) return 0;
      return vx < cx ? -1 : 1;
    }

    /* ================= 对外接口 ================= */
    return {
      setInput: function (keys, buttons) {
        keys = keys || new Set(); buttons = buttons || new Set();
        var t = nowMs();
        for (var code of shownKeys) {
          if (!keys.has(code)) shownKeys.delete(code);
        }
        if (followKeys) {
          for (var k of keys) {
            if (!shownKeys.has(k) && KEYMAP[k]) {
              shownKeys.add(k); pressCode(k);
            }
          }
        } else {
          shownKeys = new Set(keys);
        }
        var n = buttons.size || 0;
        buttonsDown = n;
        // 按键响应不再靠 buttons.size 的差分：那个判断在右键、或集合里残留同名按钮时
        // 会漏触发（用户实测「右键没反应」就是这么来的）。现在改由 mouseButton() 显式调用。
        lastActivity = t;
      },
      /**
       * 鼠标按键（左 / 右 / 中）显式入口。由 daoistPet 在每次 mouseDown 时直接调用，
       * 三键一视同仁：都切拂尘帧 + 浮尘；右键/中键再多一簇浮尘并把佛光顶亮，反馈明确可见。
       */
      mouseButton: function (button) {
        if (!button) return;
        wake(nowMs());
        pressMouse(String(button).toLowerCase());
      },
      tap: function (side) { tapSide(side); },
      setOptions: function (o) {
        o = o || {};
        if ("showKeyboard" in o) showKeyboard = !!o.showKeyboard;
        if ("showMouse" in o) showMouse = !!o.showMouse;
        if ("followKeys" in o) {
          followKeys = !!o.followKeys;
          if (!followKeys) shownKeys.clear();
        }
        if ("leftMouse" in o) leftMouse = !!o.leftMouse;
        if ("sleepMinutes" in o) {
          SLEEP_AFTER = (+o.sleepMinutes > 0 ? clamp(+o.sleepMinutes, 1, 120) : 1e12) * 60000;
        }
        if ("idleActions" in o) {
          idleActions = !!o.idleActions; S.act = null;
          S.nextIdle = nowMs() + 9600 + rnd() * 900;
        }
        if ("showKeyLabels" in o) showKeyLabels = !!o.showKeyLabels;
        if ("pixelRatio" in o) { dpr = clamp(+o.pixelRatio || 1, 1, 3); resize(); }
        lastActivity = nowMs();
      },
      mouseMoved: function () {
        var t = nowMs(); wake(t); lastMouseAt = t; lastActivity = t;
        S.wigX = clamp(S.wigX + (rnd() - 0.5) * 0.16, -0.2, 0.2);
        S.wigY = clamp(S.wigY + (rnd() - 0.5) * 0.12, -0.15, 0.15);
      },
      mouseWheel: function (delta) {
        var t = nowMs(); wake(t); lastMouseAt = t; lastActivity = t;
        if (delta) {
          // 整图不再因滚轮跳动（角色不动）；回应改成道具浮起 + 桌面浮尘。
          S.wheelBump = 0;
          // 下面两行以前漏了：drawMouse 里滚轮花纹滚动、整体上下浮、方向箭头
          // 全靠 wheelAt / wheelDir 驱动，没赋值等于整段滚轮动画是死代码，从没播过。
          wheelAt = t;
          wheelDir = delta > 0 ? 1 : -1;
          // 档位累加：花纹一格一格走，动画结束也不会瞬间归位跳一下
          S.wheelStep = (((S.wheelStep || 0) - wheelDir * 4.34) % 26 + 26) % 26;
          reactToMouse("wheel", t);
          dustPuff(t, 5, 0.85);
        }
      },
      clear: function () {
        var t = nowMs(); wake(t);
        shownKeys.clear(); buttonsDown = 0; petUntil = 0;
        lastKeyAt = -1e9; lastMouseAt = -1e9; mouseClickAt = -1e9; wheelAt = -1e9; wheelDir = 0;
        S.bubbles.length = 0; S.qi.length = 0;
        ["L", "R"].forEach(function (s) { S.hands[s].task = null; S.hands[s].label = "—"; });
        KEYS.forEach(function (k) { k.hit = -1e9; });
        hotKeys.length = 0;
      },
      state: function () {
        var t = nowMs();
        if (S.sleeping || (SLEEP_AFTER < 1e11 && t - lastActivity > SLEEP_AFTER)) return "sleeping";
        if (petUntil > t) return "petting";
        if (t - lastKeyAt < 3000) return "typing";
        if (showMouse && t - lastMouseAt < 2200) return "mouse";
        return "idle";
      },
      idleAction: function () { return S.act ? S.act.name : ""; },
      headSideAt: headSideAt,
      hitRegions: hitRegions,
      setPointerNdc: function (x, y) {
        var nx = clamp(+x || 0, -1, 1), ny = clamp(+y || 0, -1, 1);
        var dx = nx - (S.pointer.x || 0), dy = ny - (S.pointer.y || 0);
        S.pointer.x = nx; S.pointer.y = ny;
        // 鼠标真在晃（不是静止时的一两像素抖动）→ 桌面腾起浮尘。
        // 60ms 节流，避免一帧叠十几簇变成黄雾。
        // 浮尘由 mouseMovedSignal 统一负责（它不依赖数值变化，饱和时也不会漏）。
        if (dx || dy) { lastMouseAt = nowMs(); }
      },
      setMouseActive: function () {
        var t = nowMs(); wake(t); lastMouseAt = t; lastActivity = t;
      },
      /**
       * 「系统报告鼠标在动」这件事本身的信号。
       * 归一化后的指针值在离角色 380px 外就贴死在 ±1，靠它做差分会漏掉移动，
       * 所以前端每个 mouseMoved 事件都发一次这个信号：浮尘只按时间节流，不看数值差。
       */
      mouseMovedSignal: function (power) {
        var t = nowMs();
        lastMouseAt = t; lastActivity = t;
        if (t - (S.shiftAt || 0) > 55) {
          S.shiftAt = t;
          dustPuffSide(t, 3, clamp(+power || 0.85, 0.5, 1.4));
          if (rnd() < 0.45) dustPuff(t, 1, 0.7);
        }
      },
      nudgeMouse: function (dx, dy) {
        S.wigX = clamp(S.wigX + (+dx || 0), -0.2, 0.2);
        S.wigY = clamp(S.wigY + (+dy || 0), -0.15, 0.15);
      },
      setLayout: function (id) { applyLayout(id); },
      setAfterRender: function (callback) { afterRender = typeof callback === "function" ? callback : null; },
      captureFrame: captureFrame,
      debug: {
        state: function () {
          return {
            hands: { L: { x: S.hands.L.cur.x, y: S.hands.L.cur.y }, R: { x: S.hands.R.cur.x, y: S.hands.R.cur.y } },
            rest: { L: restFor("L"), R: restFor("R") },
            showMouse: showMouse, leftMouse: leftMouse, mouseSide: mouseSide(),
            buttonsDown: buttonsDown, lastMouseAt: lastMouseAt, lastKeyAt: lastKeyAt,
            mouseClickAt: mouseClickAt, wheelAt: wheelAt, wheelDir: wheelDir
          };
        },
        forceAct: function (name) {
          var t = nowMs(); wake(t);
          if (name === "sleep") { S.sleeping = true; S.act = null; return; }
          triggerAct(name, t);
        },
        forcePose: function (name) { dbgPose = name || null; },
        sleep: function () { S.sleeping = true; S.act = null; lastActivity = -1e9; },
        wake: function () { wake(nowMs()); }
      },
      destroy: function () {
        dead = true;
        if (raf) cancelAnimationFrame(raf);
        window.clearTimeout(timer);
        window.clearInterval(renderTimer);
        afterRender = null;
        canvas.remove();
      }
    };
  };
})(window);
