import { invoke } from "@tauri-apps/api/core";
import type { AppSettings, HandSide, PetInput } from "../types";
import { petAudio } from "../audio";

type Region = [number, number, number, number];

interface DaoistApi {
  setInput(keys: Set<string>, buttons: Set<string>): void;
  tap(side: "Left" | "Right"): void;
  setOptions(options: Record<string, unknown>): void;
  mouseMoved(): void;
  mouseWheel(delta: number): void;
  clear(): void;
  state(): string;
  idleAction(): string;
  headSideAt(clientX: number, clientY: number): number;
  hitRegions(): Region[];
  setPointerNdc(x: number, y: number): void;
  setMouseActive(): void;
  nudgeMouse(dx: number, dy: number): void;
  setLayout(layout: string): void;
  setAfterRender(callback: (() => void) | null): void;
  captureFrame(opacity: number): ImageData | null;
  debug: {
    forceAct(name: string): void;
    sleep(): void;
    wake(): void;
  };
  destroy(): void;
}

declare global {
  interface Window {
    createDaoist?: (
      host: HTMLElement,
      options?: {
        sleepMinutes?: number;
        idleActions?: boolean;
        pixelRatio?: number;
        win7Capture?: boolean;
        manualRender?: boolean;
        onError?: (message: string) => void;
        onDebug?: (message: string) => void;
      },
    ) => DaoistApi | null;
  }
}

/** 把外壳的键鼠事件翻译成渲染器的动作，并负责命中区域与声音。 */
export class DaoistPet {
  private readonly api: DaoistApi;
  private readonly host: HTMLElement;
  private readonly onRegions: ((regions: Region[]) => void) | undefined;
  private settings: AppSettings;
  private layout: "65" | "104" | "98";
  private keys = new Set<string>();
  private buttons = new Set<string>();
  private tickTimer = 0;
  private smoothX = 0.5;
  private smoothY = 0.5;
  private lastCursorAt = 0;
  private rawX = 0.5;
  private rawY = 0.5;
  private hasRaw = false;
  private regionsKey = "";
  private readonly win7Mode: boolean;
  private readonly audioEnabled: boolean;
  private frameBusy = false;
  private lastFrameAt = 0;
  private debugCaptureLogged = false;
  private debugErrorLogged = false;

  constructor(
    host: HTMLElement,
    settings: AppSettings,
    onRegions?: (regions: Region[]) => void,
    win7Mode = false,
    audioEnabled = true,
  ) {
    this.win7Mode = win7Mode;
    this.audioEnabled = audioEnabled;
    if (!window.createDaoist) throw new Error("仙人渲染器没有加载");
    const api = window.createDaoist(host, {
      sleepMinutes: settings.sleepMinutes,
      idleActions: settings.idleActions,
      pixelRatio: win7Mode ? Math.max(1, window.devicePixelRatio || 1) : undefined,
      win7Capture: win7Mode,
      manualRender: win7Mode,
      onError: (message) => {
        (window as unknown as { __petRenderError?: string }).__petRenderError = message;
        if (win7Mode) this.logDebug(`canvas:${message}`);
      },
      onDebug: win7Mode ? (message) => this.logDebug(message) : undefined,
    });
    if (!api) throw new Error("仙人渲染器启动失败");
    this.api = api;
    this.host = host;
    this.settings = settings;
    this.layout = settings.keyboardLayout;
    this.onRegions = onRegions;

    petAudio.setEnabled(audioEnabled && (settings.purrPet || settings.purrSleep));
    this.applyOptions(settings);
    this.api.setLayout(this.layout);
    this.clearInput();
    if (this.win7Mode) this.api.setAfterRender(() => this.presentFrame());

    if (audioEnabled || onRegions) {
      this.tickTimer = window.setInterval(() => {
        if (this.audioEnabled) {
          const state = this.api.state();
          petAudio.setMode(
            state === "petting" && this.settings.purrPet
              ? "pet"
              : state === "sleeping" && this.settings.purrSleep
                ? "sleep"
                : "off",
          );
        }
        this.syncRegions();
      }, 180);
    }

    this.refreshHitRegions();
  }

  handleInput(ev: PetInput) {
    switch (ev.kind) {
      case "keyDown":
        if (ev.repeat) return;
        this.keys.add(ev.code);
        this.api.setInput(this.keys, this.buttons);
        break;
      case "keyUp":
        this.keys.delete(ev.code);
        this.api.setInput(this.keys, this.buttons);
        break;
      case "mouseDown":
        this.buttons.add(ev.button);
        this.api.setInput(this.keys, this.buttons);
        this.api.setMouseActive();
        break;
      case "mouseUp":
        this.buttons.delete(ev.button);
        this.api.setInput(this.keys, this.buttons);
        break;
      case "mouseWheel":
        if (ev.delta) this.api.mouseWheel(ev.delta);
        break;
      case "mouseMoved": {
        const now = performance.now();
        const dt = this.lastCursorAt ? Math.min(0.1, (now - this.lastCursorAt) / 1000) : 0.016;
        this.lastCursorAt = now;
        const k = 1 - Math.exp(-dt * 14);
        this.smoothX += (ev.nx - this.smoothX) * k;
        this.smoothY += (ev.ny - this.smoothY) * k;

        const dx = this.smoothX - (this.layout === "104" ? 0.49 : 0.47);
        const dy = this.smoothY - 0.33;
        this.api.setPointerNdc(Math.tanh(dx * 1.1), Math.tanh(dy * 1.1));

        if (this.hasRaw) {
          const rawDx = (ev.nx - this.rawX) * this.host.clientWidth;
          const rawDy = (ev.ny - this.rawY) * this.host.clientHeight;
          this.api.nudgeMouse(
            Math.max(-0.16, Math.min(0.16, rawDx * 0.004)),
            Math.max(-0.12, Math.min(0.12, rawDy * 0.004)),
          );
        }
        this.hasRaw = true;
        this.rawX = ev.nx;
        this.rawY = ev.ny;
        this.api.setMouseActive();
        break;
      }
      case "privacyTap":
        this.api.tap(ev.side);
        break;
    }
  }

  pickHead(clientX: number, clientY: number): HandSide | null {
    const side = this.api.headSideAt(clientX, clientY);
    if (!side) return null;
    return side > 0 ? "R" : "L";
  }

  applySettings(next: AppSettings) {
    const prev = this.settings;
    this.settings = next;
    this.applyOptions(next);

    if (next.keyboardLayout !== prev.keyboardLayout) {
      this.layout = next.keyboardLayout;
      this.api.setLayout(next.keyboardLayout);
      this.clearInput();
      this.refreshHitRegions();
    }
    if (next.leftMouse !== prev.leftMouse) {
      this.refreshHitRegions();
    }
    if (next.leftMouse !== prev.leftMouse || next.privacyMode !== prev.privacyMode) {
      this.clearInput();
    }
    if (this.audioEnabled && (next.purrPet !== prev.purrPet || next.purrSleep !== prev.purrSleep)) {
      petAudio.setEnabled(next.purrPet || next.purrSleep);
    }
  }

  clearInput() {
    this.keys.clear();
    this.buttons.clear();
    this.api.clear();
  }

  hitRegions(): Region[] {
    return this.api.hitRegions();
  }

  /** 当前渲染状态，供诊断与自动化测试读取。 */
  state(): string {
    return this.api.state();
  }

  /** 当前闲置动作名，供诊断与自动化测试读取。 */
  idleAction(): string {
    return this.api.idleAction();
  }

  refreshHitRegions() {
    requestAnimationFrame(() => this.syncRegions(true));
  }

  press(code: string) {
    this.handleInput({ kind: "keyDown", code, repeat: false });
  }

  release(code: string) {
    this.handleInput({ kind: "keyUp", code });
  }

  /** 开发调试用：立刻触发某个闲置动作。 */
  forceAct(name: string) {
    this.api.debug.forceAct(name);
  }

  /** 开发调试用：立刻入定。 */
  sleepNow() {
    this.api.debug.sleep();
  }

  destroy() {
    this.api.setAfterRender(null);
    window.clearInterval(this.tickTimer);
    this.api.destroy();
    petAudio.destroy();
  }

  private applyOptions(settings: AppSettings) {
    this.host.style.opacity = String(settings.opacity);
    this.api.setOptions({
      showKeyboard: true,
      showMouse: true,
      followKeys: true,
      leftMouse: settings.leftMouse,
      sleepMinutes: settings.sleepMinutes,
      idleActions: settings.idleActions,
      showKeyLabels: settings.showKeyLabels,
    });
  }

  private syncRegions(force = false) {
    if (!this.onRegions) return;
    const regions = this.api.hitRegions();
    if (!regions.length) return;
    const key = regions.map((r) => r.map((v) => Math.round(v * 200)).join(",")).join("|");
    if (!force && key === this.regionsKey) return;
    this.regionsKey = key;
    this.onRegions(regions);
  }

  private presentFrame() {
    if (!this.win7Mode || this.frameBusy) return;
    const now = performance.now();
    if (now - this.lastFrameAt < 33) return;
    try {
      const frame = this.api.captureFrame(this.settings.opacity);
      if (!frame) return;
      if (!this.debugCaptureLogged) {
        this.debugCaptureLogged = true;
        this.logDebug(`capture:first size=${frame.width}x${frame.height}`);
      }
      const payload = new Uint8Array(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength);
      this.lastFrameAt = now;
      this.frameBusy = true;
      void invoke("win7_present_frame", payload, {
        headers: { "x-w": String(frame.width), "x-h": String(frame.height) },
      }).catch(() => undefined).finally(() => {
        this.frameBusy = false;
      });
    } catch (error) {
      this.frameBusy = false;
      if (!this.debugErrorLogged) {
        this.debugErrorLogged = true;
        this.logDebug(`capture:error ${String(error)}`);
      }
    }
  }

  private logDebug(message: string) {
    if (!this.win7Mode) return;
    void invoke("win7_debug_log", { message }).catch(() => undefined);
  }
}
