export type Language = "en" | "zh-CN" | "zh-TW";

const en = {
  "app.settingsTitle": "key.ShanRen Settings",
  "app.reminderTitle": "key.ShanRen Reminder",

  "menu.checkUpdates": "Check for updates",
  "menu.githubRepo": "GitHub repository",
  "menu.closeSettings": "Close settings",

  "menu.scale": "Size",
  "menu.opacity": "Opacity",
  "menu.keyboard": "Keyboard",
  "menu.keyboardLayoutAria": "Keyboard layout",
  "menu.sleep": "Meditate after",
  "menu.sleepAria": "Time before meditating",
  "sleep.minutes": "{count} min",
  "sleep.never": "Never",

  "menu.streamSection": "Live capture",
  "menu.greenScreen": "Green screen",
  "menu.greenScreenTitle": "Fills the pet window with a chroma-key background at 100% opacity for OBS window capture",
  "menu.captureBackground": "Key color",
  "menu.captureBackgroundAria": "Live capture background",

  "menu.leftMouse": "Mouse on left side",
  "menu.alwaysOnTop": "Always on top",
  "menu.alwaysOnTopTitle": "When off, other windows can cover the immortal",
  "menu.lockThrough": "Lock mouse pass-through (Alt unlocks)",
  "menu.lockThroughTitle": "The whole window ignores the mouse; hold Alt to interact temporarily",
  "menu.showTray": "Show tray icon",
  "menu.autostart": "Launch at login",
  "menu.privacy": "Privacy mode",
  "menu.chimePet": "Chime when his head is stroked",
  "menu.breathSleep": "Breathing sound while meditating",
  "menu.idleActions": "Idle actions",
  "menu.idleActionsTitle": "Stroking his beard, reading, divining, stretching or yawning when idle; stops on input",
  "menu.showKeyLabels": "Show key letters",

  "menu.reminderSection": "Reminders",
  "menu.reminderEnabled": "Voice reminders",
  "menu.reminderText": "Text bubble",
  "menu.reminderTextTitle": "Shows a text bubble above the immortal when a reminder fires",
  "menu.reminderContent": "Reminder text",
  "menu.reminderPlaceholder": "e.g. Time for water",
  "menu.reminderInterval": "Interval (minutes)",

  "menu.portableSection": "Portable",
  "menu.createShortcut": "Create desktop shortcut",
  "menu.shortcutHint": "Targets the current executable",
  "menu.creatingShortcut": "Creating…",
  "menu.shortcutCreated": "Desktop shortcut created",
  "menu.gameSection": "Fullscreen games",
  "menu.runAsAdmin": "Run as administrator by default",
  "menu.restartAdmin": "Restart as administrator",
  "menu.awaitingElevation": "Waiting for permission…",
  "menu.elevationStarted": "Restart requested; confirm the UAC prompt",
  "menu.gameHint": "Only for games that run as administrator",

  "menu.language": "Language",
  "menu.languageAria": "Language",
  "language.auto": "Follow system",

  "menu.resetPosition": "Reset position",
  "menu.quit": "Quit",

  "layout.65": "65% compact",
  "layout.98": "98-key compact",
  "layout.104": "104-key full",

  "background.green": "Green screen",
  "background.blue": "Blue screen",
  "background.magenta": "Magenta screen",

  "update.goToRelease": "Open releases",
  "update.timeout": "Timed out. Check your network and retry",
  "update.network": "Network failed. Check your connection or proxy",
  "update.failed": "Check failed. Try again later",
  "update.serviceUnavailable": "Check failed: version service unavailable",
  "update.devPreview": "dev preview",
  "update.devPreviewTitle": "dev preview",
  "update.newVersion": "New version {latest} (current {current})",
  "update.upToDate": "Up to date ({current})",

  "main.stageLabel": "MuYan ShanRen preview",
  "main.permNotice":
    "macOS requires Accessibility (shown as “Device Control & Data Access” on macOS 26/27) and Input Monitoring permissions: System Settings → Privacy & Security, tick this app, then quit and reopen it.",

  "reminder.demoText": "Time to drink some water and stretch.",
} as const;

export type MessageKey = keyof typeof en;

const zhCN: Record<MessageKey, string> = {
  "app.settingsTitle": "key.ShanRen 设置",
  "app.reminderTitle": "key.ShanRen 提醒",

  "menu.checkUpdates": "检查更新",
  "menu.githubRepo": "GitHub 仓库",
  "menu.closeSettings": "关闭设置",

  "menu.scale": "大小",
  "menu.opacity": "透明度",
  "menu.keyboard": "键盘",
  "menu.keyboardLayoutAria": "键盘布局",
  "menu.sleep": "多久入定",
  "menu.sleepAria": "入定时间",
  "sleep.minutes": "{count} 分钟",
  "sleep.never": "不入定",

  "menu.streamSection": "直播采集",
  "menu.greenScreen": "直播绿幕",
  "menu.greenScreenTitle": "开启后桌宠窗口铺满抠像背景，按 100% 不透明度输出，供 OBS 窗口捕获",
  "menu.captureBackground": "抠像背景",
  "menu.captureBackgroundAria": "直播抠像背景",

  "menu.leftMouse": "鼠标在左手边",
  "menu.alwaysOnTop": "始终置顶",
  "menu.alwaysOnTopTitle": "关闭后仙人会被其他窗口盖住",
  "menu.lockThrough": "锁定鼠标穿透（Alt 解锁）",
  "menu.lockThroughTitle": "锁定后整窗穿透，按住 Alt 临时恢复鼠标操作",
  "menu.showTray": "显示托盘图标",
  "menu.autostart": "开机自启",
  "menu.privacy": "隐私模式",
  "menu.chimePet": "摸头时敲磬",
  "menu.breathSleep": "入定时呼吸声",
  "menu.idleActions": "闲置自由动作",
  "menu.idleActionsTitle": "闲置时捋须、翻书、掐指一算、伸懒腰或打哈欠，有输入时立即结束",
  "menu.showKeyLabels": "显示按键字母",

  "menu.reminderSection": "定时提醒",
  "menu.reminderEnabled": "开启语音提醒",
  "menu.reminderText": "文字提醒",
  "menu.reminderTextTitle": "提醒时在仙人上方弹出文字气泡",
  "menu.reminderContent": "提醒内容",
  "menu.reminderPlaceholder": "例如：该喝水了",
  "menu.reminderInterval": "间隔（分钟）",

  "menu.portableSection": "便携版",
  "menu.createShortcut": "创建桌面快捷方式",
  "menu.shortcutHint": "指向当前的可执行文件",
  "menu.creatingShortcut": "正在创建…",
  "menu.shortcutCreated": "桌面快捷方式已创建",
  "menu.gameSection": "全屏游戏",
  "menu.runAsAdmin": "默认以管理员身份运行",
  "menu.restartAdmin": "以管理员身份重启",
  "menu.awaitingElevation": "正在等待权限确认…",
  "menu.elevationStarted": "已发起管理员重启请求，请在 UAC 中确认",
  "menu.gameHint": "仅用于以管理员身份运行的游戏",

  "menu.language": "语言",
  "menu.languageAria": "语言",
  "language.auto": "跟随系统",

  "menu.resetPosition": "回到右下角",
  "menu.quit": "退出",

  "layout.65": "65% 紧凑",
  "layout.98": "98 键紧凑",
  "layout.104": "104 键全尺寸",

  "background.green": "绿幕",
  "background.blue": "蓝幕",
  "background.magenta": "品红幕",

  "update.goToRelease": "前往发布页",
  "update.timeout": "检查超时，请检查网络后重试",
  "update.network": "网络连接失败，请检查网络或代理后重试",
  "update.failed": "检查失败，请稍后再试",
  "update.serviceUnavailable": "检查失败，版本服务暂时不可用",
  "update.devPreview": "开发预览",
  "update.devPreviewTitle": "开发预览",
  "update.newVersion": "发现新版本 {latest}（当前 {current}）",
  "update.upToDate": "已是最新版本（{current}）",

  "main.stageLabel": "木雁山人预览",
  "main.permNotice":
    "macOS 需要「辅助功能」（macOS 26/27 显示为「设备控制与数据访问」）和「输入监控」权限：系统设置 → 隐私与安全性，勾选本应用后完全退出并重新打开。",

  "reminder.demoText": "该喝水啦，起来活动一下。",
};

const zhTW: Record<MessageKey, string> = {
  "app.settingsTitle": "key.ShanRen 設定",
  "app.reminderTitle": "key.ShanRen 提醒",

  "menu.checkUpdates": "檢查更新",
  "menu.githubRepo": "GitHub 儲存庫",
  "menu.closeSettings": "關閉設定",

  "menu.scale": "大小",
  "menu.opacity": "透明度",
  "menu.keyboard": "鍵盤",
  "menu.keyboardLayoutAria": "鍵盤配置",
  "menu.sleep": "多久入定",
  "menu.sleepAria": "入定時間",
  "sleep.minutes": "{count} 分鐘",
  "sleep.never": "不入定",

  "menu.streamSection": "直播擷取",
  "menu.greenScreen": "直播綠幕",
  "menu.greenScreenTitle": "開啟後桌寵視窗鋪滿去背背景，以 100% 不透明度輸出，供 OBS 視窗擷取",
  "menu.captureBackground": "去背背景",
  "menu.captureBackgroundAria": "直播去背背景",

  "menu.leftMouse": "滑鼠在左手邊",
  "menu.alwaysOnTop": "始終置頂",
  "menu.alwaysOnTopTitle": "關閉後仙人會被其他視窗蓋住",
  "menu.lockThrough": "鎖定滑鼠穿透（Alt 解鎖）",
  "menu.lockThroughTitle": "鎖定後整窗穿透，按住 Alt 暫時恢復滑鼠操作",
  "menu.showTray": "顯示托盤圖示",
  "menu.autostart": "開機自動啟動",
  "menu.privacy": "隱私模式",
  "menu.chimePet": "摸頭時敲磬",
  "menu.breathSleep": "入定時呼吸聲",
  "menu.idleActions": "閒置自由動作",
  "menu.idleActionsTitle": "閒置時捋鬚、翻書、掐指一算、伸懶腰或打哈欠，有輸入時立即結束",
  "menu.showKeyLabels": "顯示按鍵字母",

  "menu.reminderSection": "定時提醒",
  "menu.reminderEnabled": "開啟語音提醒",
  "menu.reminderText": "文字提醒",
  "menu.reminderTextTitle": "提醒時在仙人上方彈出文字氣泡",
  "menu.reminderContent": "提醒內容",
  "menu.reminderPlaceholder": "例如：該喝水了",
  "menu.reminderInterval": "間隔（分鐘）",

  "menu.portableSection": "可攜版",
  "menu.createShortcut": "建立桌面捷徑",
  "menu.shortcutHint": "指向目前的可執行檔",
  "menu.creatingShortcut": "正在建立…",
  "menu.shortcutCreated": "桌面捷徑已建立",
  "menu.gameSection": "全螢幕遊戲",
  "menu.runAsAdmin": "預設以系統管理員身分執行",
  "menu.restartAdmin": "以系統管理員身分重新啟動",
  "menu.awaitingElevation": "正在等待權限確認…",
  "menu.elevationStarted": "已發起系統管理員重新啟動請求，請在 UAC 中確認",
  "menu.gameHint": "僅用於以系統管理員身分執行的遊戲",

  "menu.language": "語言",
  "menu.languageAria": "語言",
  "language.auto": "跟隨系統",

  "menu.resetPosition": "回到右下角",
  "menu.quit": "結束",

  "layout.65": "65% 緊湊",
  "layout.98": "98 鍵緊湊",
  "layout.104": "104 鍵全尺寸",

  "background.green": "綠幕",
  "background.blue": "藍幕",
  "background.magenta": "洋紅幕",

  "update.goToRelease": "前往發佈頁",
  "update.timeout": "檢查逾時，請檢查網路後重試",
  "update.network": "網路連線失敗，請檢查網路或代理後重試",
  "update.failed": "檢查失敗，請稍後再試",
  "update.serviceUnavailable": "檢查失敗，版本服務暫時無法使用",
  "update.devPreview": "開發預覽",
  "update.devPreviewTitle": "開發預覽",
  "update.newVersion": "發現新版本 {latest}（目前 {current}）",
  "update.upToDate": "已是最新版本（{current}）",

  "main.stageLabel": "木雁山人預覽",
  "main.permNotice":
    "macOS 需要「輔助使用」（macOS 26/27 顯示為「裝置控制與資料存取」）和「輸入監控」權限：系統設定 → 隱私權與安全性，勾選本應用程式後完全結束並重新開啟。",

  "reminder.demoText": "該喝水啦，起來活動一下。",
};

const DICTS: Record<Language, Record<MessageKey, string>> = {
  en,
  "zh-CN": zhCN,
  "zh-TW": zhTW,
};

let active: Language = "en";

export function languageFromTag(tag: string | null | undefined): Language {
  const value = (tag ?? "").toLowerCase();
  if (value.startsWith("zh")) {
    if (
      value.includes("hant")
      || value.includes("-tw")
      || value.includes("_tw")
      || value.includes("-hk")
      || value.includes("_hk")
      || value.includes("-mo")
      || value.includes("_mo")
    ) {
      return "zh-TW";
    }
    return "zh-CN";
  }
  return "en";
}

export function resolveLanguage(setting: string | null | undefined): Language {
  if (setting === "en" || setting === "zh-CN" || setting === "zh-TW") return setting;
  return languageFromTag(typeof navigator === "undefined" ? "en" : navigator.language);
}

export function setLanguage(language: Language): void {
  active = language;
  document.documentElement.lang = language;
}

export function currentLanguage(): Language {
  return active;
}

export function t(key: MessageKey, params?: Record<string, string | number>): string {
  let text: string = DICTS[active][key] ?? en[key] ?? key;
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      text = text.replace(`{${name}}`, String(value));
    }
  }
  return text;
}

export function applyStaticI18n(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n as MessageKey);
  });
  root.querySelectorAll<HTMLElement>("[data-i18n-title]").forEach((el) => {
    el.title = t(el.dataset.i18nTitle as MessageKey);
  });
  root.querySelectorAll<HTMLElement>("[data-i18n-aria]").forEach((el) => {
    el.setAttribute("aria-label", t(el.dataset.i18nAria as MessageKey));
  });
  root.querySelectorAll<HTMLInputElement>("[data-i18n-placeholder]").forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder as MessageKey);
  });
}
