<div align="center">
  <img src="assets/banner.png" alt="木雁山人" width="900" />
  <h1>key.ShanRen</h1>
  <p>桌面上的 Q 版山人木雁山人 · 拂尘灵气施法 · 键盘光柱呼应 · 全局键鼠响应 · 入定打坐 · 点击穿透</p>
  <p><img src="assets/preview-rig.png" alt="Canvas 骨架动画预览" width="660" /></p>
  <p><img src="assets/preview-scene.png" alt="拂尘施法与键盘光柱呼应预览" width="660" /></p>
  <p><a href="https://github.com/git-mark123/muyan-shanren">GitHub</a> · <a href="LICENSE">MIT 协议</a></p>
</div>

木雁山人是一位白袍、白眉、长白须的 Q 版山人，站在小键盘前：一手捧书、一手捋须，慈祥微笑；你打字，他拂尘梢灵光一闪，对应键帽腾起金色光柱与涟漪，像隔空点化键盘；你点鼠标，光标处同样泛起灵气；你摸摸他的头，他笑得眼睛弯成月牙，还会敲一声磬；许久没动静，他掐指一算、翻书、打哈欠，最后盘腿入定，偶尔冒出一句「道法自然」。键鼠呼应统一走「灵气施法」，不另画多余的手。

## 功能

- **祥云键盘场景** — 仙人踏云坐在键盘后，面前有鼠标；支持 65 / 98 / 104 三种键位布局，左右手可切换。
- **全局键鼠响应** — 不需要窗口焦点，在任何应用里打字、点鼠标、滚滚轮，木雁山人都会作出反应；按键实时高亮并升起灵气光柱（字母气泡可关闭）。
- **Canvas 骨架动画** — 主渲染器 `public/vendor/pet-anim.js` 以 Q 版立绘为骨架：呼吸浮动、身体微倾、眨眼、瞳孔跟随光标、胡须飘动，闲置动作在姿态之间交叉淡入，不会像静态切图那样跳帧。
- **拂尘灵气呼应** — 全局按键时拂尘梢灵光一闪，目标键帽腾起金色光柱、扩散涟漪与上浮符文；鼠标左键按下时光标处同样泛起灵气，滚轮有方向箭头；点击头部仍是摸头（磬声 + 祥云）。立绘本身已持拂尘与书卷，因此不再叠加程序化双手，避免「四只手」，键鼠反馈统一由灵气特效承担。
- **声音** — WebAudio 现场合成摸头磬声与入定呼吸声，不带音频文件，可在设置里单独开关。
- **闲置动作与语录** — 九张透明姿态图（常态 / 敲键 / 入定 / 欢喜 / 捋须 / 翻书 / 掐指一算 / 伸懒腰 / 打哈欠）配合交叉淡入，偶尔弹出一句仙家语录气泡。
- **摸头与拖拽** — 按住头部是摸摸他，按住身体拖动窗口；头部命中判定由 Canvas 区域检测。
- **定时提醒** — 按分钟间隔用系统本地语音朗读自定义内容，并在仙人上方弹出文字气泡，约 10 秒后自动消失；可单独关闭文字提醒。默认提醒语是「道法自然，该起身活动了。」
- **点击穿透与始终置顶** — 透明区域不影响桌面操作；可锁定整窗穿透，按住 `Alt` 临时恢复交互；不想压住别的窗口时可关闭置顶。
- **界面多语言** — 设置窗口支持简体中文、繁體中文、English，默认跟随系统语言。
- **直播绿幕** — 一键给窗口铺上绿幕、蓝幕或品红幕，OBS 窗口捕获加色度键即可。
- **隐私** — 全局键鼠钩子只用来驱动动作，不记录、保存或上传按键内容；提醒语音使用系统本地 TTS。

## 开发

```bash
npm install
npm run dev          # 浏览器预览：http://localhost:1420/?demo=1
npm run build        # TypeScript 检查 + 前端构建
```

桌面端需要 [Rust 工具链](https://www.rust-lang.org/tools/install) 与 Tauri 2 的系统依赖：

```bash
npm run tauri:dev    # 开发模式运行桌面窗口
npm run tauri:build  # 打包安装包
```

Windows 7 兼容层（可选）：`cargo build --manifest-path src-tauri/Cargo.toml --release --features win7 --target-dir src-tauri/target-win7`。

### 排查：窗口出现但画面全透明

窗口能起来、任务栏也有，但桌面只有壁纸、看不见人物，通常是 WebView2 的渲染进程没能初始化：Chromium 的渲染进程沙箱在**嵌套受限令牌**（某些安全容器、CI/沙箱化终端里用 `Start-Process` 拉起 GUI 程序）下会挂住，`CreateCoreWebView2Controller` 之后的异步回调永不返回，表现为「透明窗口」。正常双击启动、或用系统计划任务/登录项启动不受影响。确认办法：在资源管理器里双击 `key.ShanRen.exe`，或临时以 `--no-sandbox` 作为 `additionalBrowserArgs` 运行一次。

## 项目结构

```
index.html / settings.html / reminder.html   三个窗口的页面
src/main.ts                宠物窗口入口，接收全局输入事件
src/pet/daoistPet.ts       输入分发、命中区域与声音调度
public/vendor/pet-anim.js  主渲染器：立绘骨架动画、拂尘灵气施法、键盘光柱、按键高亮
public/vendor/daoshi.js    渲染器适配层，优先选择 pet-anim，其余为备用路径
public/vendor/keyboard-layouts.js  三套键位表
src/audio.ts               WebAudio 合成磬声与呼吸声
src/settings.ts            设置窗口逻辑
src/i18n.ts                三语言文案
public/sprites/            九张透明姿态立绘 + 图标
src-tauri/                 Rust 后端（窗口、输入钩子、托盘、配置、提醒）
assets/                    README 横幅与 Logo
```

## 发布地址

`src-tauri/src/lib.rs` 中「GitHub 仓库 / 发布页」链接已指向 `https://github.com/git-mark123/muyan-shanren`。若改用其他账号或组织发布，请一并更新这里的链接以及 `tauri.conf.json` 里的 `identifier` 与 `publisher`。

## 素材与协议

- 角色木雁山人的原画与九张 Q 版山人姿态立绘由作者木雁山人提供，抠图后作为 `public/sprites/*.png` 随项目开源，可自由用于本项目的衍生版本。
- 代码：MIT，见 [LICENSE](LICENSE)。
