# 架构与原理

本文记录播放页的检测机制、扩展的防护设计，以及几个非直观的实现细节。

## 1. 页面组成

```
zfpx 播放页
├── /resources/assets/js/jquery_and_jqueryui.js
├── /resources/assets/js/ifvisible.js        空闲检测
├── /resources/assets/js/FunctionJS.js       useAjax 封装
├── /resources/assets/js/study.js            播放控制、计时、上报（5000+ 行）
├── /resources/photo/potograph.js             截图/水印
└── /resources/assets/js/player/cyberplayer.js  保利威播放器（压缩单行文件）
```

播放器实例挂在 `window.playerVideo`，是 `cyberplayer().setup()` 的返回值。底层媒体是页面里唯一的 `<video>`。

## 2. 三套防挂机检测

### 2.1 空闲检测

`study.js:2399`：

```js
ifvisible.setIdleDuration(600);
ifvisible.idle(function () {
  Tstate = 0;
  if (playerVideo != null && playerVideo.getState() != "paused") playerVideo.pause();
});
```

`ifvisible.js` 的事件源只有四个：

```js
addEvent(doc,    "mousemove", wakeUp);
addEvent(doc,    "keyup",     wakeUp);
addEvent(window, "scroll",    wakeUp);
addEvent(window, "blur",      function () { ifvisible.blur(); });
```

每次 `wakeUp` 都 `clearTimeout` 后重新 `setTimeout(idleTime)`。它不检查 `event.isTrusted`，合成事件一样重置计时。

### 2.2 窗口失焦

`study.js:2438`：

```js
window.top.onblur = function () {
  if (zantingdian == -1) {
    Tstate = 0;
    if (playerVideo != null && playerVideo.getState() != "paused") playerVideo.pause();
  }
};
```

### 2.3 标签页隐藏

`study.js:1928`：

```js
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState != "hidden" && !scriptAlert.dadianFlag) {
    videoplayer.cypause();
  }
});
```

### 2.4 暂停封装

`study.js:2049`：

```js
this.cypause = function () {
  setTimeout(function () {
    if (playerVideo.getState() != "paused") playerVideo.pause();
  }, 3);
}
```

上面的三套检测最终都调用到这里。

## 3. 防护设计

### 3.1 可见性伪造

```js
Object.defineProperty(Document.prototype, 'hidden', {
  configurable: true,
  get: function () { return STATE.enabled ? false : realGet.call(this); }
});
```

同样处理 `visibilityState`、`webkitHidden`、`hasFocus`。停止时返回真实值。

### 3.2 事件注册拦截

`EventTarget.prototype.addEventListener` 被替换，被拦截的 `type` 记入 `deferred` 队列：

```js
if (isBlockedTarget(this, type)) {
  deferred.push({ t: this, type, fn, opt, off: !!STATE.enabled });
  if (STATE.enabled) return;                    // 启用：吞掉
  return nativeAdd.call(this, type, fn, opt);   // 停止：放行
}
```

`applyEnabled()` 在切换时回放：

- 启用 → 对 `off === false` 的记录调用 `nativeRemove`
- 停止 → 对 `off === true` 的记录调用 `nativeAdd`

这一步解决了"默认停止、启用后立即断流"的矛盾：`document_start` 注入时页面还没注册监听，启用时那些监听已经被登记了。

### 3.3 属性赋值拦截

`study.js` 用 `window.top.onblur = fn` 这种写法，不走 `addEventListener`。因此单独用 setter 接管：

```js
Object.defineProperty(window, 'onblur', {
  configurable: true,
  set: function (fn) {
    handlerStore['window:onblur'] = fn;
    if (!STATE.enabled) nativeAdd.call(window, 'blur', fn);   // 停止时真实挂上
    // 启用时只存不挂
  }
});
```

### 3.4 暂停三层拦截

```
videoplayer.cypause()   源头
      ↓
playerVideo.pause()     播放器实例
      ↓
HTMLMediaElement.pause() 底层媒体
```

判定函数：

```js
function shouldBlock() {
  if (STATE.userPaused) return false;                        // 用户主动暂停
  return STATE.enabled && STATE.blockPause && !userIsActing();
}
```

`userIsActing()` 用 `navigator.userActivation.isActive` 或 2.5 秒内的真实手势判断。

## 4. 播放器状态机

`cyberplayer.js` 是压缩后的单行文件。第 2 行第 27548 列附近是媒体控制对象：

```js
this.play = function () {
  return ra.seeking
    ? (ra.setState(f.LOADING), void ra.once(e.JWPLAYER_MEDIA_SEEKED, ra.play))
    : void La.play();
},
this.pause = function () {
  n(va),                     // 清定时器
  La.pause(),                // 调 <video>.pause()
  this.setState(f.PAUSED)    // 状态机置 paused
}
```

`La` 是 `<video>` 元素。两个关键事实：

1. `pause()` 里 `setState(PAUSED)` 在 `La.pause()` **之后**执行。拦截了 `La.pause()` 也拦不住状态机
2. `play()` 里没有 `setState(PLAYING)`。状态只由媒体触发的 `play` 事件驱动

结果：媒体从未真正暂停 → 不会触发 `play` 事件 → 状态永远停在 `paused`。表现就是"声音在播、进度条不动"。

状态常量是普通字符串（同文件的状态枚举）：

```js
{ IDLE: "idle", BUFFERING: "buffering", PLAYING: "playing", PAUSED: "paused", ... }
```

所以可以直接写：

```js
window.playerVideo.setState('playing')
```

这比重同步链里所有 `play()` 调用都直接有效。

## 5. 学习时长链路

```
用户观看
  ↓
<video>.paused === false
  ↓
keepTstate() 每 500ms 写 window.Tstate = 1
  ↓
study.js:1426 每秒计时器
  ↓
courseMemoryObj.learnTime += 1
  ↓
mainplayerOK() 每 5 分钟上报 jsonDetails
  ↓
服务端写库（异步队列）
  ↓
learning_progress = 已完成小节 / 总小节
```

关键点：`learnTime` 只认 `Tstate`，与 `playerVideo.getState()` 无关：

```js
// study.js:1421-1426
$('body').everyTime('1s', 'Progress', function () {
  if (Tstate == 1) {
    courseMemoryObj.learnTime = parseInt(courseMemoryObj.learnTime) + 1;
  }
});
```

`Tstate` 被三处写成 0：`Ckpause`（playerVideo 的 `onPause` 回调）、`window.top.onblur`、`ifvisible.idle`。扩展分别处理：前两处拦截，第三处用事件注入抵消，另外把 `Ckpause` 换成恒置 1 的版本。

## 6. 上报链路

`study.js:1700`：

```js
useAjax("/coursedetailed/Uploadprogress", {
  jsonDetails         : JSON.stringify(smallJson),
  studyDetailsId      : $("#id").val(),
  courseId            : $("#course_id").val(),
  arrangeId           : $("#arrangeId").val(),
  orgId               : loginUserJson.organization_ID,
  dateTime            : GetDateTime(),
  newStudyDetailsJson : JSON.stringify(middlecourseMemory),
  userId              : loginUserJson.user_ID,
  uploadType          : "PC"
}, function (data) {
  if (data != "") {
    $("#id").val(data);      // ← data 是对象，写入后变成 "[object Object]"
  }
});
```

两个问题：

1. `$("#id").val(对象)` 把 `studyDetailsId` 写成 `[object Object]`，后续上报全部匹配不到记录
2. 服务端返回的是队列回执（`errorMsg: "进入的队列: 2"`），不含记录 id

扩展的补偿：

- `ajaxComplete` 钩子捕获响应，尝试从 `data` / `id` / 嵌套结构里提取真实 uuid
- 提取成功后写入 `#id` 并缓存到 `STATE.lastGoodId`
- 响应无 id 时用缓存恢复；缓存为空时调用 `findCourseStudyRecord` 主动查询
- 每 500ms 再兜底检查一次

## 7. 时间线

一次典型的失焦场景：

```
t=0     用户切到其他窗口
t=0     window 'blur' 事件触发 → 被扩展拦截，study.js 的 onblur 不执行
t=0     ifvisible 的 window blur 监听 → 已被移除，不执行
t=2s    poke() 派发 mousemove → ifvisible 重置 600 秒计时
t=2s    keepTstate() 读 <video>.paused === false → Tstate = 1
t=300s  mainplayerOK() 上报 learnTime
t=300s  服务端入队，返回 "进入的队列"
```

一次典型的播放器打回：

```
t=0     cyberplayer 内部调 this.pause()
t=0     n(va) 清定时器
t=0     La.pause() → 被 HTMLMediaElement.prototype.pause 拦截，媒体继续播
t=0     this.setState(PAUSED) → 状态机变 paused
t=120ms scheduleResync → 链第 0 级 setState('playing') → 状态机变回 playing
t=500ms fixState 校验一致性 → 正常
```

## 8. 已知限制

- `cyberplayer.js` 内部直接操作 `<video>`，状态机被置 `paused` 的那一瞬间无法阻止，只能事后拨回
- `pause()` 里的 `n(va)` 会清掉播放器自己的某个定时器，`onTime` 回调会因此停止，影响打点脚本，不影响学习时长
- 页面刷新后 `STATE.enabled` 回到 `false`，需要重新点击启用
- `world: "MAIN"` 需要 Chrome 111+
