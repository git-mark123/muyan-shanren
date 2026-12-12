/*!
 * 木雁山人 · 桌面仙人 —— 对外适配层（薄壳）
 *
 * window.createDaoshi(host, options) 是外壳唯一调用的入口。当前优先走新版
 * Canvas 渲染器（public/vendor/pet-anim.js，window.createPetAnim），即已验证
 * 的 Q 版立绘 + 平滑动画原型改造版，透明背景、事件驱动，替代原 2D 降级路径。
 *
 * 备选路径（见下方注释）：
 *   1. 原 3D 引擎 public/vendor/pet3d.js（window.PET3D.create，当前关闭）；
 *   2. 原 2D 降级 public/vendor/daoshi-2d.js（window.createDaoshi2D）。
 * 三条路径的对外方法语义保持一致；全部不可用时返回 null，由外壳报错。
 * 本文件不实现任何渲染逻辑，只负责选择与注入。
 */
(function (global) {
  "use strict";

  // 新版 Canvas 渲染器（public/vendor/pet-anim.js）由 index.html 直接加载，
  // 确保在 Tauri 自定义协议下也能稳定拿到 window.createPetAnim。
  function webglAvailable() {
    try {
      const c = document.createElement("canvas");
      return !!(c.getContext("webgl2") || c.getContext("webgl") || c.getContext("experimental-webgl"));
    } catch (e) {
      return false;
    }
  }

  function threeAvailable() {
    return typeof global.THREE !== "undefined" && global.THREE.WebGLRenderer;
  }

  global.createDaoshi = function (host, options) {
    options = options || {};

    // 首选：已验证的 Canvas 动画原型改造版（透明背景、事件驱动、完整桌宠 API）。
    if (typeof global.createPetAnim === "function") {
      try {
        const api = global.createPetAnim(host, options);
        if (api) return api;
        if (options.onError) options.onError("createDaoshi: pet-anim returned null");
      } catch (e) {
        if (options.onError) options.onError("createDaoshi: pet-anim " + String(e));
      }
    }

    // 备选 1（当前关闭）：原 3D 路径。如需恢复，取消注释下面的 use3d 判断：
    // const use3d = !options.legacy2d && threeAvailable() && webglAvailable()
    //   && global.PET3D && typeof global.PET3D.create === "function";
    // if (use3d) {
    //   try {
    //     const api = global.PET3D.create(host, options);
    //     if (api) return api;
    //     if (options.onError) options.onError("createDaoshi: 3D engine returned null");
    //   } catch (e) {
    //     if (options.onError) options.onError("createDaoshi: 3D engine " + String(e));
    //   }
    // }

    // 备选 2：原 2D 降级路径（分层骨骼 / sprite 实现）。
    if (typeof global.createDaoshi2D === "function") {
      try {
        return global.createDaoshi2D(host, options);
      } catch (e) {
        if (options.onError) options.onError("createDaoshi: 2D fallback " + String(e));
      }
    }
    return null;
  };
  global.createDaoist = global.createDaoshi;
})(window);
