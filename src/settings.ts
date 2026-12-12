import "./style.css";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { defaultSettings } from "./defaults";
import { CAPTURE_BACKGROUNDS } from "./captureBackgrounds";
import { applyStaticI18n, resolveLanguage, setLanguage, t } from "./i18n";
import type { MessageKey } from "./i18n";
import { PROJECT_URL, RELEASES_URL, REPO_NAME, REPO_OWNER } from "./repo";
import type { AppSettings } from "./types";

const isTauri = "__TAURI_INTERNALS__" in window || "__TAURI__" in window;
const isWindows = /Windows/i.test(navigator.userAgent);

const menuEl = document.getElementById("menu") as HTMLDivElement;
const scaleSlider = document.getElementById("scaleSlider") as HTMLInputElement;
const scaleValue = document.getElementById("scaleValue") as HTMLSpanElement;
const opacitySlider = document.getElementById("opacitySlider") as HTMLInputElement;
const opacityValue = document.getElementById("opacityValue") as HTMLSpanElement;
const sleepSelect = document.getElementById("sleepSelect") as HTMLButtonElement;
const layoutSelect = document.getElementById("layoutSelect") as HTMLButtonElement;
const languageSelect = document.getElementById("languageSelect") as HTMLButtonElement;
const sleepLabel = sleepSelect.querySelector(".dropdown-label") as HTMLSpanElement;
const layoutLabel = layoutSelect.querySelector(".dropdown-label") as HTMLSpanElement;
const languageLabel = languageSelect.querySelector(".dropdown-label") as HTMLSpanElement;
const captureBackgroundSelect = document.getElementById("captureBackgroundSelect") as HTMLButtonElement;
const captureBackgroundLabel = captureBackgroundSelect.querySelector(".dropdown-label") as HTMLSpanElement;
const captureBackgroundDot = document.getElementById("captureBackgroundDot") as HTMLSpanElement;
const streamGreenScreenInput = document.getElementById("streamGreenScreen") as HTMLInputElement;
const leftMouseInput = document.getElementById("leftMouse") as HTMLInputElement;
const alwaysOnTopInput = document.getElementById("alwaysOnTop") as HTMLInputElement;
const clickThroughLockedInput = document.getElementById("clickThroughLocked") as HTMLInputElement;
const showTrayIconInput = document.getElementById("showTrayIcon") as HTMLInputElement;
const autostartInput = document.getElementById("autostart") as HTMLInputElement;
const runAsAdminInput = document.getElementById("runAsAdmin") as HTMLInputElement;
const privacyInput = document.getElementById("privacyMode") as HTMLInputElement;
const purrPetInput = document.getElementById("purrPet") as HTMLInputElement;
const purrSleepInput = document.getElementById("purrSleep") as HTMLInputElement;
const idleActionsInput = document.getElementById("idleActions") as HTMLInputElement;
const labelsInput = document.getElementById("showKeyLabels") as HTMLInputElement;
const reminderEnabledInput = document.getElementById("reminderEnabled") as HTMLInputElement;
const reminderTextEnabledInput = document.getElementById("reminderTextEnabled") as HTMLInputElement;
const reminderTextInput = document.getElementById("reminderText") as HTMLInputElement;
const reminderIntervalInput = document.getElementById("reminderInterval") as HTMLInputElement;
const updateBtn = document.getElementById("updateBtn") as HTMLButtonElement;
const githubBtn = document.getElementById("githubBtn") as HTMLButtonElement;
const appVersionEl = document.getElementById("appVersion") as HTMLSpanElement;
const resetBtn = document.getElementById("resetPosBtn") as HTMLButtonElement;
const quitBtn = document.getElementById("quitBtn") as HTMLButtonElement;
const shortcutSection = document.getElementById("shortcutSection") as HTMLDivElement;
const createShortcutBtn = document.getElementById("createShortcutBtn") as HTMLButtonElement;
const shortcutHint = document.getElementById("shortcutHint") as HTMLDivElement;
const gameSection = document.getElementById("gameSection") as HTMLDivElement;
const restartAdminBtn = document.getElementById("restartAdminBtn") as HTMLButtonElement;
const gameHint = document.getElementById("gameHint") as HTMLDivElement;
const closeBtn = document.getElementById("closeBtn") as HTMLButtonElement;
const headEl = menuEl.querySelector<HTMLElement>(".menu-head");

let settings: AppSettings = { ...defaultSettings };
let appVersion = "dev";
let reminderTextTimer: number | null = null;
let reminderIntervalTimer: number | null = null;

interface Choice {
  value: string;
  label: string;
}

function layoutChoices(): Choice[] {
  return [
    { value: "65", label: t("layout.65") },
    { value: "98", label: t("layout.98") },
    { value: "104", label: t("layout.104") },
  ];
}
function sleepChoices(): Choice[] {
  return [
    { value: "1", label: t("sleep.minutes", { count: 1 }) },
    { value: "3", label: t("sleep.minutes", { count: 3 }) },
    { value: "5", label: t("sleep.minutes", { count: 5 }) },
    { value: "10", label: t("sleep.minutes", { count: 10 }) },
    { value: "30", label: t("sleep.minutes", { count: 30 }) },
    { value: "0", label: t("sleep.never") },
  ];
}
function languageChoices(): Choice[] {
  return [
    { value: "auto", label: t("language.auto") },
    { value: "en", label: "English" },
    { value: "zh-CN", label: "简体中文" },
    { value: "zh-TW", label: "繁體中文" },
  ];
}

function applyLanguageSetting(setting: string) {
  setLanguage(resolveLanguage(setting));
  applyStaticI18n();
  document.title = t("app.settingsTitle");
  shortcutHint.textContent = t("menu.shortcutHint");
  gameHint.textContent = t("menu.gameHint");
  closeUpdatePopup();
}

/* ---------- 检查更新 ---------- */
const updatePopup = document.createElement("div");
updatePopup.className = "update-popup hidden";
updatePopup.innerHTML = `<span class="update-text"></span><button class="btn ghost update-go" type="button" hidden>前往发布页</button>`;
document.body.appendChild(updatePopup);
const updateText = updatePopup.querySelector<HTMLSpanElement>(".update-text")!;
const updateGoBtn = updatePopup.querySelector<HTMLButtonElement>(".update-go")!;

let updateBusy = false;
let updateTimer = 0;

function closeUpdatePopup() {
  updatePopup.classList.add("hidden");
  window.clearTimeout(updateTimer);
}

function showUpdatePopup(message: string, hasUpdate: boolean) {
  closeUpdatePopup();
  updateText.textContent = message;
  updateGoBtn.textContent = t("update.goToRelease");
  updateGoBtn.hidden = !hasUpdate;
  const menuRect = menuEl.getBoundingClientRect();
  const margin = 8;
  updatePopup.style.width = `${Math.min(188, Math.max(140, menuRect.width - margin * 2))}px`;
  updatePopup.classList.remove("hidden");
  const width = updatePopup.offsetWidth;
  const left = Math.min(
    Math.max(menuRect.left + (menuRect.width - width) / 2, menuRect.left + margin),
    menuRect.right - width - margin,
  );
  updatePopup.style.left = `${Math.round(left)}px`;
  updatePopup.style.top = `${Math.round(updateBtn.getBoundingClientRect().bottom + 6)}px`;
  // 有新版本时提示一直留着；普通状态自己淡出。
  if (!hasUpdate) {
    updateTimer = window.setTimeout(closeUpdatePopup, 4000);
  }
}

function parseVersion(value: string): number[] {
  return value
    .replace(/^v/i, "")
    .split("-")[0]
    .split(".")
    .map((part) => parseInt(part, 10) || 0);
}

function isNewerVersion(remote: string, current: string): boolean {
  const a = parseVersion(remote);
  const b = parseVersion(current);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

// 只在用户点击时联网，不发送任何本地数据。jsDelivr 镜像仓库 tag 且不限流；GitHub API 作为兜底。
async function fetchLatestVersion(signal: AbortSignal): Promise<string | null> {
  try {
    const response = await fetch(`https://data.jsdelivr.com/v1/packages/gh/${REPO_OWNER}/${REPO_NAME}`, { signal });
    if (response.ok) {
      const data = (await response.json()) as { versions?: { version?: string }[] };
      let latest = "";
      for (const entry of data.versions ?? []) {
        const version = String(entry.version ?? "").trim();
        if (version && (!latest || isNewerVersion(version, latest))) latest = version;
      }
      if (latest) return latest.startsWith("v") ? latest : `v${latest}`;
    }
  } catch {
    // 落到 GitHub API。
  }
  const response = await fetch(`https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`, {
    signal,
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!response.ok) return null;
  const release = (await response.json()) as { tag_name?: string };
  const tag = String(release.tag_name ?? "").trim();
  return tag || null;
}

function updateErrorMessage(error: unknown): string {
  if (error instanceof DOMException && error.name === "AbortError") {
    return t("update.timeout");
  }
  if (error instanceof TypeError) {
    return t("update.network");
  }
  return t("update.failed");
}

async function checkForUpdates() {
  if (updateBusy) return;
  updateBusy = true;
  updateBtn.classList.add("spinning");
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);
  try {
    const latest = await fetchLatestVersion(controller.signal);
    if (!latest) {
      showUpdatePopup(t("update.serviceUnavailable"), false);
      return;
    }
    const current = appVersion === "dev" ? "0.0.0" : appVersion;
    const currentLabel = appVersion === "dev" ? t("update.devPreview") : `v${appVersion}`;
    if (isNewerVersion(latest, current)) {
      showUpdatePopup(t("update.newVersion", { latest, current: currentLabel }), true);
    } else {
      showUpdatePopup(t("update.upToDate", { current: currentLabel }), false);
    }
  } catch (error) {
    showUpdatePopup(updateErrorMessage(error), false);
  } finally {
    window.clearTimeout(timer);
    updateBtn.classList.remove("spinning");
    updateBusy = false;
  }
}

/* ---------- 下拉菜单 ---------- */
const dropdownPopup = document.createElement("div");
dropdownPopup.className = "dropdown-popup hidden";
dropdownPopup.setAttribute("role", "listbox");
document.body.appendChild(dropdownPopup);

let openSelect: HTMLButtonElement | null = null;

function closeDropdown() {
  if (!openSelect) return;
  openSelect.classList.remove("open");
  openSelect.setAttribute("aria-expanded", "false");
  openSelect = null;
  dropdownPopup.classList.add("hidden");
}

function positionPopup(button: HTMLButtonElement) {
  const rect = button.getBoundingClientRect();
  const width = Math.max(rect.width, 150);
  dropdownPopup.style.width = `${width}px`;
  let left = rect.left;
  if (left + width > window.innerWidth - 8) left = window.innerWidth - width - 8;
  let top = rect.bottom + 6;
  if (top + dropdownPopup.offsetHeight > window.innerHeight - 8) {
    top = rect.top - dropdownPopup.offsetHeight - 6;
  }
  dropdownPopup.style.left = `${Math.max(8, left)}px`;
  dropdownPopup.style.top = `${Math.max(8, top)}px`;
}

function openDropdown(
  button: HTMLButtonElement,
  choices: Choice[],
  current: () => string,
  pick: (value: string) => void,
) {
  if (openSelect === button) {
    closeDropdown();
    return;
  }
  closeDropdown();
  openSelect = button;
  button.classList.add("open");
  button.setAttribute("aria-expanded", "true");
  dropdownPopup.innerHTML = "";
  for (const choice of choices) {
    const option = document.createElement("button");
    option.type = "button";
    option.className = "dropdown-option";
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", String(choice.value === current()));
    const label = document.createElement("span");
    label.textContent = choice.label;
    option.appendChild(label);
    option.addEventListener("click", () => {
      pick(choice.value);
      closeDropdown();
    });
    dropdownPopup.appendChild(option);
  }
  dropdownPopup.classList.remove("hidden");
  positionPopup(button);
}

/* ---------- 提醒输入 ---------- */
function commitReminderText() {
  void saveSettings({ reminderText: reminderTextInput.value });
}

function commitReminderInterval() {
  const minutes = Math.floor(Number(reminderIntervalInput.value));
  void saveSettings({
    reminderIntervalMinutes: Number.isFinite(minutes) && minutes > 0 ? Math.min(minutes, 1440) : 1,
  });
}

function flushReminderInputs() {
  if (reminderTextTimer !== null) {
    window.clearTimeout(reminderTextTimer);
    reminderTextTimer = null;
    commitReminderText();
  }
  if (reminderIntervalTimer !== null) {
    window.clearTimeout(reminderIntervalTimer);
    reminderIntervalTimer = null;
    commitReminderInterval();
  }
}

function hide() {
  flushReminderInputs();
  closeDropdown();
  if (isTauri) {
    void invoke("close_settings");
  } else {
    window.close();
  }
}

/* ---------- 同步界面 ---------- */
function syncControls() {
  scaleSlider.value = String(Math.round(settings.scale * 100));
  scaleValue.textContent = `${Math.round(settings.scale * 100)}%`;
  opacitySlider.value = String(Math.round(settings.opacity * 100));
  opacityValue.textContent = `${Math.round(settings.opacity * 100)}%`;
  sleepLabel.textContent = sleepChoices().find((c) => c.value === String(settings.sleepMinutes))?.label
    ?? t("sleep.minutes", { count: settings.sleepMinutes });
  layoutLabel.textContent = layoutChoices().find((c) => c.value === settings.keyboardLayout)?.label
    ?? settings.keyboardLayout;
  languageLabel.textContent = languageChoices().find((c) => c.value === settings.language)?.label
    ?? t("language.auto");
  const background = CAPTURE_BACKGROUNDS.find((c) => c.value === settings.captureBackground)
    ?? CAPTURE_BACKGROUNDS[0];
  captureBackgroundLabel.textContent = t(`background.${background.value}` as MessageKey);
  captureBackgroundDot.style.background = background.color;
  streamGreenScreenInput.checked = settings.streamGreenScreen;
  leftMouseInput.checked = settings.leftMouse;
  alwaysOnTopInput.checked = settings.alwaysOnTop;
  clickThroughLockedInput.checked = settings.clickThroughLocked;
  showTrayIconInput.checked = settings.showTrayIcon;
  autostartInput.checked = settings.autostart;
  runAsAdminInput.checked = settings.runAsAdmin;
  privacyInput.checked = settings.privacyMode;
  purrPetInput.checked = settings.purrPet;
  purrSleepInput.checked = settings.purrSleep;
  idleActionsInput.checked = settings.idleActions;
  labelsInput.checked = settings.showKeyLabels;
  reminderEnabledInput.checked = settings.reminderEnabled;
  reminderTextEnabledInput.checked = settings.reminderTextEnabled;
  if (document.activeElement !== reminderTextInput) reminderTextInput.value = settings.reminderText;
  if (document.activeElement !== reminderIntervalInput) {
    reminderIntervalInput.value = String(settings.reminderIntervalMinutes);
  }
  appVersionEl.textContent = appVersion === "dev" ? t("update.devPreviewTitle") : `v${appVersion}`;
  requestAnimationFrame(updateMenuScroll);
}

function updateMenuScroll() {
  const scrollEl = menuEl.querySelector<HTMLElement>(".menu-scroll");
  if (!scrollEl) return;
  scrollEl.classList.toggle("has-scroll", scrollEl.scrollHeight > scrollEl.clientHeight + 1);
}

async function saveSettings(patch: Partial<AppSettings>) {
  const next = { ...settings, ...patch };
  const languageChanged = next.language !== settings.language;
  settings = next;
  if (languageChanged) applyLanguageSetting(settings.language);
  syncControls();
  if (!isTauri) return;
  try {
    const saved = await invoke<AppSettings>("update_settings", { patch: next });
    settings = saved;
    syncControls();
  } catch {
    // 保留本地状态，下次保存再试。
  }
}

async function refresh() {
  if (isTauri) {
    try {
      settings = await invoke<AppSettings>("get_settings");
    } catch {
      // 保留上次的状态。
    }
    try {
      appVersion = await invoke<string>("get_app_version");
    } catch {
      appVersion = "dev";
    }
  }
  applyLanguageSetting(settings.language);
  syncControls();
}

function bindControls() {
  scaleSlider.addEventListener("input", () => {
    const pct = Number(scaleSlider.value);
    scaleValue.textContent = `${pct}%`;
  });

  scaleSlider.addEventListener("change", () => {
    void saveSettings({ scale: Number(scaleSlider.value) / 100 });
  });

  opacitySlider.addEventListener("input", () => {
    const pct = Number(opacitySlider.value);
    opacityValue.textContent = `${pct}%`;
  });

  opacitySlider.addEventListener("change", () => {
    void saveSettings({ opacity: Number(opacitySlider.value) / 100 });
  });

  sleepSelect.addEventListener("click", () => {
    openDropdown(
      sleepSelect,
      sleepChoices(),
      () => String(settings.sleepMinutes),
      (value) => void saveSettings({ sleepMinutes: Number(value) }),
    );
  });

  languageSelect.addEventListener("click", () => {
    openDropdown(
      languageSelect,
      languageChoices(),
      () => settings.language,
      (value) => void saveSettings({ language: value as AppSettings["language"] }),
    );
  });

  layoutSelect.addEventListener("click", () => {
    openDropdown(
      layoutSelect,
      layoutChoices(),
      () => settings.keyboardLayout,
      (value) => void saveSettings({ keyboardLayout: value === "104" ? "104" : value === "98" ? "98" : "65" }),
    );
  });

  captureBackgroundSelect.addEventListener("click", () => {
    openDropdown(
      captureBackgroundSelect,
      CAPTURE_BACKGROUNDS.map((background) => ({
        value: background.value,
        label: t(`background.${background.value}` as MessageKey),
      })),
      () => settings.captureBackground,
      (value) => {
        const background = CAPTURE_BACKGROUNDS.find((c) => c.value === value);
        if (background) void saveSettings({ captureBackground: background.value });
      },
    );
  });

  streamGreenScreenInput.addEventListener("change", () => {
    void saveSettings({ streamGreenScreen: streamGreenScreenInput.checked });
  });

  leftMouseInput.addEventListener("change", () => {
    void saveSettings({ leftMouse: leftMouseInput.checked });
  });
  alwaysOnTopInput.addEventListener("change", () => {
    void saveSettings({ alwaysOnTop: alwaysOnTopInput.checked });
  });
  clickThroughLockedInput.addEventListener("change", () => {
    void saveSettings({ clickThroughLocked: clickThroughLockedInput.checked });
  });
  showTrayIconInput.addEventListener("change", () => {
    void saveSettings({ showTrayIcon: showTrayIconInput.checked });
  });
  autostartInput.addEventListener("change", () => {
    void saveSettings({ autostart: autostartInput.checked });
  });
  runAsAdminInput.addEventListener("change", () => {
    void saveSettings({ runAsAdmin: runAsAdminInput.checked });
  });
  privacyInput.addEventListener("change", () => {
    void saveSettings({ privacyMode: privacyInput.checked });
  });
  purrPetInput.addEventListener("change", () => {
    void saveSettings({ purrPet: purrPetInput.checked });
  });
  purrSleepInput.addEventListener("change", () => {
    void saveSettings({ purrSleep: purrSleepInput.checked });
  });
  idleActionsInput.addEventListener("change", () => {
    void saveSettings({ idleActions: idleActionsInput.checked });
  });
  labelsInput.addEventListener("change", () => {
    void saveSettings({ showKeyLabels: labelsInput.checked });
  });

  reminderEnabledInput.addEventListener("change", () => {
    void saveSettings({ reminderEnabled: reminderEnabledInput.checked });
  });
  reminderTextEnabledInput.addEventListener("change", () => {
    void saveSettings({ reminderTextEnabled: reminderTextEnabledInput.checked });
  });
  reminderTextInput.addEventListener("input", () => {
    if (reminderTextTimer !== null) window.clearTimeout(reminderTextTimer);
    reminderTextTimer = window.setTimeout(() => {
      reminderTextTimer = null;
      commitReminderText();
    }, 300);
  });
  reminderTextInput.addEventListener("change", () => {
    if (reminderTextTimer !== null) {
      window.clearTimeout(reminderTextTimer);
      reminderTextTimer = null;
    }
    commitReminderText();
  });
  reminderIntervalInput.addEventListener("input", () => {
    if (reminderIntervalTimer !== null) window.clearTimeout(reminderIntervalTimer);
    reminderIntervalTimer = null;
    if (!reminderIntervalInput.value.trim()) return;
    reminderIntervalTimer = window.setTimeout(() => {
      reminderIntervalTimer = null;
      commitReminderInterval();
    }, 300);
  });
  reminderIntervalInput.addEventListener("change", () => {
    if (reminderIntervalTimer !== null) {
      window.clearTimeout(reminderIntervalTimer);
      reminderIntervalTimer = null;
    }
    commitReminderInterval();
  });

  updateBtn.addEventListener("click", () => void checkForUpdates());

  createShortcutBtn.addEventListener("click", async () => {
    createShortcutBtn.disabled = true;
    shortcutHint.className = "menu-hint mcp-hint";
    shortcutHint.textContent = t("menu.creatingShortcut");
    try {
      await invoke<string>("create_desktop_shortcut");
      shortcutHint.className = "menu-hint mcp-hint success";
      shortcutHint.textContent = t("menu.shortcutCreated");
    } catch (error) {
      shortcutHint.className = "menu-hint mcp-hint error";
      shortcutHint.textContent = String(error);
    } finally {
      createShortcutBtn.disabled = false;
      updateMenuScroll();
    }
  });

  restartAdminBtn.addEventListener("click", async () => {
    restartAdminBtn.disabled = true;
    gameHint.className = "menu-hint mcp-hint";
    gameHint.textContent = t("menu.awaitingElevation");
    try {
      await invoke<string>("restart_as_admin");
      gameHint.className = "menu-hint mcp-hint success";
      gameHint.textContent = t("menu.elevationStarted");
    } catch (error) {
      gameHint.className = "menu-hint mcp-hint error";
      gameHint.textContent = String(error);
      restartAdminBtn.disabled = false;
    }
  });

  updateGoBtn.addEventListener("click", () => {
    closeUpdatePopup();
    if (isTauri) {
      void invoke("open_release_page");
    } else {
      window.open(RELEASES_URL, "_blank");
    }
  });

  githubBtn.addEventListener("click", () => {
    if (isTauri) {
      void invoke("open_project_page");
    } else {
      window.open(PROJECT_URL, "_blank");
    }
  });

  resetBtn.addEventListener("click", async () => {
    if (isTauri) {
      await invoke("reset_position");
    }
    hide();
  });

  quitBtn.addEventListener("click", async () => {
    if (!isTauri) return;
    await invoke("quit_app");
  });

  closeBtn.addEventListener("click", hide);

  headEl?.addEventListener("pointerdown", (e) => {
    if (!isTauri || e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    void getCurrentWindow().startDragging();
  });
}

async function boot() {
  applyLanguageSetting(settings.language);
  let portable = false;
  if (isTauri && isWindows) {
    portable = await invoke<boolean>("is_portable_install").catch(() => false);
    const elevated = await invoke<boolean>("is_elevated").catch(() => false);
    if (elevated) {
      restartAdminBtn.hidden = true;
      gameHint.hidden = true;
    }
  }
  shortcutSection.hidden = !(isTauri && isWindows && portable);
  gameSection.hidden = !(isTauri && isWindows);
  bindControls();
  await refresh();

  if (isTauri) {
    await listen<AppSettings>("cat-settings", (ev) => {
      const languageChanged = ev.payload.language !== settings.language;
      settings = ev.payload;
      if (languageChanged) applyLanguageSetting(settings.language);
      syncControls();
    });
  }

  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!updatePopup.classList.contains("hidden")) {
      closeUpdatePopup();
      return;
    }
    if (openSelect) {
      closeDropdown();
      return;
    }
    hide();
  });
  window.addEventListener("blur", flushReminderInputs);
  document.addEventListener("pointerdown", (e) => {
    const target = e.target as Node;
    if (openSelect && !(dropdownPopup.contains(target) || openSelect.contains(target))) {
      closeDropdown();
    }
    if (
      !updatePopup.classList.contains("hidden")
      && !updatePopup.contains(target)
      && !(target instanceof Element && target.closest("#updateBtn"))
    ) {
      closeUpdatePopup();
    }
  });
  menuEl.querySelector<HTMLElement>(".menu-scroll")?.addEventListener("scroll", () => {
    closeDropdown();
    closeUpdatePopup();
  }, {
    passive: true,
  });
  window.addEventListener("resize", () => {
    closeDropdown();
    closeUpdatePopup();
    updateMenuScroll();
  });
}

void boot();
