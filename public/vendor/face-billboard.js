/*!
 * face-billboard.js —— 3D 骨架 + Q 版立绘脸 混合渲染（备选方案）
 * 挂载：window.FACE_BILLBOARD = { patchHead(THREE, rig, opts) }
 *
 * 原理：
 *  1. 从 idle.png / happy.png 裁出同一块头部区域（含大眼、白眉、红晕、鼻），
 *     做成两张 CanvasTexture；边缘超椭圆羽化，贴合球头肤色。
 *  2. 用椭球截面公式生成微弯网格（曲面 billboard），中心前凸、边缘后收，
 *     避免大角度转动露 rectangular 边。
 *  3. happy 贴图作为第二层，由原 lidL/lidR.scale.y（眨眼通道）驱动交叉淡入。
 *  4. 虹膜单独抽成可移动圆片：底图对应位置挖洞，overlay 圆片跟随
 *     pupilL/pupilR.position 微移，避免"动画空转"。
 *  5. 原几何五官只设 visible=false，节点与变换完整保留，动画层无需改动。
 *
 * 依赖：THREE（ pet3d 已加载）、同域 PNG（Vite public/sprites）。
 */
window.FACE_BILLBOARD = window.FACE_BILLBOARD || {};

(function (FB) {
  'use strict';

  const DEFAULTS = {
    basePath: '/sprites/',
    idleSrc: 'idle.png',
    happySrc: 'happy.png',
    // 立绘像素裁剪框（512x856 原图）
    crop: { x: 100, y: 85, w: 312, h: 220 },
    scale: 0.0032,          // 1 立绘像素 = 0.0032 世界单位
    centerSpriteY: 200,     // 裁剪框中心对应的立绘 y
    eyeSpriteY: 250,        // 立绘瞳孔 y → 3D head.eyeY
    eyeY: 0.44,             // buildHead metrics.eyeY（头局部坐标）
    pupils: [{ x: 190, y: 250 }, { x: 316, y: 250 }],
    holeR: 13,              // 底图挖洞半径（立绘像素）
    irisR: 30,              // 虹膜圆片半径（立绘像素）
    gazeGain: 0.20,         // 原 pupil 位移 → 脸卡位移 增益
    gazeMax: 0.016,         // 最大虹膜位移（世界单位）
    offsetZ: 0.022,         // 相对椭球面的前浮量，防 z-fighting / 鼻尖穿出
    curve: { rx: 0.60, ry: 0.95, rz: 0.55 },
    headCY: 0.46,           // buildHead 中头心局部 y
    renderOrder: 8,
    autoUpdate: true
  };

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('face-billboard: 无法加载 ' + src));
      img.src = src;
    });
  }

  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }

  /** 超椭圆羽化 alpha：只淡化裁框四边，保留头发与脸颊细节 */
  function feather(ctx, w, h, power, inner, outer) {
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    for (let y = 0; y < h; y++) {
      const dy = Math.abs((y - h / 2) / (h / 2));
      for (let x = 0; x < w; x++) {
        const dx = Math.abs((x - w / 2) / (w / 2));
        const r = Math.pow(Math.pow(dx, power) + Math.pow(dy, power), 1 / power);
        const a = 1 - clamp((r - inner) / (outer - inner), 0, 1);
        d[(y * w + x) * 4 + 3] *= a * a * (3 - 2 * a);
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  /** 椭球前表面 z（相对 head group 局部坐标） */
  function surfaceZ(THREE, cfg, x, y) {
    const c = cfg.curve;
    const nx = x / c.rx;
    const ny = (y - cfg.headCY) / c.ry;
    const k = Math.max(0.04, 1 - nx * nx - ny * ny);
    return c.rz * Math.sqrt(k) + cfg.offsetZ;
  }

  /** 带弧度的网格：局部坐标以 (cx,cy) 为中心，z 按椭球面采样 */
  function curvedGeo(THREE, cfg, w, h, cx, cy, sx, sy) {
    const g = new THREE.PlaneGeometry(w, h, sx || 24, sy || 18);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = cx + pos.getX(i);
      const py = cy + pos.getY(i);
      pos.setZ(i, surfaceZ(THREE, cfg, px, py) - surfaceZ(THREE, cfg, cx, cy));
    }
    pos.needsUpdate = true;
    g.computeVertexNormals();
    return g;
  }

  function texFromCanvas(THREE, canvas) {
    const t = new THREE.CanvasTexture(canvas);
    if ('colorSpace' in t && THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace;
    else if ('encoding' in t && THREE.sRGBEncoding) t.encoding = THREE.sRGBEncoding;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  }

  /** 隐藏原几何五官（节点本身保留，供动画层继续写 transform） */
  function hideLegacyFeatures(headGroup, nodes, store) {
    const hide = (o) => {
      if (!o || o === headGroup || store.has(o)) return;
      store.set(o, o.visible);
      o.visible = false;
    };
    ['eyeL', 'eyeR', 'pupilL', 'pupilR', 'lidL', 'lidR', 'browL', 'browR'].forEach((k) => {
      const n = nodes[k];
      if (!n) return;
      // 眼睛组整体隐藏（含 iris / hl / lidGroup），但保留节点对象
      if (n.parent && n.parent !== headGroup && n.parent.type === 'Group') hide(n.parent);
      else hide(n);
    });
    // 头壳的反向壳描边、后脑球冠会在脸卡边缘穿出（他们比头壳略大），一并隐藏
    if (nodes.head) {
      (nodes.head.children || []).slice().forEach(hide);
    }
    if (nodes.hairBack) {
      const cap = (nodes.hairBack.children || []).find(
        (o) => o.isMesh && o.geometry && o.geometry.type === 'SphereGeometry'
      );
      if (cap) hide(cap);
    }
    if (headGroup) {
      headGroup.traverse((o) => {
        if (!o.isMesh || o.name === 'faceBillboard') return;
        const p = o.position;
        // 鼻尖 / 下巴 / 嘴：位于球面前方且在中上部
        if (p.z > 0.30 && p.y > 0.10 && p.y < 0.55) hide(o);
      });
    }
  }

  function restoreLegacyFeatures(store) {
    store.forEach((v, o) => { o.visible = v; });
    store.clear();
  }

  /**
   * 给 rig 的头部贴上立绘脸卡。
   * @param {*} THREE  three 命名空间
   * @param {object} rig pet3d 的 rig（需含 rig.head = {group,nodes,metrics}）
   * @param {object} opts 见 DEFAULTS
   * @returns {{ready:Promise, update:Function, restore:Function, api:object}}
   */
  FB.patchHead = function patchHead(THREE, rig, opts) {
    const cfg = Object.assign({}, DEFAULTS, opts || {});
    cfg.crop = Object.assign({}, DEFAULTS.crop, (opts && opts.crop) || {});
    cfg.curve = Object.assign({}, DEFAULTS.curve, (opts && opts.curve) || {});

    const headRes = rig && rig.head;
    const headGroup = (headRes && headRes.group) || (rig && rig.headMesh && rig.headMesh.parent);
    const nodes = (headRes && headRes.nodes) || (rig && rig.nodes) || {};
    if (!headGroup) throw new Error('face-billboard: 找不到 head group');

    const api = {
      ready: null, update: function () {}, restore: function () {},
      headGroup: headGroup, meshes: [], irises: [], blink: 0
    };
    const hiddenStore = new Map();

    const cardW = cfg.crop.w * cfg.scale;
    const cardH = cfg.crop.h * cfg.scale;
    const cardY = cfg.eyeY + (cfg.eyeSpriteY - cfg.centerSpriteY) * cfg.scale;
    const canvasW = cfg.crop.w * 2, canvasH = cfg.crop.h * 2;

    function drawFace(img) {
      const c = makeCanvas(canvasW, canvasH);
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.clearRect(0, 0, canvasW, canvasH);
      ctx.drawImage(img, cfg.crop.x, cfg.crop.y, cfg.crop.w, cfg.crop.h, 0, 0, canvasW, canvasH);
      feather(ctx, canvasW, canvasH, 4, 0.88, 1.0);
      return c;
    }

    /** 底图挖掉瞳孔区域（否则虹膜圆片移动时会重影） */
    function punchIrises(ctx) {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      cfg.pupils.forEach((p) => {
        const x = (p.x - cfg.crop.x) * 2;
        const y = (p.y - cfg.crop.y) * 2;
        const r = cfg.holeR * 2;
        const grd = ctx.createRadialGradient(x, y, r * 0.7, x, y, r);
        grd.addColorStop(0, 'rgba(0,0,0,1)');
        grd.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grd;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      });
      ctx.restore();
    }

    /** 从立绘抽出虹膜圆片（含眼白与高光），圆形羽化边缘 */
    function makeIrisCanvas(img, p) {
      const R = cfg.irisR * 2;
      const size = R * 2;
      const c = makeCanvas(size, size);
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.clearRect(0, 0, size, size);
      ctx.drawImage(
        img,
        p.x - cfg.irisR, p.y - cfg.irisR, cfg.irisR * 2, cfg.irisR * 2,
        0, 0, size, size
      );
      // 圆形 alpha 羽化
      const im = ctx.getImageData(0, 0, size, size), d = im.data;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const rr = Math.hypot(x - R, y - R) / R;
        const a = 1 - clamp((rr - 0.80) / 0.20, 0, 1);
        d[(y * size + x) * 4 + 3] *= a * a * (3 - 2 * a);
      }
      ctx.putImageData(im, 0, 0);
      return c;
    }

    function addLayer(canvas, cx, cy, w, h, order, opacity) {
      const mat = new THREE.MeshBasicMaterial({
        map: texFromCanvas(THREE, canvas),
        transparent: true,
        opacity: opacity == null ? 1 : opacity,
        depthWrite: false,
        side: THREE.FrontSide
      });
      const mesh = new THREE.Mesh(curvedGeo(THREE, cfg, w, h, cx, cy, 32, 24), mat);
      mesh.position.set(cx, cy, surfaceZ(THREE, cfg, cx, cy));
      mesh.renderOrder = order;
      mesh.frustumCulled = false;
      mesh.name = 'faceBillboard';
      headGroup.add(mesh);
      api.meshes.push(mesh);
      return mesh;
    }

    const srcIdle = cfg.basePath + cfg.idleSrc;
    const srcHappy = cfg.basePath + cfg.happySrc;

    api.ready = Promise.all([loadImage(srcIdle), loadImage(srcHappy)]).then(([idle, happy]) => {
      // 1) 底图（睁眼）
      const idleCanvas = drawFace(idle);
      punchIrises(idleCanvas.getContext('2d'));
      addLayer(idleCanvas, 0, cardY, cardW, cardH, cfg.renderOrder, 1);

      // 2) 闭眼笑脸：由眨眼通道淡入
      const happyCanvas = drawFace(happy);
      const happyMesh = addLayer(happyCanvas, 0, cardY, cardW, cardH, cfg.renderOrder + 1, 0);
      api.happyMesh = happyMesh;

      // 3) 虹膜圆片（独立可动，盖住底图挖洞）
      cfg.pupils.forEach((p, i) => {
        const ix = (p.x - (cfg.crop.x + cfg.crop.w / 2)) * cfg.scale;
        const iy = cardY - (p.y - cfg.centerSpriteY) * cfg.scale;
        const size = cfg.irisR * 2 * cfg.scale;
        const mesh = addLayer(
          makeIrisCanvas(idle, p), ix, iy, size, size,
          cfg.renderOrder + 2, 1
        );
        mesh.userData.base = { x: ix, y: iy, z: mesh.position.z };
        mesh.userData.srcNode = nodes[i === 0 ? 'pupilL' : 'pupilR'];
        api.irises.push(mesh);
      });

      // 4) 隐藏原几何五官（节点保留）
      hideLegacyFeatures(headGroup, nodes, hiddenStore);

      // 5) 逐帧代理：读原节点变换 → 驱动脸卡
      let blinkSmooth = 0;
      api.update = function update() {
        // 眨眼：pet3d 写 lidL.scale.y = 1 - 0.9 * lid
        let lid = 0;
        ['lidL', 'lidR'].forEach((k) => {
          const n = nodes[k];
          if (n) lid = Math.max(lid, clamp((1 - n.scale.y) / 0.9, 0, 1));
        });
        blinkSmooth = lerp(blinkSmooth, lid, 0.35);
        api.blink = blinkSmooth;
        if (happyMesh) happyMesh.material.opacity = blinkSmooth;

        // 视线：pet3d 写 pupilL.position.x/y = gaze * eyeR * 0.5
        api.irises.forEach((m) => {
          const n = m.userData.srcNode, b = m.userData.base;
          if (!n) return;
          const dx = clamp(n.position.x * cfg.gazeGain, -cfg.gazeMax, cfg.gazeMax);
          const dy = clamp(n.position.y * cfg.gazeGain, -cfg.gazeMax, cfg.gazeMax);
          m.position.set(b.x + dx, b.y + dy, b.z - Math.abs(dx) * 0.06);
          m.material.opacity = 1 - blinkSmooth;
          m.visible = blinkSmooth < 0.92;
        });

        // 眉毛微动：映射到极小的卡面倾斜，体现"眉毛在动"而不破坏贴合
        if (nodes.browL && nodes.browR) {
          const b = (nodes.browL.rotation.z - nodes.browR.rotation.z) * 0.02;
          api.meshes[0].rotation.z = clamp(b, -0.02, 0.02);
        }
      };

      if (cfg.autoUpdate !== false) {
        const tick = () => { api.update(); requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      }
      return api;
    }).catch((err) => {
      api.error = err;
      if (typeof console !== 'undefined') console.warn(err.message);
      return api;
    });

    api.restore = function restore() {
      restoreLegacyFeatures(hiddenStore);
      api.meshes.forEach((m) => {
        if (m.parent) m.parent.remove(m);
        if (m.material.map) m.material.map.dispose();
        m.geometry.dispose(); m.material.dispose();
      });
      api.meshes.length = 0; api.irises.length = 0;
      api.update = function () {};
    };

    return api;
  };
})(window.FACE_BILLBOARD);
