/*!
 * model-daoshi.js ——「盘坐木雁山人」程序化三维模型
 *
 * 挂载：window.DAOSHI_MODEL = { build, buildHead }
 *
 * 坐标约定（其他模块已按这套坐标对齐，勿改）：
 *   - 世界坐标，y 向上，z 朝观众；
 *   - 本模型 group 局部原点 = 地面（y=0 是地面，蒲团与盘坐都在其上）；
 *   - 头组局部原点 = 脖根。
 *
 * 纯程序化几何：球体 / 样条 / 旋转体 / 挤出体 / 反向壳描边，不加载任何外部模型或图片。
 * 材质全部 MeshBasicMaterial（全项目不走光照，保持水墨平涂插画感）。
 *
 * 贴图容错：window.DAOSHI_TEX 为 null、或某张贴图缺失时，退回纯色 MeshBasicMaterial。
 * 贴图键位：robe / face / hair / beard / book / whisk / paper / mat / ink。
 */
window.DAOSHI_MODEL = window.DAOSHI_MODEL || {};

(function (MODEL) {
  'use strict';

  /* ------------------------------------------------------------------ *
   * 调色板（水墨淡彩；tex 缺失时的纯色兜底）
   * ------------------------------------------------------------------ */
  const PAL = {
    robe: '#f2f0e9',        // 道袍 月白
    robeShadow: '#dbd7cb',   // 袍内 / 暗部
    face: '#fae1d0',         // 肤色（粉嫩）
    skinShadow: '#efc9b2',   // 眼皮 / 下巴暗部
    hair: '#fbfbf8',         // 白发（亮白）
    beard: '#f8f6f0',        // 白须（亮白）
    brow: '#e8e6de',         // 白眉
    book: '#6d5a45',         // 书封
    paper: '#f6f1e3',        // 书页
    mat: '#b7a683',          // 蒲团
    ink: '#33332e',          // 描边 / 眉眼
    mouth: '#8a4a4a',        // 嘴
    sash: '#8d9b97',         // 腰带 灰
    collar: '#7f8d89',       // 交领 灰边
    wood: '#7a6248',         // 拂尘柄
    eyeWhite: '#f6f1e6',
    iris: '#4a3c36',
    pupil: '#141412',
    hl: '#ffffff'
  };

  /* ------------------------------------------------------------------ *
   * 小工具
   * ------------------------------------------------------------------ */
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

  /** 取贴图；tex 整体为空或某张为空时返回 null */
  function texOf(tex, key) {
    return (tex && tex[key] && tex[key].isTexture) ? tex[key] : null;
  }

  /** 材质工厂：有贴图用贴图（颜色置白保真），否则退回兜底纯色 */
  function makeMat(tex, key, fallback, opts) {
    const m = new THREE.MeshBasicMaterial(Object.assign({ color: fallback }, opts || {}));
    if (texOf(tex, key)) { m.map = texOf(tex, key); m.color.set('#ffffff'); }
    return m;
  }

  /** 反向壳描边：把子网格放大一圈，BackSide 只画背面，形成淡墨轮廓线 */
  function outlineShell(mesh, scale, color) {
    const shell = new THREE.Mesh(
      mesh.geometry,
      new THREE.MeshBasicMaterial({ color: color, side: THREE.BackSide })
    );
    shell.scale.setScalar(scale);
    shell.renderOrder = 0;
    mesh.renderOrder = 1;
    mesh.add(shell);
    return shell;
  }

  /** 描边统一参数：淡墨色、放大系数（半径 1 单位外扩约 0.01） */
  const OUTLINE = { color: '#46463f', scale: 1.010 };

  /** 空白关节 Object3D，position 即关节坐标（在本 group 内） */
  function jointAt(x, y, z) {
    const j = new THREE.Object3D();
    j.position.set(x, y, z);
    return j;
  }

  /* ------------------------------------------------------------------ *
   * 手掌：圆角方盒（挤出圆角矩形）+ 拇指短柱；掌面朝下，指尖朝 +z
   * ------------------------------------------------------------------ */
  function buildHand(side, mats) {
    const g = new THREE.Group();
    g.name = side < 0 ? 'handL' : 'handR';

    // 圆角矩形掌面
    const w = 0.24, d = 0.30, h = 0.09, r = 0.045;
    const sh = new THREE.Shape();
    const x = w / 2, y = d / 2;
    sh.moveTo(-x + r, -y);
    sh.lineTo(x - r, -y);
    sh.quadraticCurveTo(x, -y, x, -y + r);
    sh.lineTo(x, y - r);
    sh.quadraticCurveTo(x, y, x - r, y);
    sh.lineTo(-x + r, y);
    sh.quadraticCurveTo(-x, y, -x, y - r);
    sh.lineTo(-x, -y + r);
    sh.quadraticCurveTo(-x, -y, -x + r, -y);
    const palmGeo = new THREE.ExtrudeGeometry(sh, {
      depth: h, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012,
      bevelSegments: 2, curveSegments: 6
    });
    palmGeo.rotateX(-Math.PI / 2); // 厚度落到 y 轴，掌面朝下
    const palm = new THREE.Mesh(palmGeo, mats.robe);
    g.add(palm);

    // 拇指：朝身体中线一侧的短柱，略向下压
    const thumb = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.11, 12), mats.skin);
    thumb.position.set(-side * 0.13, -0.02, 0.02);
    thumb.rotation.z = side * 0.5;
    g.add(thumb);

    return g;
  }

  /* ------------------------------------------------------------------ *
   * 袖口（只做接口一圈，袖管由 PET_LIMB 沿手臂曲线扫掠）
   * ------------------------------------------------------------------ */
  function buildCuff(side, elbow, wrist, mats) {
    const dir = wrist.clone().sub(elbow).normalize();
    const geo = new THREE.CylinderGeometry(0.158, 0.132, 0.30, 20, 1, true);
    const cuffMat = mats.robe.clone();
    cuffMat.side = THREE.DoubleSide;
    const cuff = new THREE.Mesh(geo, cuffMat);
    cuff.quaternion.setFromUnitVectors(V3(0, 1, 0), dir);
    cuff.position.copy(elbow.clone().lerp(wrist, 0.35));
    cuff.name = side < 0 ? 'sleeveL' : 'sleeveR';
    return cuff;
  }

  /* ------------------------------------------------------------------ *
   * 拂尘：细木柄 + 散开的白毛锥团
   * ------------------------------------------------------------------ */
  function buildWhisk(mats) {
    const g = new THREE.Group();
    g.name = 'whisk';

    // 柄：长 0.7，略向外斜
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.7, 12), mats.wood);
    const handleDir = V3(0.18, 1, 0.22).normalize();
    handle.quaternion.setFromUnitVectors(V3(0, 1, 0), handleDir);
    handle.position.copy(handleDir.clone().multiplyScalar(0.35));
    g.add(handle);

    // 毛团根（柄梢），12 根细锥向扇面散开，团径约 0.35
    const root = handleDir.clone().multiplyScalar(0.72);
    const N = 12;
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1) - 0.5;              // -0.5..0.5
      const ang = Math.PI * (i / (N - 1));
      const tip = V3(
        root.x + t * 0.30 + Math.cos(ang) * 0.05,
        root.y - 0.26,
        root.z + Math.sin(ang) * 0.10 + t * 0.12
      );
      const mid = root.clone().lerp(tip, 0.5);
      const curve = new THREE.QuadraticBezierCurve3(root.clone(), mid, tip);
      const strand = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 8, 0.013, 5, false),
        mats.whisk
      );
      // 末端收细：尖端叠一根小锥
      const taper = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.09, 6), mats.whisk);
      const td = tip.clone().sub(mid).normalize();
      taper.quaternion.setFromUnitVectors(V3(0, 1, 0), td);
      taper.position.copy(tip.clone().sub(td.clone().multiplyScalar(0.045)));
      g.add(strand, taper);
    }
    return g;
  }

  /* ------------------------------------------------------------------ *
   * 线装书：封面 + 书页 + 书脊 + 书签条
   * ------------------------------------------------------------------ */
  function buildBook(mats) {
    const g = new THREE.Group();
    g.name = 'book';

    // 封面（竖版：宽 0.5 × 高 0.36 × 厚 0.06）
    const cover = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.36, 0.06), mats.book);
    g.add(cover);

    // 书页（略内收，露出前口）
    const pages = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.33, 0.045), mats.paper);
    pages.position.set(0.01, 0, 0.004);
    g.add(pages);

    // 书脊（左侧窄条）
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.36, 0.065), mats.book);
    spine.position.set(-0.245, 0, 0);
    g.add(spine);

    // 书签条：自下沿垂下
    const ribbon = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.18, 0.006), mats.mouth);
    ribbon.position.set(0.12, -0.26, 0.01);
    g.add(ribbon);

    return g;
  }

  /* ------------------------------------------------------------------ *
   * 头部（独立可调用：buildHead 兜底）
   * 局部原点 = 脖根；头心局部 (0, 0.42, 0)，头椭球半径 (0.55, 0.52, 0.50)
   * ------------------------------------------------------------------ */
  function buildHead(THREE, tex) {
    const group = new THREE.Group();
    group.name = 'daoshiHead';
    const nodes = {};

    const mats = {
      face: makeMat(tex, 'face', PAL.face),
      hair: makeMat(tex, 'hair', PAL.hair),
      beard: makeMat(tex, 'beard', PAL.beard),
      brow: makeMat(tex, 'brow', PAL.brow),
      skin: makeMat(tex, 'face', PAL.skinShadow),
      mouth: new THREE.MeshBasicMaterial({ color: PAL.mouth }),
      eyeWhite: new THREE.MeshBasicMaterial({ color: PAL.eyeWhite }),
      iris: new THREE.MeshBasicMaterial({ color: PAL.iris }),
      pupil: new THREE.MeshBasicMaterial({ color: PAL.pupil }),
      hl: new THREE.MeshBasicMaterial({ color: PAL.hl })
    };

    const R = { x: 0.60, y: 0.58, z: 0.55 };
    const CY = 0.46;

    /* ---- 头壳（圆润蛋形椭球） ---- */
    const head = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 28), mats.face);
    head.scale.set(R.x, R.y, R.z);
    head.position.set(0, CY, 0);
    group.add(head);
    outlineShell(head, 1.015, PAL.ink);
    nodes.head = head;

    /* ---- 五官投影到椭球：返回法向（沿法线下沉，避免侧看浮在表面） ---- */
    function ellipNormal(x, y, z) {
      const nx = x / (R.x * R.x), ny = (y - CY) / (R.y * R.y), nz = z / (R.z * R.z);
      const l = Math.hypot(nx, ny, nz);
      return V3(nx / l, ny / l, nz / l);
    }

    /* ---- 眼睛：眼球 + 虹膜 + 瞳孔 + 高光 + 眼皮壳 ---- */
    const eyeSides = [
      { s: -1, eye: 'eyeL', pupil: 'pupilL', lid: 'lidL', brow: 'browL' },
      { s: 1,  eye: 'eyeR', pupil: 'pupilR', lid: 'lidR', brow: 'browR' }
    ];
    eyeSides.forEach((cfg) => {
      const ex = 0.22 * cfg.s, ey = 0.44, ez = 0.48;
      const eyeGroup = new THREE.Group();
      eyeGroup.position.set(ex, ey, ez);
      group.add(eyeGroup);

      // 眼球
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.125, 24, 16), mats.eyeWhite);
      eyeGroup.add(eye);
      nodes[cfg.eye] = eye;

      // 虹膜 / 瞳孔 / 高光：沿眼球 +z 面贴附，略下沉
      const iris = new THREE.Mesh(new THREE.CircleGeometry(0.082, 20), mats.iris);
      iris.position.z = 0.118;
      const pupil = new THREE.Mesh(new THREE.CircleGeometry(0.042, 16), mats.pupil);
      pupil.position.z = 0.121;
      const hl = new THREE.Mesh(new THREE.CircleGeometry(0.018, 10), mats.hl);
      hl.position.set(0.03, 0.038, 0.124);
      eyeGroup.add(iris, pupil, hl);
      nodes[cfg.pupil] = pupil;

      // 眼皮：半球壳（半圈方位），绕眼球中心 X 轴旋转闭合；
      // 0..1 → rotation.x 0..1.9 rad；壳半径略大于眼球，闭合不穿模、不露黑边。
      const lidGroup = new THREE.Group();
      lidGroup.position.set(0, 0, 0);
      eyeGroup.add(lidGroup);
      const lid = new THREE.Mesh(
        new THREE.SphereGeometry(0.130, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2),
        mats.skin
      );
      lidGroup.add(lid);
      nodes[cfg.lid] = lidGroup;

      // 眉毛：二次贝塞尔细弯管，白色偏灰
      const browCurve = new THREE.QuadraticBezierCurve3(
        V3(-0.11, 0.02, 0.05),
        V3(0, 0.085, 0.085),
        V3(0.11, 0.02, 0.05)
      );
      const brow = new THREE.Mesh(new THREE.TubeGeometry(browCurve, 10, 0.024, 6, false), mats.brow);
      brow.position.set(ex, ey + 0.105, ez);
      group.add(brow);
      nodes[cfg.brow] = brow;
    });

    /* ---- 鼻：小椭球，沿法线下沉 ---- */
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), mats.face);
    nose.scale.set(0.85, 1, 0.8);
    nose.position.set(0, 0.30, 0.495);
    group.add(nose);

    /* ---- 下巴 + 嘴（挂在 jaw 组下，供说话动画小幅转动） ---- */
    const jaw = new THREE.Group();
    jaw.position.set(0, 0.18, 0);
    group.add(jaw);
    nodes.jaw = jaw;

    const chin = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 14), mats.face);
    chin.scale.set(0.85, 0.7, 0.7);
    chin.position.set(0, -0.02, 0.34);
    jaw.add(chin);

    const mouthCurve = new THREE.QuadraticBezierCurve3(
      V3(-0.05, 0.02, 0.43), V3(0, -0.005, 0.455), V3(0.05, 0.02, 0.43)
    );
    const mouth = new THREE.Mesh(new THREE.TubeGeometry(mouthCurve, 8, 0.008, 5, false), mats.mouth);
    jaw.add(mouth);

    /* ---- 胡须：8 根管束从下巴散开、末端收细，整体挂 beard 组 ---- */
    const beard = new THREE.Group();
    beard.position.set(0, 0.16, 0.40);
    group.add(beard);
    nodes.beard = beard;

    const BN = 12;
    for (let i = 0; i < BN; i++) {
      const t = i / (BN - 1) - 0.5;
      const root = V3(t * 0.05, 0, 0);
      const mid = V3(t * 0.13, -0.26, 0.10);
      const end = V3(t * 0.34, -0.62, 0.05 + 0.06 * Math.sin(i * 1.7));
      const curve = new THREE.QuadraticBezierCurve3(root, mid, end);
      const strand = new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.024, 5, false), mats.beard);
      const taper = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.10, 6), mats.beard);
      const td = end.clone().sub(mid).normalize();
      taper.quaternion.setFromUnitVectors(V3(0, 1, 0), td);
      taper.position.copy(end.clone().sub(td.clone().multiplyScalar(0.05)));
      beard.add(strand, taper);
    }

    // 两撇短须（人中），并入 beard 组
    [-1, 1].forEach((s) => {
      const mCurve = new THREE.QuadraticBezierCurve3(
        V3(0.02 * s, 0.02, 0.44), V3(0.07 * s, 0.0, 0.43), V3(0.11 * s, 0.03, 0.40)
      );
      const m = new THREE.Mesh(new THREE.TubeGeometry(mCurve, 8, 0.011, 5, false), mats.beard);
      m.position.set(0, 0.02, 0);
      beard.add(m);
    });

    /* ---- 头发：后脑球冠 + 垂落长条 + 两侧鬓发 ---- */
    const hairBack = new THREE.Group();
    group.add(hairBack);
    nodes.hairBack = hairBack;

    // 后脑球冠（后半球，略大于头壳盖住发缝）
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.53, 32, 18, Math.PI / 2, Math.PI, 0, Math.PI * 0.86),
      mats.hair
    );
    cap.position.set(0, CY, 0);
    cap.scale.set(R.x / 0.53, R.y / 0.53, R.z / 0.53);
    hairBack.add(cap);

    // 垂落长条：4 根扁管自后 scalp 垂到局部 y=-0.35
    for (let i = 0; i < 4; i++) {
      const t = i / 3 - 0.5;
      const pts = [
        V3(t * 0.30, CY + 0.10, -0.34),
        V3(t * 0.34, 0.10, -0.36),
        V3(t * 0.30, -0.35, -0.26)
      ];
      const curve = new THREE.CatmullRomCurve3(pts);
      const strip = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.085, 6, false), mats.hair);
      strip.scale.z = 0.55; // 压扁成片
      hairBack.add(strip);
    }

    // 两侧鬓发
    [-1, 1].forEach((s) => {
      const pts = [
        V3(s * 0.46, CY + 0.05, -0.05),
        V3(s * 0.48, 0.20, -0.02),
        V3(s * 0.44, -0.05, 0.02)
      ];
      const curve = new THREE.CatmullRomCurve3(pts);
      const side = new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.06, 6, false), mats.hair);
      hairBack.add(side);
    });

    /* ---- 头节点指标 ---- */
    const metrics = {
      headR: 0.58,
      eyeR: 0.125,
      eyeY: 0.44,
      mouthY: 0.22,
      headCenterY: CY
    };

    return { group, nodes, metrics };
  }

  /* ------------------------------------------------------------------ *
   * 整身装配
   * ------------------------------------------------------------------ */
  function build(THREE, tex) {
    const group = new THREE.Group();
    group.name = 'daoshiModel';

    const mats = {
      robe: makeMat(tex, 'robe', PAL.robe),
      robeShadow: new THREE.MeshBasicMaterial({ color: PAL.robeShadow }),
      skin: makeMat(tex, 'face', PAL.face),
      book: makeMat(tex, 'book', PAL.book),
      paper: makeMat(tex, 'paper', PAL.paper),
      mat: makeMat(tex, 'mat', PAL.mat),
      whisk: makeMat(tex, 'whisk', PAL.beard),
      wood: new THREE.MeshBasicMaterial({ color: PAL.wood }),
      sash: new THREE.MeshBasicMaterial({ color: PAL.sash }),
      collar: new THREE.MeshBasicMaterial({ color: PAL.collar }),
      mouth: new THREE.MeshBasicMaterial({ color: PAL.mouth })
    };

    /* ---- 关节（空 Object3D，position 即关节坐标） ---- */
    const joints = {
      neck: jointAt(0, 1.72, 0.05),
      shoulderL: jointAt(-0.62, 1.52, 0.15),
      shoulderR: jointAt(0.62, 1.52, 0.15),
      elbowL: jointAt(-0.55, 1.15, 0.45),
      elbowR: jointAt(0.55, 1.15, 0.45),
      wristL: jointAt(-0.42, 0.72, 0.72),
      wristR: jointAt(0.42, 0.72, 0.72)
    };
    Object.values(joints).forEach((j) => group.add(j));

    /* ---- 蒲团：旋转体，圆角扁鼓 ---- */
    const cushionProfile = [
      [0.00, 0.215], [0.45, 0.215], [0.72, 0.185],
      [0.85, 0.120], [0.86, 0.060], [0.80, 0.015], [0.00, 0.015]
    ].map((p) => new THREE.Vector2(p[0], p[1]));
    const cushion = new THREE.Mesh(new THREE.LatheGeometry(cushionProfile, 48), mats.mat);
    cushion.name = 'cushion';
    group.add(cushion);
    outlineShell(cushion, 1.012, PAL.ink);

    /* ---- 盘腿支撑：袍内两个压扁球，撑起盘坐轮廓、不塌不露腿 ---- */
    [-1, 1].forEach((s) => {
      const leg = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), mats.robeShadow);
      leg.scale.set(0.52, 0.20, 0.46);
      leg.position.set(s * 0.42, 0.20, 0.12);
      group.add(leg);
    });

    /* ---- 道袍：Lathe 基础形 + 逐顶点位移（椭圆截面 / 衣褶 / 下摆起伏） ---- */
    const profile = [
      [1.22, 0.02], [1.19, 0.16], [1.10, 0.38], [0.96, 0.64],
      [0.83, 0.90], [0.74, 1.12], [0.73, 1.25], [0.78, 1.42],
      [0.79, 1.55], [0.66, 1.66], [0.44, 1.73], [0.34, 1.75]
    ].map((p) => new THREE.Vector2(p[0], p[1]));
    const robeGeo = new THREE.LatheGeometry(profile, 64);
    {
      const pos = robeGeo.attributes.position;
      const ZR = 0.78; // 前后压扁：前襟 z≈0.95，两侧 x≈±1.22
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        const ang = Math.atan2(z, x);
        const r = Math.hypot(x, z);
        const foldK = 1 - smooth(0.6, 1.55, y); // 下摆褶幅大，上身收
        const fold = 0.040 * Math.sin(ang * 6 + y * 2.1) + 0.020 * Math.sin(ang * 11 - y * 3.0);
        const nr = Math.max(0.05, r + fold * foldK);
        let ny = y;
        if (y < 0.14) ny += 0.05 * Math.sin(ang * 5 + 0.6) + 0.028 * Math.sin(ang * 9 - 0.4);
        pos.setXYZ(i, Math.cos(ang) * nr, ny, Math.sin(ang) * nr * ZR);
      }
      robeGeo.computeVertexNormals();
    }
    const torso = new THREE.Mesh(robeGeo, mats.robe);
    torso.name = 'torso';
    group.add(torso);
    outlineShell(torso, OUTLINE.scale, OUTLINE.color);

    /* ---- 袍摆边（robeHem 节点：下摆贴边窄环，供摆动动画挂接） ---- */
    const robeHem = new THREE.Group();
    robeHem.name = 'robeHem';
    const hemGeo = new THREE.CylinderGeometry(1.16, 1.20, 0.10, 48, 1, true);
    const hem = new THREE.Mesh(hemGeo, mats.robeShadow);
    hem.scale.z = 0.78;
    hem.position.y = 0.08;
    robeHem.add(hem);
    group.add(robeHem);

    /* ---- 腰带：青灰环 + 前结 ---- */
    const beltMat = mats.sash.clone();
    beltMat.side = THREE.DoubleSide;
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.74, 0.74, 0.10, 48, 1, true), beltMat);
    belt.scale.z = 0.78;
    belt.position.y = 1.15;
    group.add(belt);
    const knot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.08), mats.sash);
    knot.position.set(0, 1.15, 0.60);
    group.add(knot);

    /* ---- 交领：两条交叉窄条压在胸口 ---- */
    const collarL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.70, 0.06), mats.collar);
    collarL.position.set(-0.14, 1.40, 0.55);
    collarL.rotation.z = -0.55;
    const collarR = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.70, 0.06), mats.collar);
    collarR.position.set(0.14, 1.40, 0.55);
    collarR.rotation.z = 0.55;
    group.add(collarL, collarR);

    /* ---- 袖口 / 手掌（袖管不归本模块，由 PET_LIMB 扫掠） ---- */
    const sleeveL = buildCuff(-1, joints.elbowL.position, joints.wristL.position, mats);
    const sleeveR = buildCuff(1, joints.elbowR.position, joints.wristR.position, mats);
    group.add(sleeveL, sleeveR);

    const handL = buildHand(-1, mats);
    handL.position.copy(joints.wristL.position);
    const handR = buildHand(1, mats);
    handR.position.copy(joints.wristR.position);
    group.add(handL, handR);

    /* ---- 书（抱在画面右侧胸前，独立根节点可跟随摆动） ---- */
    const book = buildBook(mats);
    book.position.set(0.45, 1.05, 0.55);
    group.add(book);

    /* ---- 拂尘（搭在左臂，独立根节点可跟随摆动） ---- */
    const whisk = buildWhisk(mats);
    whisk.position.set(-0.5, 1.0, 0.45);
    group.add(whisk);

    /* ---- 头：挂在 neck 关节下 ---- */
    const headOut = buildHead(THREE, tex);
    joints.neck.add(headOut.group);

    /* ---- 汇总所有可见 mesh（供命中区 hitRegions） ---- */
    const meshes = [];
    group.traverse((o) => { if (o.isMesh) meshes.push(o); });

    const nodes = {
      torso, robeHem, cushion, book, whisk,
      sleeveL, sleeveR, handL, handR,
      headGroup: headOut.group
    };

    const metrics = {
      seatY: 0.35,
      shoulder: { x: 0.62, y: 1.52, z: 0.15 },
      upperLen: 0.9,
      foreLen: 0.9,
      handR: 0.13,
      bodyTopY: 1.75,
      headR: 0.58,
      eyeR: 0.125,
      eyeY: 0.44,
      mouthY: 0.22
    };

    return { group, nodes, head: headOut.nodes, joints, meshes, metrics };
  }

  MODEL.build = build;
  MODEL.buildHead = buildHead;

})(window.DAOSHI_MODEL);
