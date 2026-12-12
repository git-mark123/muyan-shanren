import "./style.css";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { DaoistPet } from "./pet/daoistPet.ts";
import { ReminderController } from "./reminder.ts";
import { defaultSettings } from "./defaults";
import { CAPTURE_BACKGROUNDS } from "./captureBackgrounds";
import { applyStaticI18n, resolveLanguage, setLanguage } from "./i18n";
import type { AppSettings, PetInput } from "./types";

const isTauri = "__TAURI_INTERNALS__" in window || "__TAURI__" in window;

const stage = document.getElementById("stage") as HTMLDivElement;
const permNotice = document.getElementById("permNotice") as HTMLDivElement;

let settings: AppSettings = { ...defaultSettings };
let pet: DaoistPet;
let win7Mode = false;
const reminder = new ReminderController((text) => {
  if (isTauri && settings.reminderTextEnabled) {
    void invoke("show_reminder_bubble", { text }).catch(() => undefined);
  }
});
let lastReminderKey = "";

function syncReminder() {
  const key = `${settings.reminderEnabled}|${settings.reminderText}|${settings.reminderIntervalMinutes}`;
  if (key === lastReminderKey) return;
  lastReminderKey = key;
  reminder.configure(settings.reminderEnabled, settings.reminderText, settings.reminderIntervalMinutes);
}

function applyLanguageSetting(setting: string) {
  setLanguage(resolveLanguage(setting));
  applyStaticI18n();
}

function sceneSettings(): AppSettings {
  // 绿幕需要不透明的画面；用户设的透明度只在普通桌面模式下生效。
  return settings.streamGreenScreen ? { ...settings, opacity: 1 } : settings;
}

function applyStreamBackdrop() {
  const background = CAPTURE_BACKGROUNDS.find((c) => c.value === settings.captureBackground)
    ?? CAPTURE_BACKGROUNDS[0];
  document.documentElement.style.setProperty("--capture-background", background.color);
  document.body.classList.toggle("stream-green-screen", settings.streamGreenScreen);
}

function bindPointer() {
  const canvas = stage.querySelector("canvas");
  if (!canvas) return;
  let lastOverHead: boolean | null = null;

  canvas.addEventListener("pointerdown", async (e) => {
    if (e.button !== 0) return;
    // 按住头是摸头；按住身体才拖动窗口。
    if (pet.pickHead(e.clientX, e.clientY)) return;

    if (!isTauri) return;
    if (win7Mode) {
      await invoke("win7_begin_drag").catch(() => undefined);
      return;
    }
    try {
      await invoke("set_dragging", { dragging: true });
      await getCurrentWindow().startDragging();
    } catch {
      // 窗口位置监听器会记住最终位置。
    } finally {
      await invoke("set_dragging", { dragging: false });
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    const overHead = !!pet.pickHead(e.clientX, e.clientY);
    canvas.style.cursor = overHead ? "pointer" : "default";
    if (win7Mode && overHead !== lastOverHead) {
      lastOverHead = overHead;
      void invoke("win7_set_over_head", { over: overHead });
    }
  });
}

function listenGlobalKeysForDev() {
  if (!new URLSearchParams(location.search).has("localinput")) return;
  window.addEventListener("keydown", (e) => {
    if (e.repeat) return;
    pet.handleInput({ kind: "keyDown", code: e.code, repeat: false });
  });
  window.addEventListener("keyup", (e) => {
    pet.handleInput({ kind: "keyUp", code: e.code });
  });
  window.addEventListener("wheel", (e) => {
    if (!e.deltaY) return;
    pet.handleInput({ kind: "mouseWheel", delta: e.deltaY < 0 ? 1 : -1 });
  }, { passive: true });
}

function runDemo() {
  const script = ["KeyH", "KeyE", "KeyL", "KeyL", "KeyO", "Space", "KeyC", "KeyA", "KeyT"];
  let step = 0;
  const type = () => {
    const code = script[step++ % script.length];
    pet.handleInput({ kind: "keyDown", code, repeat: false });
    window.setTimeout(() => pet.handleInput({ kind: "keyUp", code }), 100);
    window.setTimeout(type, step % script.length === 0 ? 1800 : 240);
  };
  window.setTimeout(type, 500);
}

function runMouseDemo() {
  let step = 0;
  const tick = () => {
    step++;
    const nx = 0.56 + 0.24 * Math.sin(step * 0.35);
    const ny = 0.42 + 0.16 * Math.cos(step * 0.27);
    pet.handleInput({ kind: "mouseMoved", nx, ny });
    if (step % 9 === 0) {
      pet.handleInput({ kind: "mouseDown", button: "Left" });
      window.setTimeout(() => pet.handleInput({ kind: "mouseUp", button: "Left" }), 140);
    }
    if (step % 13 === 0) {
      pet.handleInput({ kind: "mouseWheel", delta: step % 26 === 0 ? 1 : -1 });
    }
    window.setTimeout(tick, 220);
  };
  window.setTimeout(tick, 600);
}


async function boot() {
  // 舞台尺寸交给 CSS 的 100vw/100vh，跟随真实视口；
  // 不能再硬编码 660x480，否则 Tauri 缩放后的窗口会把画布裁掉。
  document.body.style.margin = "0";
  if (!isTauri) {
    document.documentElement.style.background = "#f4e6c8";
    document.body.style.position = "relative";
    document.body.style.boxShadow = "inset 0 0 0 1px rgba(0,0,0,0.35)";
  }

  if (isTauri) {
    try {
      settings = await invoke<AppSettings>("get_settings");
    } catch {
      settings = { ...defaultSettings };
    }
  }
  applyLanguageSetting(settings.language);

  if (isTauri) {
    win7Mode = await invoke<boolean>("is_win7_mode").catch(() => false);
    if (win7Mode) {
      void invoke("win7_debug_log", { message: "frontend:win7_mode" }).catch(() => undefined);
    }
  }

  const params = new URLSearchParams(location.search);
  applyStreamBackdrop();

  try {
    pet = new DaoistPet(stage, sceneSettings(), (regions) => {
      if (isTauri) void invoke("set_hit_regions", { regions });
    }, win7Mode, true);
  } catch (error) {
    if (isTauri) {
      void invoke("win7_debug_log", { message: `scene:init ${String(error)}` }).catch(() => undefined);
    }
    throw error;
  }
  if (win7Mode) {
    void invoke("win7_debug_log", { message: "frontend:scene_created" }).catch(() => undefined);
  }

  bindPointer();
  listenGlobalKeysForDev();
  syncReminder();

  document.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    if (isTauri) {
      void invoke("open_settings");
    } else {
      window.open("settings.html", "_blank", "width=268,height=540");
    }
  });

  if (isTauri) {
    await listen<PetInput>("cat-input", (ev) => pet.handleInput(ev.payload));
    if (win7Mode) {
      await listen<{ kind: "move" | "down" | "up"; x: number; y: number; button: number }>("win7-pointer", (ev) => {
        const canvas = stage.querySelector("canvas");
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const type = ev.payload.kind === "move" ? "pointermove" : ev.payload.kind === "down" ? "pointerdown" : "pointerup";
        canvas.dispatchEvent(new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          pointerType: "mouse",
          button: ev.payload.button,
          buttons: ev.payload.kind === "down" ? 1 : 0,
          clientX: rect.left + ev.payload.x * rect.width,
          clientY: rect.top + ev.payload.y * rect.height,
        }));
      });
    }
    await listen<AppSettings>("cat-settings", (ev) => {
      settings = ev.payload;
      applyLanguageSetting(settings.language);
      applyStreamBackdrop();
      pet.applySettings(sceneSettings());
      syncReminder();
    });
    await listen<{ trusted: boolean }>("cat-input-status", (ev) => {
      permNotice.classList.toggle("hidden", ev.payload.trusted);
    });
  }

  window.addEventListener("resize", () => {
    pet.refreshHitRegions();
  });
  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) pet.destroy();
  });

  if (params.get("demo") === "1") runDemo();
  if (params.get("mouse") === "1") runMouseDemo();
  // 调试参数：?act=divine 立刻做某个闲置动作，?sleep=1 立刻入定。
  if (params.get("act")) window.setTimeout(() => pet.forceAct(params.get("act") as string), 700);
  if (params.get("sleep") === "1") pet.sleepNow();
  // 调试句柄：浏览器预览里可以在控制台用 __pet.api.debug 触发各种状态。
  (window as unknown as { __pet: DaoistPet }).__pet = pet;
  pet.refreshHitRegions();
}

void boot();
