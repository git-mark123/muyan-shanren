/*!
 * tex-daoshi.js —— 木雁山人 · 桌面仙人 程序化贴图（水墨淡彩）
 *
 * 全部贴图由 Canvas 2D 代码绘制，不引用外部图片、不做 AI 生图：4K 下清晰、可开源、无版权问题。
 * 对外暴露 window.DAOSHI_TEX，每个工厂函数接收 THREE，返回 THREE.CanvasTexture；
 * THREE 缺失、无 document（Node 自检）或绘制抛错时返回 null，绝不抛异常打断启动。
 *
 * 用法：
 *   var tex = DAOSHI_TEX.robe(THREE);            // 单张
 *   var all = DAOSHI_TEX.all(THREE);             // 一次生成全部，失败项为 null
 *
 * 注意：canvas 只在被调用的函数内部创建，模块顶层不触碰 DOM，便于 Node 侧静态检查。
 */
(function (root) {
  'use strict';

  /* 配色表（低饱和水墨淡彩；白袍 / 青灰 / 暖肤 / 墨 / 灰蓝书） */
  var PAL = {
    robeBase:  '#f6f3ec', // 道袍底色（暖白）
    robeShade: '#e9e3d6', // 袍面褶皱浅影
    robeDeep:  '#d9d2c1', // 袍面暗部
    collar:    '#7f8d89', // 交领青灰
    face:      '#fae1d0', // 暖肤（Q版粉嫩）
    faceEdge:  '#eec4ad', // 面部边缘暗部
    hair:      '#fbfbf8', // 白发底
    hairLine:  '#c8c6bd', // 发丝浅灰
    beard:     '#f8f6f0', // 白毛须底
    book:      '#5c6b7a', // 书封灰蓝
    bookDeep:  '#485563', // 书脊深灰蓝
    bookMark:  '#f2ecdc', // 书签条米白
    whisk:     '#f7f4ee', // 拂尘白毛底
    paper:     '#f1e9d8', // 宣纸米白
    paperFiber:'#d8cbb0', // 纸纤维
    mat:       '#b7a684', // 蒲团麻黄
    matDark:   '#9a8968', // 蒲团暗纹
    ink:       '#2b2d2c'  // 描边墨色
  };

  function nowMs() {
    if (typeof performance !== 'undefined' && performance.now) return performance.now();
    return Date.now();
  }

  /* 可复现的伪随机（同一种子出同一套笔触，避免每次刷新纹理漂移） */
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function makeCanvas(size) {
    if (typeof document === 'undefined' || !document || !document.createElement) return null;
    var c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    return c;
  }

  function paintBase(ctx, size, color) {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, size, size);
  }

  /* ---------------- 各贴图绘制 ---------------- */

  // 道袍：暖白底 + 手绘感褶皱阴影 + 极淡布纹，可平铺
  function paintRobe(ctx, s, rnd) {
    paintBase(ctx, s, PAL.robeBase);
    var x, y, f, fx, fw, g, cx, c;

    // 细布纹（经纬低透明度）
    ctx.lineWidth = 1;
    for (y = 0; y < s; y += 3) {
      ctx.strokeStyle = 'rgba(120,110,90,0.035)';
      ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(s, y + 0.5); ctx.stroke();
    }
    for (x = 0; x < s; x += 3) {
      ctx.strokeStyle = 'rgba(120,110,90,0.025)';
      ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, s); ctx.stroke();
    }

    // 不规则竖向褶皱软影（水墨晕开，不是塑料渐变）
    var folds = 6;
    for (f = 0; f < folds; f++) {
      fx = ((f + 0.5) / folds) * s + (rnd() - 0.5) * 60;
      fw = s * 0.06 + rnd() * s * 0.05;
      g = ctx.createLinearGradient(fx - fw, 0, fx + fw, 0);
      g.addColorStop(0, 'rgba(127,141,137,0)');
      g.addColorStop(0.5, 'rgba(127,141,137,0.16)');
      g.addColorStop(1, 'rgba(127,141,137,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(fx - fw, 0);
      ctx.quadraticCurveTo(fx + (rnd() - 0.5) * 40, s * 0.5, fx - fw, s);
      ctx.lineTo(fx + fw, s);
      ctx.quadraticCurveTo(fx + (rnd() - 0.5) * 40, s * 0.5, fx + fw, 0);
      ctx.closePath(); ctx.fill();
    }

    // 淡折痕笔触
    ctx.lineWidth = 1;
    for (c = 0; c < 10; c++) {
      cx = rnd() * s;
      ctx.strokeStyle = 'rgba(90,80,60,0.10)';
      ctx.beginPath();
      ctx.moveTo(cx, 0);
      ctx.bezierCurveTo(cx + 10, s * 0.3, cx - 10, s * 0.7, cx + 6, s);
      ctx.stroke();
    }
  }

  // 面部：暖白偏粉 + 双颊红晕（Q版气色）。球体 UV：眼睛在 v≈0.42，红晕在两侧下方。
  function paintFace(ctx, s) {
    var g = ctx.createRadialGradient(s / 2, s / 2, s * 0.15, s / 2, s / 2, s * 0.56);
    g.addColorStop(0, '#fbe4d3');
    g.addColorStop(0.72, PAL.face);
    g.addColorStop(1, PAL.faceEdge);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
    // 双颊红晕：three 球面 UV 正面中心约 u=0.5，v=0.5；两颊在 u≈0.36/0.64, v≈0.56
    [[0.35, 0.55], [0.65, 0.55]].forEach(function (c) {
      var cx = c[0] * s, cy = c[1] * s;
      var bl = ctx.createRadialGradient(cx, cy, 0, cx, cy, s * 0.075);
      bl.addColorStop(0, 'rgba(232,140,132,0.5)');
      bl.addColorStop(0.6, 'rgba(236,158,148,0.25)');
      bl.addColorStop(1, 'rgba(236,158,148,0)');
      ctx.fillStyle = bl;
      ctx.fillRect(cx - s * 0.09, cy - s * 0.09, s * 0.18, s * 0.18);
    });
  }

  // 白发：细密浅灰发丝笔触，透明度分层
  function paintHair(ctx, s, rnd) {
    paintBase(ctx, s, PAL.hair);
    var i, x, wob;
    for (i = 0; i < 260; i++) {
      x = rnd() * s;
      wob = (rnd() - 0.5) * 30;
      ctx.strokeStyle = 'rgba(160,158,148,' + (0.05 + rnd() * 0.08) + ')';
      ctx.lineWidth = 1 + rnd() * 1.2;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.bezierCurveTo(x + wob, s * 0.33, x - wob, s * 0.66, x + wob * 0.6, s);
      ctx.stroke();
    }
  }

  // 胡须：更粗的白毛束，末端渐隐
  function paintBeard(ctx, s, rnd) {
    paintBase(ctx, s, PAL.beard);
    var i, x, y0, len, a, g;
    for (i = 0; i < 120; i++) {
      x = rnd() * s;
      y0 = rnd() * s * 0.2;
      len = s * (0.4 + rnd() * 0.5);
      a = 0.08 + rnd() * 0.1;
      g = ctx.createLinearGradient(0, y0, 0, y0 + len);
      g.addColorStop(0, 'rgba(150,148,138,' + a + ')');
      g.addColorStop(1, 'rgba(150,148,138,0)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 2.5 + rnd() * 2.5;
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.quadraticCurveTo(x + (rnd() - 0.5) * 18, y0 + len * 0.5, x + (rnd() - 0.5) * 12, y0 + len);
      ctx.stroke();
    }
  }

  // 线装书：灰蓝布纹 + 书签条 + 书脊缝线
  function paintBook(ctx, s, rnd) {
    paintBase(ctx, s, PAL.book);
    var y, x;
    for (y = 0; y < s; y += 4) {
      ctx.strokeStyle = 'rgba(0,0,0,0.08)';
      ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(s, y + 0.5); ctx.stroke();
    }
    for (x = 0; x < s; x += 4) {
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, s); ctx.stroke();
    }
    // 书脊深带
    ctx.fillStyle = PAL.bookDeep;
    ctx.fillRect(0, 0, s * 0.12, s);
    // 米白书签条
    ctx.fillStyle = PAL.bookMark;
    ctx.fillRect(s * 0.55, 0, s * 0.08, s);
    // 书脊缝线（虚线）
    ctx.strokeStyle = 'rgba(242,236,220,0.7)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    ctx.beginPath(); ctx.moveTo(s * 0.14, 0); ctx.lineTo(s * 0.14, s); ctx.stroke();
    ctx.setLineDash([]);
  }

  // 拂尘白毛：柔顺细丝
  function paintWhisk(ctx, s, rnd) {
    paintBase(ctx, s, PAL.whisk);
    var i, x;
    for (i = 0; i < 180; i++) {
      x = rnd() * s;
      ctx.strokeStyle = 'rgba(150,145,130,' + (0.05 + rnd() * 0.07) + ')';
      ctx.lineWidth = 1 + rnd() * 1.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.bezierCurveTo(x + 12, s * 0.3, x - 12, s * 0.7, x + 8, s);
      ctx.stroke();
    }
  }

  // 宣纸案面：米白 + 极淡纤维与细碎斑点
  function paintPaper(ctx, s, rnd) {
    paintBase(ctx, s, PAL.paper);
    var i, x, y, len, ang;
    for (i = 0; i < 160; i++) {
      x = rnd() * s; y = rnd() * s;
      len = 20 + rnd() * 60; ang = rnd() * Math.PI;
      ctx.strokeStyle = 'rgba(160,140,100,0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      ctx.stroke();
    }
    for (i = 0; i < 220; i++) {
      ctx.fillStyle = 'rgba(140,120,80,0.06)';
      ctx.fillRect(rnd() * s, rnd() * s, 1.5, 1.5);
    }
  }

  // 蒲团 / 席面：麻黄经纬编织
  function paintMat(ctx, s, rnd) {
    paintBase(ctx, s, PAL.mat);
    var strip = 18, y, x;
    for (y = 0; y < s; y += strip) {
      ctx.fillStyle = (y / strip) % 2 ? PAL.matDark : 'rgba(255,255,255,0.06)';
      ctx.fillRect(0, y, s, strip);
    }
    ctx.globalAlpha = 0.12;
    for (x = 0; x < s; x += strip) {
      ctx.fillStyle = PAL.matDark;
      ctx.fillRect(x, 0, strip, s);
    }
    ctx.globalAlpha = 1;
  }

  // 描边墨色：淡淡竖向墨色渐变（供轮廓 / 接缝材质取色）
  function paintInk(ctx, s) {
    var g = ctx.createLinearGradient(0, 0, 0, s);
    g.addColorStop(0, PAL.ink);
    g.addColorStop(1, '#3a3c39');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  }

  /* ---------------- 贴图装配 ---------------- */

  function build(THREE, size, painter, seed) {
    if (!THREE || !THREE.CanvasTexture) return null;
    var c = makeCanvas(size);
    if (!c) return null;
    var ctx = c.getContext('2d');
    if (!ctx) return null;
    var rnd = mulberry32(seed || 1);
    painter(ctx, size, rnd);

    var tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    // 兼容新旧 three：新版用 colorSpace，旧版回退 encoding
    if (THREE.SRGBColorSpace) {
      tex.colorSpace = THREE.SRGBColorSpace;
    } else if (THREE.sRGBEncoding !== undefined) {
      tex.encoding = THREE.sRGBEncoding;
    }
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  }

  var API = {
    robe:  function (THREE) { return build(THREE, 1024, paintRobe, 11); },
    face:  function (THREE) { return build(THREE, 512,  paintFace, 22); },
    hair:  function (THREE) { return build(THREE, 1024, paintHair, 33); },
    beard: function (THREE) { return build(THREE, 1024, paintBeard, 44); },
    book:  function (THREE) { return build(THREE, 1024, paintBook, 55); },
    whisk: function (THREE) { return build(THREE, 1024, paintWhisk, 66); },
    paper: function (THREE) { return build(THREE, 1024, paintPaper, 77); },
    mat:   function (THREE) { return build(THREE, 1024, paintMat, 88); },
    ink:   function (THREE) { return build(THREE, 512,  paintInk, 99); },

    /* 一次生成全部；任一失败项返回 null，不影响其余。__lastMs 记录本次合计耗时(ms) */
    all: function (THREE) {
      var out = {};
      var names = ['robe', 'face', 'hair', 'beard', 'book', 'whisk', 'paper', 'mat', 'ink'];
      var t0 = nowMs();
      names.forEach(function (n) {
        try { out[n] = API[n](THREE); } catch (e) { out[n] = null; }
      });
      API.__lastMs = nowMs() - t0;
      return out;
    },

    PALETTE: PAL
  };

  root.DAOSHI_TEX = API;
})(typeof window !== 'undefined' ? window : globalThis);
