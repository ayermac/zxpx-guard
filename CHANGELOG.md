# Changelog

所有版本变更记录。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [2.7.0] - 2026-12-11

### Added
- 拦截切节瞬间错位弹出的「您已经学完了所有课程」：`mainplayerStop` 在 `learnTime < cstime * 60 - 3` 时静默
- 面板计数新增 `拦误报`

## [2.6.0] - 2026-12-11

### Added
- 自动点击「播放完成，自动播放下一节」的确认框，3 秒防抖，只匹配 `.show` + `#btn-sure`
- 面板新增「自动下一节」开关

## [2.5.0] - 2026-12-11

### Added
- 手动上传后回读服务端 `learning_progress`，面板显示 `服务端 xx%`

## [2.4.0] - 2026-12-11

### Fixed
- 总时长改为优先读取 `video.duration`，不再被平台 `CSTIME` 的分钟截断影响（41:24 不再显示成 41:00）
- 真实长度与平台完成线相差超过 5 秒时标注「完成线」

## [2.3.0] - 2026-12-11

### Added
- `adoptExistingId()`：启动时接管页面已写入的 `#id` 值
- `findCourseStudyRecord` 请求补上 `X-Session-Token` 头

### Fixed
- 上传后 `#id` 被页面写成 `[object Object]` 后无法恢复

## [2.2.0] - 2026-12-11

### Fixed
- 用 `lastGoodId` 缓存恢复被写坏的 `studyDetailsId`，不再清空
- `tGuard` 增加 500ms 兜底恢复

## [2.1.0] - 2026-12-11

### Added
- `fetchDetailsId()`：上报接口不返回 id 时，主动查 `findCourseStudyRecord`
- `deepFindId()`：递归提取 id，排除 `courseId` / `userId` 等干扰字段

## [2.0.0] - 2026-12-11

### Added
- `ajaxComplete` 钩子捕获 `Uploadprogress` 响应并显示在面板
- 自动纠正页面 `$("#id").val(对象)` 造成的 `[object Object]`

## [1.9.1] - 2026-12-11

### Fixed
- 暂停来源中的长 URL 压缩为 `文件名:行:列`，不再撑出面板
- 诊断区 `word-break: break-all`，面板 `max-height: 78vh`

## [1.9.0] - 2026-12-11

### Added
- 重同步链首增加 `playerVideo.setState('playing')`，直接改写播放器状态枚举

### Fixed
- `playerVideo.play()` 无法纠正状态机：cyberplayer 的 `play()` 内部不调用 `setState(PLAYING)`

## [1.8.0] - 2026-12-10

### Fixed
- 移除 `pause` 拦截里的即时 `playerVideo.play()`，消除 `play` ↔ `pause` 死循环（实测 12 秒 6314 次）
- 增加高频熔断：1 秒 25 次后静默 2 秒
- 重同步链限频每秒 4 轮
- 暂停缓冲从 10 秒降到 3 秒，避免时长虚增
- `paused` 超过 5 秒强制 `nativePlay`

## [1.7.0] - 2026-12-10

### Changed
- 面板改为极简布局：一行状态 + 三个按钮，诊断收进「详情」

## [1.6.0] - 2026-12-10

### Fixed
- 进度对齐改用原生 `video.currentTime`，`playerVideo.seek()` 在状态机 `paused` 时无效

## [1.5.0] - 2026-12-10

### Added
- 进度对齐：`learnTime` 领先画面 20 秒以上时自动 `seek`
- 首次加载提示气泡

## [1.4.0] - 2026-12-10

### Added
- 默认停止，手动启用
- 图标移到左下角，绿盾 / 红暂停区分状态
- 登记-回放机制：停止时把被拦截的监听装回页面

## [1.3.0] - 2026-12-10

### Added
- `Tstate` 看护：每 500ms 按 `<video>` 真实状态维护
- 覆盖 `window.top.Ckpause`，阻止其清零学习计时
- 注入间隔默认改为 2 秒

## [1.2.0] - 2026-12-10

### Added
- 暂停来源调用栈诊断
- 重同步链扩展到 7 级（jwplayer / cyberplayer / 伪造 play 事件 / polyvObject / seek / 点按钮 / 点画面）

## [1.1.0] - 2026-12-10

### Added
- 面板启用 / 停止大按钮
- 三段拦截：`videoplayer.cypause` → `playerVideo.pause` → `HTMLMediaElement.pause`
- 状态诊断：视频状态、一致性、学习时长

## [1.0.0] - 2026-12-10

### Added
- 页面可见性伪造（`hidden` / `visibilityState` / `hasFocus`）
- `window` / `document` 焦点与可见性事件注册拦截
- `onblur` / `onfocus` 属性赋值拦截
- 鼠标事件注入
- `HTMLMediaElement.pause` 拦截与看门狗
- 悬浮球控制面板
