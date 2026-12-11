<div align="center">

[English](README.md) | [简体中文](README.zh-CN.md)

# ZXPX 播放守护

一个 Chrome / Edge 扩展，让继续教育平台在**窗口失焦、切标签、鼠标移出、长时间无操作**时保持播放。

![Version](https://img.shields.io/badge/version-2.7.0-2ea44f)
![Manifest](https://img.shields.io/badge/manifest-v3-blue)
![Chrome](https://img.shields.io/badge/Chrome-111%2B-yellow)
![License](https://img.shields.io/badge/license-MIT-lightgrey)

</div>

---

## 简介

`zxpx-guard` 针对 `zxpx.mr.mct.gov.cn` 的继续教育播放页。该页面内置三套防挂机检测，任意一套触发都会暂停视频并中断学习计时：

| 检测 | 触发条件 | 行为 |
|---|---|---|
| `ifvisible.setIdleDuration(600)` | 鼠标 + 键盘 600 秒无操作 | `playerVideo.pause()` |
| `window.top.onblur` | 窗口失焦、切到其他应用 | `playerVideo.pause()` |
| `document.visibilitychange` | 切换标签页、最小化 | `videoplayer.cypause()` |

扩展从三个层面解除这些限制，同时保持学习时长与视频进度同步增长。

## 特性

- **默认停止**：安装后不干扰页面，点左下角图标才启用
- **状态可辨**：绿色 🛡 = 运行中，红色 ⏸ = 已停止
- **鼠标事件注入**：每 2 秒派发 `mousemove` / `keyup` / `scroll`，重置空闲计时
- **三层暂停拦截**：`videoplayer.cypause` → `playerVideo.pause` → `HTMLMediaElement.pause`
- **学习时长看护**：按 `<video>` 真实播放状态维护 `Tstate`，计时不中断
- **状态机重同步**：7 级递进链修复"声音在播、播放器以为暂停"的脱节
- **进度对齐**：学习时长领先画面时自动 `seek` 到断点
- **自动下一节**：自动点击"播放完成，自动播放下一节"的确认框
- **误报拦截**：挡住切节瞬间错位弹出的"您已经学完了所有课程"
- **实时诊断**：面板显示视频状态、`Tstate`、学习时长、暂停来源调用栈
- **零依赖**：纯原生 JS，无构建步骤，无网络请求

## 面板

默认只显示一行状态：

```
● 计时中　学习 25:21 / 41:25　61.2%
[修复播放] [上传记录] [详情 ▾]
```

点「详情」展开完整诊断：

```
video     : playing　25:20 / 41:24
playerVideo: playing
一致性    : 正常　Tstate: 1
学习时长  : 25:21 / 41:25　61.2%　完成线 41:00
video 数量 : 1　对齐: 1
上报       : id=0ac5f54e-...(缓存)　list=2　服务端 33.33%
```

## 安装

### 方式一：下载源码

```bash
git clone https://github.com/ayermac/zxpx-guard.git
```

### 方式二：下载 ZIP

在仓库页面点 **Code → Download ZIP**，解压到任意目录。

### 加载扩展

1. 打开 `chrome://extensions/`（Edge 用 `edge://extensions/`）
2. 右上角开启 **开发者模式**
3. 点击 **加载已解压的扩展程序**
4. 选择包含 `manifest.json` 的仓库根目录
5. 回到播放页，**刷新页面**（`document_start` 需要在页面脚本之前注入）
6. 左下角出现红色 ⏸ 图标 = 加载成功，尚未启用

> Chrome 111+ 才支持 `world: "MAIN"` 的 content script。低于此版本无法注入主世界。

## 使用

| 操作 | 效果 |
|---|---|
| 单击左下角图标 | 切换启用 / 停止 |
| 双击图标 | 打开控制面板 |
| 面板大按钮 | 启用 / 停止 |
| 「修复播放」 | 强制重建播放器状态机 |
| 「上传记录」 | 立即触发一次进度上报 |
| 「详情 ▾」 | 展开诊断与配置 |

启用后保持页面可见即可。切换到其他窗口、切标签、长时间不动鼠标，视频都不会中断。

## 工作原理

```
鼠标事件注入  →  重置 ifvisible 空闲计时
暂停拦截      →  阻止三处 pause 调用落地
Tstate 看护   →  学习计时跟随 <video> 真实状态
状态机重同步  →  修复播放器与媒体元素的状态脱节
```

关键实现点：

- `world: "MAIN"` + `run_at: "document_start"` 保证抢在页面脚本前拿到 `Document.prototype`、`EventTarget.prototype`、`HTMLMediaElement.prototype`
- `addEventListener` 的拦截采用"登记-回放"：停止时把被吞掉的监听装回去，启用时摘掉已经注册的
- `pause` 拦截带高频熔断：1 秒内超过 25 次进入 2 秒静默期，避免播放器内部的 `play`/`pause` 递归

完整分析见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 配置项

面板「详情」内：

| 选项 | 默认 | 说明 |
|---|---|---|
| 拦截自动暂停 | 开 | 关闭后 `pause` 拦截立即失效 |
| 进度对齐 | 开 | 学习时长领先画面 20 秒以上时自动 `seek` |
| 自动下一节 | 开 | 自动点击"播放完成，自动播放下一节" |
| 附加合成点击 | 关 | 向视频派发 `click`，会切换播放状态 |
| 注入间隔 | 2 秒 | 范围 2–120 秒 |

Console API：

```js
__ZXPX_GUARD.on()                   // 启用
__ZXPX_GUARD.off()                  // 停止
__ZXPX_GUARD.fix()                  // 立即修复播放状态
__ZXPX_GUARD.poke()                 // 手动注入一次活动事件
__ZXPX_GUARD.set({ pokeMs: 5000 })  // 修改注入间隔
__ZXPX_STATE__                      // 完整状态对象
```

## 常见问题

<details>
<summary>左下角没有图标</summary>

页面没有刷新，或扩展加载的目录里没有 `manifest.json`。重新加载扩展后按 F5。

</details>

<details>
<summary>面板显示"脱节"</summary>

播放器状态机与 `<video>` 不同步。`一致性` 旁边 `Tstate: 1` 说明学习时长仍在增长，视频也没有停。7 级重同步链会在几百毫秒内拨回。

</details>

<details>
<summary>学习时长与画面对不上</summary>

刷新后视频从头加载，而 `learnTime` 从记录恢复。打开「进度对齐」，20 秒内会把画面 `seek` 到断点。

</details>

<details>
<summary>进度百分比不动</summary>

课程总进度 = 已完成小节 ÷ 总小节，只有小节学满（`learnTime >= cstime * 60`）才会跳变，例如 0% → 33.33% → 66.67% → 100%。

</details>

<details>
<summary>点「上传记录」后 id 变成 [object Object]</summary>

页面自身在 `success` 回调里用 `$("#id").val(data)` 写入对象，属于平台 bug。扩展会在 `ajaxComplete` 里恢复成缓存的有效 uuid，面板显示 `(缓存)` 即正常。

</details>

<details>
<summary>视频长度显示比实际短</summary>

平台的 `CSTIME` 只精确到分钟。扩展优先用 `video.duration` 显示真实长度，并在差异超过 5 秒时标注「完成线」。

</details>

## 目录结构

```
zxpx-guard/
├── manifest.json          # MV3 清单：world=MAIN + document_start
├── guard.js               # 核心脚本：拦截、注入、状态看护、面板
├── console-snippet.js     # 控制台速用版，无需安装扩展
├── docs/
│   └── ARCHITECTURE.md    # 检测机制与防护原理
├── CHANGELOG.md
├── LICENSE
└── README.md
```

## 开发

无构建步骤，改完 `guard.js` 后在扩展页点刷新图标，再刷新播放页即可。

语法检查：

```bash
node --check guard.js
node --check console-snippet.js
node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8'))"
```

版本号需要同步修改两处：`guard.js` 的 `var VERSION` 和 `manifest.json` 的 `version`。

## 更新日志

见 [CHANGELOG.md](CHANGELOG.md)。

## License

[MIT](LICENSE)
