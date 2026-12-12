export interface AppSettings {
  x: number | null;
  y: number | null;
  scale: number;
  opacity: number;
  alwaysOnTop: boolean;
  clickThroughLocked: boolean;
  /** 摸头时的磬声（配置文件保持兼容）。 */
  purrPet: boolean;
  /** 入定时的呼吸声。 */
  purrSleep: boolean;
  autostart: boolean;
  runAsAdmin: boolean;
  privacyMode: boolean;
  leftMouse: boolean;
  sleepMinutes: number;
  idleActions: boolean;
  showKeyLabels: boolean;
  keyboardLayout: "65" | "104" | "98";
  language: "auto" | "en" | "zh-CN" | "zh-TW";
  captureBackground: "green" | "blue" | "magenta";
  streamGreenScreen: boolean;
  showTrayIcon: boolean;
  reminderEnabled: boolean;
  reminderTextEnabled: boolean;
  reminderText: string;
  reminderIntervalMinutes: number;
}

export type PetInput =
  | { kind: "keyDown"; code: string; repeat: boolean }
  | { kind: "keyUp"; code: string }
  | { kind: "mouseDown"; button: string }
  | { kind: "mouseUp"; button: string }
  | { kind: "mouseMoved"; nx: number; ny: number }
  | { kind: "mouseWheel"; delta: number }
  | { kind: "privacyTap"; side: "Left" | "Right" };

export type HandSide = "L" | "R";
