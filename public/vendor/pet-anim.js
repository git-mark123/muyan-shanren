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
    // 把任意可迭代输入规范成 Set：避免调用方传 Array 时 buttons.size 为 undefined 导致点击失效
    function asSet(v) {
      if (v instanceof Set) return v;
      var s = new Set();
      if (v && typeof v[Symbol.iterator] === "function") {
        try { for (var x of v) s.add(x); } catch (e) { /* 忽略非法输入 */ }
      }
      return s;
    }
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
    // 尺寸缓存：clientWidth/clientHeight 会强制 layout flush，改为尺寸变化时才读取。
    // ResizeObserver 不可用时降级为 window resize 事件；首帧 sizeDirty=true 保证同步拿到布局（抓帧页面亦然）。
    var sizeDirty = true, sizeObserver = null;
    function markSizeDirty() { sizeDirty = true; }
    if (typeof ResizeObserver === "function") {
      try { sizeObserver = new ResizeObserver(markSizeDirty); sizeObserver.observe(host); } catch (e) { sizeObserver = null; }
    }
    if (!sizeObserver) window.addEventListener("resize", markSizeDirty);
    function resize() {
      if (!sizeDirty && stageW && stageH) return true;
      var w = host.clientWidth || 660, h = host.clientHeight || 480;
      if (!w || !h) return false;   // 仍为 0 时保持脏，下帧重试
      sizeDirty = false;
      stageW = w; stageH = h;
      var pw = Math.max(8, Math.round(w * dpr)), ph = Math.max(8, Math.round(h * dpr));
      if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
      scale = Math.min(w / W, h / H);
      offX = (w - W * scale) / 2;
      offY = (h - H * scale) / 2;
      return true;
    }

    /* ================= 立绘资源 ================= */
    var POSES = ["idle", "typing", "sleep", "happy", "beard", "book", "divine", "stretch", "yawn"];
    var IMG = {}, SPLIT = {}, loaded = 0;
    var EYES = {
      idle: [[191, 230], [319, 229]], beard: [[191, 230], [319, 229]],
      book: [[191, 230], [319, 229]], divine: [[191, 230], [319, 229]],
      stretch: [[191, 234], [319, 233]], yawn: [[191, 230], [319, 229]],
      happy: [[191, 230], [319, 229]], typing: [[191, 230], [319, 229]],
      sleep: null
    };
    function makeSplit(img) {
      var w = img.naturalWidth, h = img.naturalHeight;
      if (!w || !h) return null;   // 立绘异常(0尺寸)时不建空 canvas，交由上层降级
      var cut = Math.round(h * 0.42), f = Math.round(h * 0.045);
      // 头身双不透明重叠带：head 的不透明区下延到 cut+ov，body 的上延到 cut-ov。
      // 扭头时 head 绕颈部旋转，接缝线在角色轮廓两侧会上下错位 ±(轮廓半宽·sinθ)
      // （13° 时约 ±26px）；若头/身渐隐带在 cut 处刚好错开，错位就会露出竖向透明缝，
      // 在垂落的长发/脖子交界处表现为「头发缺口」。这里留 ~2ov 的双不透明带把错位吞掉，
      // 两份同内容叠加 alpha 仍为 255，既不透背景也不产生半透明横线。
      var ov = Math.round(f * 1.5);
      function part(head) {
        var c = document.createElement("canvas"); c.width = w; c.height = h;
        var x = c.getContext("2d");
        x.drawImage(img, 0, 0);
        x.globalCompositeOperation = "destination-in";
        // head: cut+ov → cut+3f 渐隐；body: cut-3f → cut-ov 渐显。
        // 中间 cut-ov ~ cut+ov 两片都不透明，旋转错位被完全覆盖。
        var gr = x.createLinearGradient(0,
          head ? cut + ov : cut - f * 3,
          0,
          head ? cut + f * 3 : cut - ov);
        if (head) { gr.addColorStop(0, "#000"); gr.addColorStop(1, "transparent"); }
        else { gr.addColorStop(0, "transparent"); gr.addColorStop(1, "#000"); }
        x.fillStyle = gr; x.fillRect(0, 0, w, h);
        return c;
      }
      return { head: part(true), body: part(false), w: w, h: h };
    }
    POSES.forEach(function (name) {
      var im = new Image();
      im.onload = function () {
        if (dead) return;   // 实例已销毁，忽略在途加载回调
        var split = makeSplit(im);
        if (split) { IMG[name] = im; SPLIT[name] = split; loaded++; }
        else if (options.onError) options.onError("pet-anim: 立绘尺寸异常 " + name);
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
    var MOUSE = { x: 806, y: 596, w: 74, h: 70 };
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
      // 只接受自有键，避免 id="__proto__"/"constructor" 取到原型对象后 .forEach 崩溃
      id = Object.prototype.hasOwnProperty.call(DATA.layouts, id) ? id : "65";
      activeLayout = id;
      var meta = (DATA.meta && Object.prototype.hasOwnProperty.call(DATA.meta, id) && DATA.meta[id]) || { units: 15, rows: 5 };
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
        // 预存静态几何与字体：键帽顶面/侧壁四边形、圆角、标签字体只随布局变化，
        // 避免每帧给 ~70 个键各 map 出 2 个对象数组 + 重拼 font 字符串（渲染分配热点）。
        var d = 3 + 2.2 * k.v;
        k.topQuad = k.quad.map(function (p) { return { x: p.x, y: p.y }; });
        k.wallQuad = k.quad.map(function (p) { return { x: p.x, y: p.y + d }; });
        k.kr = clamp(Math.min(k.w, k.h) * 0.32, 3, 7);
        k.cx = k.x + k.w / 2; k.cy = k.y + k.h / 2;
        k.fontLabel = 'bold ' + clamp(k.w * 0.40, 7, 11).toFixed(1) + 'px "Microsoft YaHei",sans-serif';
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
    var REST = { L: { x: 0, y: 0 }, R: { x: 0, y: 0 } };
    var S = {
      pointer: { x: 0.24, y: -0.04 }, wigX: 0, wigY: 0,
      headX: 0, headY: 0, eyeX: 0,
      blink: { mode: "wait", t: 0, delay: 5200, lid: 0, dbl: false },
      sleeping: false, act: null, nextIdle: 4600, idleGaze: 0,
      pose: "idle",   // 当前主姿态（直接切换，不叠化）
      // 变换平滑缓存：把「目标变换」与「渲染变换」分离，逐帧缓动逼近，形成关键帧过渡
      smooth: { headRot: 0, headDy: 0, bodySy: 0, bounce: 0, bodyDy: 0 },
      bubbles: [],
      qi: [],
      hands: {
        L: { cur: { x: 0, y: 0 }, task: null, down: 0, lift: 0, label: "—" },
        R: { cur: { x: 0, y: 0 }, task: null, down: 0, lift: 0, label: "—" }
      }
    };
    var ACTS = {
      stretch: { dur: 2200, headRot: -11, bodySy: 0.075, headDy: -5, bodyDy: -5 },
      yawn: { dur: 2000, headRot: -5, headDy: 3, lid: 0 },
      beard: { dur: 2100, headRot: 13, headDy: -6 },
      book: { dur: 1900, headRot: 9, headDy: 4 },
      divine: { dur: 2300, headRot: -7, headDy: -3, lid: 0 },
      happy: { dur: 1500, bounce: 2.6 },
      lookL: { dur: 1400, headRot: -13, pose: "idle" },
      lookR: { dur: 1400, headRot: 13, pose: "idle" }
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
    function pressMouse() {
      if (!showMouse) return;
      var now = nowMs(), side = mouseSide(), h = S.hands[side];
      var target = mouseRest();
      h.task = {
        start: { x: h.cur.x, y: h.cur.y }, target: target, t0: now,
        prep: 30, travel: clamp(80 + Math.hypot(target.x - h.cur.x, target.y - h.cur.y) * 0.45, 90, 220),
        press: 110, total: 0
      };
      h.task.total = 30 + h.task.travel + 110;
      h.label = "●";
      mouseClickAt = now;
      emitQi(side, target.x, target.y, "●", now, MOUSE.w, MOUSE.h);
      S.bubbles.push({ x: target.x, y: MOUSE.y - 6, label: "●", t0: now, side: side });
      if (S.bubbles.length > 14) S.bubbles.shift();
      lastMouseAt = now; lastActivity = now;
    }
    function tapSide(side) {
      side = side === "Right" || side === "R" || side === "r" ? "R" : "L";
      var now = nowMs(), h = S.hands[side];
      wake(now);   // 睡眠时点角色也应唤醒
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
      // idle 时自主缓慢视线游移（约 7.3s 一个来回），让角色"活"起来；不与鼠标/打字视线争抢
      var canIdleGaze = !S.act && !S.sleeping && now - lastKeyAt > 2500 && now - lastMouseAt > 2500;
      var gazeTarget = canIdleGaze ? Math.sin(PI2 * t / 7.3) * 0.18 : 0;
      S.idleGaze += (gazeTarget - S.idleGaze) * smoothK(dt, 700);
      var gx = clamp(S.pointer.x + S.wigX + S.idleGaze, -1, 1);
      var gy = clamp(S.pointer.y + S.wigY, -1, 1);
      S.headX += (gx - S.headX) * smoothK(dt, 95);
      S.headY += (gy - S.headY) * smoothK(dt, 95);
      S.eyeX += (gx - S.eyeX) * smoothK(dt, 30);
      S.wigX *= Math.exp(-dt / 420); S.wigY *= Math.exp(-dt / 420);
      updateBlink(dt);
      // 打字/刚打完字时不插闲置动作，避免打断「捧书」姿态（用户要求打字时角色只看书）；
      // 条件满足才触发，否则把 nextIdle 顺延一小段，防止条件一解除就立刻连插。
      if (!S.act && now > S.nextIdle && !S.sleeping && idleActions) {
        if (now - lastKeyAt > 2600) {
          var pool = ["stretch", "yawn", "beard", "book", "divine", "happy", "lookL", "lookR"];
          triggerAct(pool[Math.floor(rnd() * pool.length)], now);
          S.nextIdle = now + 4800 + rnd() * 3800;
        } else {
          S.nextIdle = now + 900;
        }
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
      var aLid = a ? (a.lid || 0) * env : 0;
      // 目标变换值（动作驱动的头部旋转/位移、身体缩放、弹跳、身体位移）
      var tHeadRot = (S.sleeping ? 9 : 0) + (a ? (a.headRot || 0) * env : 0);
      var tHeadDy = 2.6 * headBreath + S.headY * 3 + (S.sleeping ? 4 : 0) + (a ? (a.headDy || 0) * env : 0);
      var tBodySy = (S.sleeping ? 0.016 : 0.024) * breath + (a ? (a.bodySy || 0) * env : 0);
      var tBounce = a && a.bounce ? a.bounce * Math.abs(Math.sin(PI2 * t / 0.5)) * env : 0;
      var tBodyDy = a && a.bodyDy ? a.bodyDy * env : 0;
      // 逐帧缓动逼近：变换值平滑跟随目标，动作进出自然形成关键帧过渡（消除瞬间突变）
      var sm = S.smooth;
      var kRot = smoothK(dt, 160), kDy = smoothK(dt, 140), kSy = smoothK(dt, 160), kB = smoothK(dt, 90);
      sm.headRot += (tHeadRot - sm.headRot) * kRot;
      sm.headDy += (tHeadDy - sm.headDy) * kDy;
      sm.bodySy += (tBodySy - sm.bodySy) * kSy;
      sm.bounce += (tBounce - sm.bounce) * kB;
      sm.bodyDy += (tBodyDy - sm.bodyDy) * kB;
      var tr = {
        body: {
          rot: 0.55 * sway * (S.sleeping ? 0.4 : 1),
          sx: 1 - 0.008 * breath,
          sy: 1 + sm.bodySy,
          dy: (S.sleeping ? 7 : 0) + sm.bounce + sm.bodyDy
        },
        head: {
          dx: S.headX * 5,
          dy: sm.headDy,
          rot: -0.4 * sway + S.headX * 5 + sm.headRot
        }
      };
      return { tr: tr, env: env, act: act, lid: clamp(Math.max(S.blink.lid, aLid), 0, 1) };
    }

    /* ================= 绘制 ================= */
    function headTransform(tr) {
      var ax = FIG_X + 256 * FIG_SCALE, ay = FIG_Y + 210 * FIG_SCALE;
      g.translate(ax + tr.head.dx * FIG_SCALE, ay + tr.head.dy * FIG_SCALE);
      g.rotate(tr.head.rot * RAD);
      g.scale(FIG_SCALE, FIG_SCALE);
      g.translate(-256, -210);
    }
    function bodyTransform(s, tr) {
      var ax = FIG_X + 256 * FIG_SCALE;
      var ay = FIG_Y + s.h * 0.92 * FIG_SCALE + tr.body.dy * FIG_SCALE;
      g.translate(ax, ay);
      g.rotate(tr.body.rot * RAD);
      g.scale(FIG_SCALE * tr.body.sx, FIG_SCALE * tr.body.sy);
      g.translate(-256, -s.h * 0.92);
    }
    function drawFigure(name, alpha, tr) {
      var s = SPLIT[name]; if (!s) return;
      g.save(); g.globalAlpha = alpha;
      g.save(); bodyTransform(s, tr); g.drawImage(s.body, 0, 0); g.restore();
      g.save(); headTransform(tr); g.drawImage(s.head, 0, 0); g.restore();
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
      var ox = S.eyeX * 5.5, oy = S.headY * 4;
      g.save(); headTransform(tr);
      eyes.forEach(function (e) {
        var ex = e[0], ey = e[1];
        g.save();
        g.globalAlpha = 0.12 * (1 - lid);
        g.fillStyle = "#3b2216";
        g.beginPath(); g.ellipse(ex + ox * 0.62, ey + oy * 0.48, 8.6, 9.6, 0, 0, PI2); g.fill();
        g.globalAlpha = 0.9 * (1 - lid);
        g.fillStyle = "#fffdf7";
        g.beginPath(); g.arc(ex + ox + 3.2, ey + oy - 4.6, 2.5, 0, PI2); g.fill();
        g.globalAlpha = 0.42 * (1 - lid);
        g.beginPath(); g.arc(ex + ox - 2.6, ey + oy + 2.8, 1.3, 0, PI2); g.fill();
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
        // 复用布局时预存的四边形；仅当按键下沉(sink>0)时才现算带偏移的顶面
        var top = sink ? k.quad.map(function (p) { return { x: p.x, y: p.y + sink }; }) : k.topQuad;
        var wall = sink ? top.map(function (p) { return { x: p.x, y: p.y + 3 + 2.2 * k.v }; }) : k.wallQuad;
        var kr = k.kr;  // 键帽圆角（预存）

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
          g.font = k.fontLabel;
          g.textAlign = "center"; g.textBaseline = "middle";
          g.fillStyle = hot ? "#5a4210" : "#6b665a";
          g.fillText(k.label, k.cx, k.cy + sink + 1);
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
      var cx = FIG_X + 256 * FIG_SCALE;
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
    function drawMouse(now) {
      if (!showMouse) return;
      var x = MOUSE.x, y = MOUSE.y, w = MOUSE.w, h = MOUSE.h;
      var press = clamp(1 - (now - mouseClickAt) / 150, 0, 1);
      var wheelAge = now - wheelAt;
      var spin = wheelAge < 520 ? wheelDir * Math.sin((wheelAge / 520) * PI2) * 4 : 0;
      g.save();
      g.shadowColor = "rgba(0,0,0,.34)"; g.shadowBlur = 18; g.shadowOffsetY = 10;
      roundRect(x + 5, y + 8, w, h, 40);
      g.fillStyle = "rgba(40,35,28,.16)"; g.fill();
      g.restore();
      var gr = g.createLinearGradient(x, y, x + w, y + h);
      gr.addColorStop(0, "#fcf8ef"); gr.addColorStop(0.52, "#ece6d8"); gr.addColorStop(1, "#cfc7b6");
      roundRect(x, y, w, h, 40); g.fillStyle = gr; g.fill();
      g.strokeStyle = "rgba(92,85,72,.58)"; g.lineWidth = 2.2; g.stroke();
      g.strokeStyle = "rgba(120,112,96,.42)"; g.lineWidth = 1.4;
      g.beginPath(); g.moveTo(x + w * 0.5, y + 2); g.lineTo(x + w * 0.5, y + h * 0.40); g.stroke();
      if (press > 0.02) {
        g.save(); g.globalAlpha = press * 0.55;
        roundRect(x + 8, y + 7, w * 0.38, h * 0.25, 22);
        g.fillStyle = "#c9b98f"; g.fill();
        g.restore();
      }
      var wx = x + w * 0.5, wy = y + 34;
      roundRect(wx - 5, wy - 13, 10, 26, 5);
      g.fillStyle = "#d8b46a"; g.fill();
      g.strokeStyle = "#8f6d2e"; g.lineWidth = 1.2; g.stroke();
      g.strokeStyle = "rgba(80,58,20,.72)"; g.lineWidth = 1.4;
      for (var i = -1; i <= 1; i++) {
        g.beginPath(); g.moveTo(wx - 3, wy + i * 5 + spin * 0.3); g.lineTo(wx + 3, wy + i * 5 + spin * 0.3); g.stroke();
      }
      g.strokeStyle = "rgba(190,160,100,.5)"; g.lineWidth = 1.6;
      g.beginPath(); g.arc(x + w * 0.31, y + h * 0.70, 10, Math.PI * 0.1, Math.PI * 1.4); g.stroke();
      g.beginPath(); g.arc(x + w * 0.47, y + h * 0.70, 10, Math.PI * 0.1, Math.PI * 1.4); g.stroke();
      if (wheelAge < 520) {
        var a = 1 - wheelAge / 520;
        g.save(); g.globalAlpha = a;
        g.fillStyle = "#6d4d18"; g.font = 'bold 16px "Microsoft YaHei",sans-serif';
        g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText(wheelDir > 0 ? "↑" : "↓", wx, wy - 30 - 10 * a);
        g.restore();
      }
    }
    /* ================= 灵气施法 =================
     * 立绘里的仙人本来就拿着拂尘与书，因此不再另画程序化双手（会变成四只手）。
     * 每次敲键 / 点鼠标，从对应袖口飞出一道金色灵气，沿弧线命中键帽并炸开涟漪。
     */
    function qiStart(side) {
      // 拂尘的白色马尾穗子就在人物左上，灵气自穗梢甩出
      return { x: 470 + (side === "L" ? -6 : 6), y: 272 + (side === "L" ? 0 : 10) };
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
    // 环境灵气光点精灵：预渲染一次径向渐变，避免每帧 6 次 shadowBlur 高斯模糊（渲染热点）
    var qiGlowSprite = null;
    function makeQiGlowSprite() {
      var c = document.createElement("canvas"); c.width = c.height = 24;
      var x = c.getContext("2d");
      var gr = x.createRadialGradient(12, 12, 0, 12, 12, 12);
      gr.addColorStop(0, "rgba(255,242,205,1)");
      gr.addColorStop(0.35, "rgba(240,205,122,.85)");
      gr.addColorStop(1, "rgba(224,176,74,0)");
      x.fillStyle = gr; x.fillRect(0, 0, 24, 24);
      return c;
    }
    function drawAmbientQi(now) {
      if (!qiGlowSprite) qiGlowSprite = makeQiGlowSprite();
      for (var s = 0; s < 2; s++) {
        var sx = 470 + (s === 0 ? -6 : 6), sy = 272 + (s === 0 ? 0 : 10);
        for (var k = 0; k < 3; k++) {
          var ph = ((now / 2600) + k * 0.34 + s * 0.17) % 1;
          var px = sx + Math.sin(ph * PI2 + s * 1.7) * 20 * (1 - ph);
          var py = sy - ph * 52;
          var a = Math.sin(ph * Math.PI) * 0.30;
          if (a <= 0.01) continue;
          var r = 1.6 + 1.8 * (1 - ph);
          g.save();
          g.globalAlpha = a;
          g.drawImage(qiGlowSprite, px - r * 2, py - r * 2, r * 4, r * 4);
          g.restore();
        }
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
    function frame(now) {
      raf = 0; timer = 0;
      if (dead) return;
      now = typeof now === "number" ? now : performance.now();
      CLOCK = now;
      // dt 钳制在 [0,64]：系统时钟回拨会得到负值，令 smoothK 变负、缓动发散；超过 64ms（卡顿/后台恢复）则截顶防跳变。
      var dt = lastFrame ? clamp(now - lastFrame, 0, 64) : 16;
      lastFrame = now;
      try {
        if (!resize()) return;
        var r = sampleRig(now, dt);
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, canvas.width, canvas.height);
        g.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offX, dpr * offY);
        g.lineJoin = "round"; g.lineCap = "round";
        // 遮挡顺序：人物 → 桌面道具（压住下摆）→ 手（越过桌沿落在键上）
        // 单帧只画一个立绘（不叠化/不交叉淡入）：动作优先，其次当前姿态，切换瞬间直接换帧，
        // 连贯性由 sampleRig 里逐帧缓动的姿态变换（头转/身体缩放）保证。
        var base = S.pose;
        var actPose = r.act && (ACTS[r.act.name] && (ACTS[r.act.name].pose || r.act.name));
        // 立绘在动作刚起步（env>0.12，约 130ms）就切，不再等到动作中段；
        // 头部/身体的缓动变换仍在，所以硬切立绘不会显得突兀。
        var pose = (r.env > 0.12 && actPose && SPLIT[actPose]) ? actPose : base;
        drawFigure(pose, 1, r.tr);
        drawGaze(pose, r.lid, r.tr);
        drawLids(pose, r.lid, r.tr);
        drawDeskShade();
        if (showKeyboard) drawKeyboard(now);
        if (showMouse) drawMouse(now);
        drawAmbientQi(now);
        drawQi(now);
        drawBubbles(now);
        if (afterRender) afterRender();
      } catch (e) {
        // 单帧异常不能中断 rAF 链，否则桌宠永久卡死；把错误上报后继续下一帧。
        if (options.onError) options.onError("pet-anim: frame " + String(e));
      } finally {
        schedule();
      }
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
      var cx = FIG_X + 256 * FIG_SCALE;
      var regions = [
        box(cx - 155, FIG_Y + 28, 310, 320, 2),
        box(cx - 130, FIG_Y + 330, 260, 290, 2)
      ];
      if (showKeyboard) {
        regions.push(box(KB.fx0 - 50, KB.by - 30, (KB.fx1 - KB.fx0) + 100, (KB.fy - KB.by) + 80, 2));
      }
      if (showMouse) regions.push(box(MOUSE.x - 10, MOUSE.y - 10, MOUSE.w + 20, MOUSE.h + 20, 2));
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
        keys = asSet(keys); buttons = asSet(buttons);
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
        if (n !== buttonsDown) {
          buttonsDown = n;
          if (n > 0) {
            wake(t);
            lastMouseAt = t;
            pressMouse();
            if (rnd() < 0.18) triggerAct("happy", t);
          }
        }
        lastActivity = t;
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
          S.nextIdle = nowMs() + 4200 + rnd() * 3600;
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
          wheelAt = t; wheelDir = delta > 0 ? 1 : -1;
          S.wigY = clamp(S.wigY - wheelDir * 0.04, -0.15, 0.15);
          if (rnd() < 0.42) triggerAct(wheelDir > 0 ? "lookR" : "lookL", t);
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
        S.pointer.x = clamp(+x || 0, -1, 1);
        S.pointer.y = clamp(+y || 0, -1, 1);
      },
      setMouseActive: function () {
        var t = nowMs(); wake(t); lastMouseAt = t; lastActivity = t;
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
        sleep: function () { S.sleeping = true; S.act = null; lastActivity = -1e9; },
        wake: function () { wake(nowMs()); }
      },
      destroy: function () {
        dead = true;
        if (raf) cancelAnimationFrame(raf);
        window.clearTimeout(timer);
        window.clearInterval(renderTimer);
        if (sizeObserver) { try { sizeObserver.disconnect(); } catch (e) {} sizeObserver = null; }
        else window.removeEventListener("resize", markSizeDirty);
        afterRender = null;
        canvas.remove();
      }
    };
  };
})(window);
