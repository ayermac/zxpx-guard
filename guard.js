/* ============================================================
 * ZXPX 播放守护  guard.js  v1.1
 * 运行环境：Chrome/Edge MV3 content script，world = "MAIN"
 *           run_at = "document_start"（必须早于 study.js 执行）
 *
 * v1.1 修复：声音在放、进度条不动（播放器状态机与 <video> 脱节）
 *   - 三段拦截：videoplayer.cypause → playerVideo.pause → video.pause
 *   - 拦截后 120ms 用 playerVideo.play() 重同步状态机
 *   - 500ms 状态一致性守护：video 在播但 playerVideo= paused 时纠正
 *   - 面板新增「启用 / 停止」大按钮、状态诊断、立即修复
 * ============================================================ */
(function () {
  'use strict';
  if (window.__ZXPX_GUARD__) return;
  window.__ZXPX_GUARD__ = true;
  var VERSION = '2.7.0';

  var STATE = {
    enabled: false,
    blockPause: true,
    clickMode: false,
    pokeMs: 2000,
    lastGesture: 0,
    lastPoke: 0,
    blockedPause: 0,
    recovered: 0,
    resynced: 0,
    resyncFailed: 0,
    clickFix: 0,
    pokes: 0,
    lastPauseStack: '',
    burstCount: 0,
    lastUploadResp: '',
    autoNext: true,
    autoNextCount: 0,
    stopGuarded: 0,
    lastAutoNext: 0,
    userPaused: false,
    pausedSince: 0,
    tstateOn: 0,
    align: true,
    aligned: 0,
    alignFail: 0,
    lastAlign: 0,
    startedAt: Date.now()
  };
  window.__ZXPX_STATE__ = STATE;

  /* ---------- 原生引用 ---------- */
  var nativeAdd = EventTarget.prototype.addEventListener;
  var nativeRemove = EventTarget.prototype.removeEventListener;
  var nativePause = HTMLMediaElement.prototype.pause;
  var nativePlay = HTMLMediaElement.prototype.play;

  /* ---------- 1. 冻结 Page Visibility ---------- */
  var FAKE = {
    hidden: false,
    visibilityState: 'visible',
    webkitHidden: false,
    webkitVisibilityState: 'visible',
    mozHidden: false,
    msHidden: false
  };
  Object.keys(FAKE).forEach(function (k) {
    try {
      var desc = Object.getOwnPropertyDescriptor(Document.prototype, k);
      var origGet = desc && desc.get;
      Object.defineProperty(Document.prototype, k, {
        configurable: true,
        get: function () {
          if (STATE.enabled) return FAKE[k];
          return origGet ? origGet.call(this) : undefined;
        }
      });
    } catch (e) {}
  });
  try {
    var origHasFocus = Document.prototype.hasFocus;
    Object.defineProperty(Document.prototype, 'hasFocus', {
      configurable: true, writable: true,
      value: function () {
        if (STATE.enabled) return true;
        return origHasFocus ? origHasFocus.call(this) : true;
      }
    });
  } catch (e) {}

  /* ---------- 2. 丢弃焦点/可见性事件注册 ---------- */
  var WIN_BLOCK = {
    blur: 1, focus: 1, focusin: 1, focusout: 1,
    visibilitychange: 1, webkitvisibilitychange: 1,
    mozvisibilitychange: 1, msvisibilitychange: 1,
    pagehide: 1, freeze: 1, resume: 1
  };
  var DOC_BLOCK = {
    visibilitychange: 1, webkitvisibilitychange: 1,
    mozvisibilitychange: 1, msvisibilitychange: 1,
    freeze: 1, resume: 1
  };

  var deferred = [];

  function isBlockedTarget(target, type) {
    return (target === window && WIN_BLOCK[type]) ||
           (target === document && DOC_BLOCK[type]);
  }

  EventTarget.prototype.addEventListener = function (type, listener, options) {
    if (listener && isBlockedTarget(this, type)) {
      deferred.push({ t: this, type: type, fn: listener, opt: options, off: !!STATE.enabled });
      if (STATE.enabled) return;                 /* 启用中：直接吞掉 */
      return nativeAdd.call(this, type, listener, options);  /* 停止中：放行 */
    }
    return nativeAdd.call(this, type, listener, options);
  };
  EventTarget.prototype.removeEventListener = function (type, listener, options) {
    return nativeRemove.call(this, type, listener, options);
  };

  /* ---------- 3. 拦截 onblur / onfocus 赋值 ---------- */
  var handlerStore = {};

  function syncHandlerProp(key) {
    var parts = key.split(':');
    var target = parts[0] === 'window' ? window : document;
    var type = parts[1].slice(2);
    var fn = handlerStore[key];
    if (!fn) return;
    try {
      if (STATE.enabled) nativeRemove.call(target, type, fn);
      else nativeAdd.call(target, type, fn);
    } catch (e) {}
  }

  function killHandlerProp(target, prop, name) {
    try {
      Object.defineProperty(target, prop, {
        configurable: true,
        get: function () { return handlerStore[name] || null; },
        set: function (v) {
          var prev = handlerStore[name];
          if (prev) {
            try { nativeRemove.call(target, prop.slice(2), prev); } catch (e) {}
          }
          handlerStore[name] = (typeof v === 'function') ? v : null;
          if (handlerStore[name] && !STATE.enabled) {
            try { nativeAdd.call(target, prop.slice(2), handlerStore[name]); } catch (e) {}
          }
        }
      });
    } catch (e) {}
  }

  ['onblur', 'onfocus', 'onpagehide', 'onpageshow',
   'onvisibilitychange', 'onwebkitvisibilitychange'].forEach(function (prop) {
    killHandlerProp(window, prop, 'window:' + prop);
    killHandlerProp(document, prop, 'document:' + prop);
  });

  /* 启用 / 停止时统一回放已登记的监听 */
  function applyEnabled() {
    for (var i = 0; i < deferred.length; i++) {
      var d = deferred[i];
      try {
        if (STATE.enabled && !d.off) {
          nativeRemove.call(d.t, d.type, d.fn, d.opt);
          d.off = true;
        } else if (!STATE.enabled && d.off) {
          nativeAdd.call(d.t, d.type, d.fn, d.opt);
          d.off = false;
        }
      } catch (e) {}
    }
    Object.keys(handlerStore).forEach(syncHandlerProp);
  }

  /* ---------- 4. 手势判定 ---------- */
  function markGesture() { STATE.lastGesture = Date.now(); }
  ['mousedown', 'pointerdown', 'touchstart', 'keydown', 'wheel', 'click']
    .forEach(function (t) { nativeAdd.call(window, t, markGesture, true); });

  function userIsActing() {
    if (navigator.userActivation && navigator.userActivation.isActive) return true;
    return (Date.now() - STATE.lastGesture) < 2500;
  }
  function shouldBlock() {
    if (STATE.userPaused) return false;
    return STATE.enabled && STATE.blockPause && !userIsActing();
  }

  /* ---------- 5. 播放器 API 层拦截 + 状态机强制重同步 ---------- */
  var resyncTimer = null;
  var resyncBusy = false;

  /* 5.0 播放按钮点击：只有在图标显示“播放”时才点，避免误切成暂停 */
  var PLAY_BTN_SELECTORS = [
    '.jw-icon-playback',
    '.jw-display-icon-container .jw-icon',
    '.jw-display-icon-container',
    '.pv-play-btn',
    '.pv-icon-play',
    '.pv-controller-play'
  ];

  function looksLikePlay(el) {
    try {
      var label = (el.getAttribute('aria-label') || '') + ' ' +
                  (el.getAttribute('title') || '') + ' ' +
                  (el.getAttribute('data-title') || '');
      if (/pause/i.test(label)) return false;
      if (/play/i.test(label)) return true;
      var html = (el.outerHTML || '').toLowerCase();
      if (html.indexOf('pause') >= 0) return false;
      if (html.indexOf('play') >= 0) return true;
    } catch (e) {}
    return false;
  }

  function clickPlayButton() {
    var now = Date.now();
    if (now - (STATE.lastClickFix || 0) < 1500) return false;
    for (var i = 0; i < PLAY_BTN_SELECTORS.length; i++) {
      var nodes = document.querySelectorAll(PLAY_BTN_SELECTORS[i]);
      for (var j = 0; j < nodes.length; j++) {
        var n = nodes[j];
        var r = n.getBoundingClientRect();
        if (r.width < 10 || r.height < 10) continue;
        if (!looksLikePlay(n)) continue;
        STATE.lastClickFix = now;
        STATE.clickFix++;
        try { n.click(); return true; } catch (e) {}
      }
    }
    return false;
  }

  /* 5.1 五级重同步，逐级加力，一旦状态回到 playing 就停 */
  var RESYNC_STEPS = [
    function () { /* 直接改播放器状态枚举 —— pause() 里 setState(PAUSED) 的对抗手段 */
      try {
        var pv = window.playerVideo;
        if (pv && typeof pv.setState === 'function') pv.setState('playing');
      } catch (e) {}
    },
    function () { /* jwplayer 标准 API */
      try {
        if (window.jwplayer) {
          var j = window.jwplayer();
          if (j && typeof j.getState === 'function' && j.getState() === 'paused') j.play();
        }
      } catch (e) {}
    },
    function () { /* cyberplayer 实例 */
      try {
        var pv = window.playerVideo;
        if (pv && typeof pv.play === 'function') pv.play();
      } catch (e) {}
    },
    function () { /* 伪造原生 play 事件，纠正播放器内部状态机 */
      try {
        var v = getVideo();
        if (v) {
          v.dispatchEvent(new Event('play', { bubbles: false }));
          v.dispatchEvent(new Event('playing', { bubbles: false }));
        }
      } catch (e) {}
    },
    function () { /* polyv 全局对象 */
      try {
        if (window.polyvObject && typeof window.polyvObject.play === 'function') window.polyvObject.play();
      } catch (e) {}
    },
    function () { /* 强制 seek 触发状态刷新 */
      try {
        var pv2 = window.playerVideo;
        var v = getVideo();
        if (pv2 && typeof pv2.seek === 'function' && v) pv2.seek(v.currentTime + 0.01);
      } catch (e) {}
    },
    function () { /* 点播放按钮 */
      return clickPlayButton();
    },
    function () { /* 最后：点视频画面，jwplayer 画面点击是 toggle */
      try {
        var v2 = getVideo();
        if (!v2) return;
        var r = v2.getBoundingClientRect();
        if (r.width < 20) return;
        var opts = {
          bubbles: true, cancelable: true, view: window, button: 0,
          clientX: r.left + r.width / 2,
          clientY: r.top + r.height / 2
        };
        v2.dispatchEvent(new MouseEvent('click', opts));
      } catch (e) {}
    }
  ];

  function playerState() {
    var pv = window.playerVideo;
    try {
      if (pv && typeof pv.getState === 'function') return pv.getState();
    } catch (e) {}
    try {
      if (window.jwplayer) {
        var j = window.jwplayer();
        if (j && typeof j.getState === 'function') return j.getState();
      }
    } catch (e) {}
    return null;
  }

  var resyncStats = { win: 0, n: 0 };

  function startResyncChain() {
    if (resyncBusy || !STATE.enabled) return;
    var now = Date.now();
    if (now - resyncStats.win > 1000) { resyncStats.win = now; resyncStats.n = 0; }
    resyncStats.n++;
    if (resyncStats.n > 4) return;          /* 每秒最多 4 轮，防抖动 */
    resyncBusy = true;
    var step = 0;
    (function next() {
      if (!STATE.enabled) { resyncBusy = false; return; }
      if (playerState() === 'playing') {
        resyncBusy = false;
        STATE.resynced++;
        return;
      }
      if (step >= RESYNC_STEPS.length) {
        resyncBusy = false;
        STATE.resyncFailed++;
        return;
      }
      try { RESYNC_STEPS[step](); } catch (e) {}
      step++;
      setTimeout(next, 160);
    })();
  }

  function scheduleResync() {
    if (resyncBusy || resyncTimer) return;
    resyncTimer = setTimeout(function () {
      resyncTimer = null;
      startResyncChain();
    }, 120);
  }

  function resyncPlayer() { scheduleResync(); }

  function hookPlayerObjects() {
    /* 5.2 videoplayer.cypause —— study.js 的暂停总入口（源头断流） */
    try {
      var vp = window.videoplayer;
      if (vp && typeof vp.cypause === 'function' && !vp.__zxpCyWrapped) {
        var origCy = vp.cypause;
        Object.defineProperty(vp, 'cypause', {
          configurable: true,
          writable: true,
          value: function () {
            if (shouldBlock()) {
              STATE.blockedPause++;
              scheduleResync();
              return;
            }
            return origCy.apply(this, arguments);
          }
        });
        vp.__zxpCyWrapped = true;
      }
    } catch (e) { /* 属性只读：退到底层拦截 */ }

    /* 5.3 playerVideo.pause —— 保利威播放器实例 */
    try {
      var pv = window.playerVideo;
      if (pv && typeof pv.pause === 'function' && !pv.__zxpPauseWrapped) {
        var origPause = pv.pause;
        pv.__zxpOrigPause = origPause;
        Object.defineProperty(pv, 'pause', {
          configurable: true,
          writable: true,
          value: function () {
            if (shouldBlock()) {
              STATE.blockedPause++;
              scheduleResync();
              return;
            }
            return origPause.apply(this, arguments);
          }
        });
        pv.__zxpPauseWrapped = true;
      }
    } catch (e) { /* 实例被冻结：交给底层 */ }
  }

  /* 5.4 底层 video.pause —— 最后一道，拦完只调度，绝不在这里直接 play */
  var burst = { win: 0, n: 0, muteUntil: 0 };

  HTMLMediaElement.prototype.pause = function () {
    if (shouldBlock()) {
      var now = Date.now();
      /* 高频抖动静默期：只吞掉，不做任何副作用（防止 play↔pause 死循环） */
      if (now < burst.muteUntil) return;
      if (now - burst.win > 1000) { burst.win = now; burst.n = 0; }
      burst.n++;
      if (burst.n > 25) {
        burst.muteUntil = now + 2000;
        STATE.burstCount++;
        return;
      }
      STATE.blockedPause++;
      try {
        var stk = new Error().stack || '';
        var frames = stk.split('\n').filter(function (l) {
          return l.indexOf('chrome-extension://') < 0 && l.indexOf('ZXPX') < 0;
        });
        STATE.lastPauseStack = frames.slice(1, 4).join(' <- ').slice(0, 240);
      } catch (e) {}
      try { window.Tstate = 1; } catch (e) {}
      scheduleResync();
      return;
    }
    return nativePause.apply(this, arguments);
  };

  /* ---------- 5.6 上报响应钩子：纠正 [object Object] 的 studyDetailsId ---------- */
  function deepFindId(o, depth) {
    if (!o || (depth || 0) > 3) return '';
    if (typeof o === 'string') {
      return (o.length > 8 && (o.indexOf('-') > 0 || o.length > 20)) ? o : '';
    }
    if (Array.isArray(o)) {
      for (var i = 0; i < o.length; i++) {
        var r0 = deepFindId(o[i], (depth || 0) + 1);
        if (r0) return r0;
      }
      return '';
    }
    if (typeof o === 'object') {
      var keys = ['id', 'studyDetailsId', 'study_details_id', 'studyDetailsID', 'sdid'];
      for (var k = 0; k < keys.length; k++) {
        var v0 = o[keys[k]];
        if (typeof v0 === 'string' && v0.length > 8) return v0;
      }
      for (var kk in o) {
        if (!Object.prototype.hasOwnProperty.call(o, kk)) continue;
        if (/course|user|org|arrange|csid|chapter/i.test(kk)) continue;
        var r1 = deepFindId(o[kk], (depth || 0) + 1);
        if (r1) return r1;
      }
    }
    return '';
  }

  /* 主动查询学习记录，拿真实 studyDetailsId */
  function fetchDetailsId() {
    var jq = window.jQuery;
    if (!jq) return;
    var courseEl = document.getElementById('course_id');
    var arrEl = document.getElementById('arrangeId');
    var courseId = courseEl ? courseEl.value : '';
    var arrangeId = arrEl ? arrEl.value : '';
    if (!arrangeId && typeof window.QueryString === 'function') {
      arrangeId = window.QueryString('arrangeId') || '';
    }
    var user = window.loginUserJson || {};
    if (!courseId || !arrangeId || !user.user_ID) return;
    var baseUrl = window.allurl || 'https://zxpxapi.mr.mct.gov.cn/fast';
    jq.ajax({
      url: baseUrl + '/course/findCourseStudyRecord',
      type: 'POST',
      dataType: 'json',
      data: { courseId: courseId, arrangeId: arrangeId, userId: user.user_ID },
      beforeSend: function (xhr) {
        try {
          if (typeof window.QueryString === 'function') {
            var tk = window.QueryString('token');
            if (tk) xhr.setRequestHeader('X-Session-Token', tk);
          }
        } catch (e) {}
      },
      success: function (r) {
        var d0 = r && r.data;
        if (d0 && typeof d0.learning_progress === 'string') {
          STATE.serverProgress = d0.learning_progress;
        }
        var id = deepFindId(d0, 0);
        if (!id) { renderPanel(); return; }
        var el = document.getElementById('id');
        if (el) el.value = id;
        STATE.lastGoodId = id;
        STATE.idFixed = (STATE.idFixed || 0) + 1;
        STATE.idSource = '查询';
        renderPanel();
      }
    });
  }

  function adoptExistingId() {
    if (STATE.lastGoodId) return;
    var el = document.getElementById('id');
    if (!el) return;
    var val = el.value;
    if (val && val !== '[object Object]' && val.length > 8) {
      STATE.lastGoodId = val;
      STATE.idSource = '页面';
    }
  }

  function hookAjax() {
    var jq = window.jQuery;
    if (!jq || jq.__zxpAjaxHooked) return;
    jq.__zxpAjaxHooked = true;
    jq(document).on('ajaxComplete', function (evt, xhr, settings) {
      try {
        var url = (settings && settings.url) || '';
        if (url.indexOf('Uploadprogress') < 0) return;
        var text = xhr.responseText || '';
        STATE.lastUploadResp = text.slice(0, 260);

        var resp = null;
        try { resp = JSON.parse(text); } catch (e) {}
        var idv = resp && (resp.data || resp.id || resp.studyDetailsId);
        if (idv && typeof idv === 'object') idv = idv.id || idv.data || '';
        if (typeof idv !== 'string' || idv.length < 8) idv = '';

        var el = document.getElementById('id');
        if (!el) return;
        if (idv) {
          el.value = idv;
          STATE.lastGoodId = idv;
          STATE.idFixed = (STATE.idFixed || 0) + 1;
          STATE.idSource = '响应';
        } else if (el.value === '[object Object]' || !el.value) {
          /* 页面 success 回调刚把对象塞进来变成 "[object Object]"，恢复缓存值 */
          if (STATE.lastGoodId) {
            el.value = STATE.lastGoodId;
            STATE.idSource = '缓存';
          } else {
            fetchDetailsId();
          }
        }
      } catch (e) {}
    });
  }

  /* ---------- 5.6.5 挡住误报的“您已经学完了所有课程” ---------- */
  function hookStopHandler() {
    if (window.__zxpStopWrapped) return;
    if (typeof window.mainplayerStop !== 'function') return;
    var orig = window.mainplayerStop;
    window.mainplayerStop = function () {
      if (STATE.enabled) {
        var cm = window.courseMemoryObj;
        var need = (cm && cm.cstime) ? cm.cstime * 60 : 0;
        var have = (cm && typeof cm.learnTime === 'number') ? cm.learnTime : 0;
        /* 本节没学满就不是“全部学完”，直接静默 */
        if (need && have < need - 3) {
          STATE.stopGuarded++;
          renderPanel();
          return;
        }
      }
      return orig.apply(this, arguments);
    };
    window.__zxpStopWrapped = true;
  }

  /* ---------- 5.7 自动点“播放完成，自动播放下一节” ---------- */
  function autoNextDialog() {
    if (!STATE.enabled || !STATE.autoNext) return;
    var dlg = document.querySelector('.show');
    if (!dlg) return;
    var visible = dlg.offsetParent !== null ||
                  (dlg.getBoundingClientRect().width > 0);
    if (!visible) return;

    var body = dlg.querySelector('.tishineirong') || dlg;
    var txt = body.textContent || '';
    if (txt.indexOf('自动播放下一节') < 0 && txt.indexOf('播放完成') < 0) return;

    var btn = dlg.querySelector('#btn-sure');
    if (!btn) return;
    var r = btn.getBoundingClientRect();
    if (r.width < 5) return;
    if (Date.now() - (STATE.lastAutoNext || 0) < 3000) return;

    STATE.lastAutoNext = Date.now();
    STATE.autoNextCount++;
    try { btn.click(); } catch (e) {}
    renderPanel();
  }

  /* ---------- 6. 活动事件注入 ---------- */
  function poke() {
    if (!STATE.enabled) return;
    var now = Date.now();
    if (now - STATE.lastPoke < 500) return;
    STATE.lastPoke = now;
    STATE.pokes++;
    var x = 30 + Math.floor(Math.random() * 300);
    var y = 30 + Math.floor(Math.random() * 200);
    try {
      document.dispatchEvent(new MouseEvent('mousemove', {
        bubbles: true, cancelable: true, view: window,
        clientX: x, clientY: y, screenX: x, screenY: y
      }));
      window.dispatchEvent(new MouseEvent('mousemove', {
        bubbles: true, cancelable: true, view: window,
        clientX: x, clientY: y, screenX: x, screenY: y
      }));
      document.dispatchEvent(new KeyboardEvent('keyup', {
        bubbles: true, cancelable: true, key: 'Shift', code: 'ShiftLeft'
      }));
      window.dispatchEvent(new Event('scroll'));
    } catch (e) {}

    try {
      if (window.ifvisible) {
        if (typeof ifvisible.wakeup === 'function') ifvisible.wakeup();
        if (typeof ifvisible.focus === 'function') ifvisible.focus();
      }
      window.Tstate = 1;
    } catch (e) {}
  }

  /* ---------- 6.5 Tstate 看护：学习时长必须跟着 <video> 走 ---------- */
  /* study.js:1426  if (Tstate == 1) learnTime += 1;  —— 唯一的开关 */
  var videoEventsBound = false;

  function bindVideoEvents() {
    if (videoEventsBound) return;
    videoEventsBound = true;
    /* 用户主动暂停 → 记下来，守护不再拉回、不再计时 */
    nativeAdd.call(document, 'pause', function (e) {
      if (e.target && e.target.tagName === 'VIDEO' && userIsActing()) {
        STATE.userPaused = true;
      }
    }, true);
    /* 用户主动播放 → 解除 */
    nativeAdd.call(document, 'play', function (e) {
      if (e.target && e.target.tagName === 'VIDEO') {
        STATE.userPaused = false;
        STATE.pausedSince = 0;
      }
    }, true);
  }

  /* study.js:2063  Ckpause 会把 Tstate 清零，直接换掉 */
  function overrideTstateHandlers() {
    try {
      var tp = window.top || window;
      if (typeof tp.Ckpause !== 'function') return;
      if (!STATE.enabled) {
        if (tp.__zxpOrigCkpause) { tp.Ckpause = tp.__zxpOrigCkpause; tp.__zxpWrappedFn = null; }
        return;
      }
      if (tp.__zxpWrappedFn && tp.Ckpause === tp.__zxpWrappedFn) return;
      var orig = tp.Ckpause;
      tp.__zxpOrigCkpause = orig;
      var wrapped = function () {
        if (STATE.enabled && !STATE.userPaused) {
          try { window.Tstate = 1; } catch (e) {}
          return;
        }
        return orig.apply(this, arguments);
      };
      tp.__zxpWrappedFn = wrapped;
      tp.Ckpause = wrapped;
    } catch (e) {}
  }

  /* learnTime 远超 currentTime 时把画面拉回断点，避免时长虚高 */
  function alignProgress() {
    if (!STATE.enabled || !STATE.align || STATE.userPaused) return;
    var v = getVideo();
    if (!v || v.paused || v.ended) return;
    var cm = window.courseMemoryObj;
    if (!cm || typeof cm.learnTime !== 'number') return;

    var diff = cm.learnTime - v.currentTime;
    if (diff < 20) return;
    if (cm.cstime && cm.learnTime >= cm.cstime * 60 - 5) return;
    if (Date.now() - (STATE.lastAlign || 0) < 8000) return;

    STATE.lastAlign = Date.now();
    var dur = isFinite(v.duration) && v.duration > 0 ? v.duration : cm.learnTime;
    var target = Math.min(cm.learnTime, dur - 1);

    /* 直接改 <video>.currentTime —— playerVideo.seek() 在状态机 paused 时不生效 */
    var before = v.currentTime;
    try {
      v.currentTime = target;
    } catch (e) {}

    setTimeout(function () {
      var moved = Math.abs(v.currentTime - before) > 1;
      if (moved) {
        STATE.aligned++;
      } else {
        STATE.alignFail++;
        STATE.lastAlign = Date.now() + 20000;   /* 失败拉长冷却，避免死循环 */
      }
      try {
        if (window.playerVideo && typeof window.playerVideo.seek === 'function') {
          window.playerVideo.seek(v.currentTime);
        }
      } catch (e) {}
    }, 250);
  }

  function keepTstate() {
    if (!STATE.enabled) return;
    var v = getVideo();
    if (!v) return;
    alignProgress();

    if (v.ended) {
      window.Tstate = 0;
      STATE.pausedSince = 0;
      STATE.tstateOn = 0;
      return;
    }
    if (!v.paused) {
      window.Tstate = 1;
      STATE.pausedSince = 0;
      STATE.tstateOn = 1;
      return;
    }
    /* video 真的暂停了 */
    if (STATE.userPaused) {
      window.Tstate = 0;
      STATE.tstateOn = 0;
      return;
    }
    if (!STATE.pausedSince) STATE.pausedSince = Date.now();
    var gap = Date.now() - STATE.pausedSince;
    /* 自动恢复留 3 秒缓冲，超过就不虚增时长 */
    window.Tstate = gap < 3000 ? 1 : 0;
    STATE.tstateOn = gap < 3000 ? 1 : 0;
  }

  /* ---------- 7. 状态一致性守护（核心修复） ---------- */
  function getVideo() {
    var list = document.querySelectorAll('video');
    for (var i = 0; i < list.length; i++) {
      if (list[i].currentTime > 0 || !list[i].paused) return list[i];
    }
    return list[0] || null;
  }

  var lastCT = 0, stallCount = 0;

  function playerPauseRaw() {
    var pv = window.playerVideo;
    if (!pv) return;
    try {
      if (typeof pv.__zxpOrigPause === 'function') pv.__zxpOrigPause.call(pv);
      else if (typeof pv.pause === 'function') pv.pause();
    } catch (e) {}
  }

  function fixState(force) {
    if (!STATE.enabled) return;
    if (STATE.userPaused) return;
    if (!force && userIsActing()) return;

    var v = getVideo();
    var st = playerState();

    if (v && !v.paused && st === 'paused') {
      /* 声音在走，播放器以为自己暂停 → 状态机拉回 playing */
      resyncPlayer();
      STATE.recovered++;
      return;
    }

    if (v && v.paused && !v.ended && v.readyState >= 2) {
      if (st === 'playing') {
        /* 播放器以为在播、video 停了 → 硬重置播放器状态机 */
        playerPauseRaw();
        setTimeout(function () {
          try { window.playerVideo.play(); } catch (e) {}
        }, 80);
      } else {
        try {
          var pr = nativePlay.call(v);
          if (pr && pr.catch) pr.catch(function () {});
        } catch (e) {}
        resyncPlayer();
      }
      STATE.recovered++;
      return;
    }

    /* paused 超过 5 秒且不是用户暂停 → 强拉，不管 readyState */
    if (v && v.paused && !v.ended && STATE.pausedSince &&
        Date.now() - STATE.pausedSince > 5000) {
      try {
        var pr2 = nativePlay.call(v);
        if (pr2 && pr2.catch) pr2.catch(function () {});
      } catch (e) {}
      STATE.pausedSince = 0;
      STATE.recovered++;
    }

    /* 视频显示 playing 但 currentTime 连续 3 次不前进 → 强制 seek 半个像素位刷新 */
    if (v && !v.paused) {
      if (Math.abs(v.currentTime - lastCT) < 0.001) {
        stallCount++;
        if (stallCount >= 3) {
          try { v.currentTime = v.currentTime + 0.05; } catch (e) {}
          stallCount = 0;
          STATE.recovered++;
        }
      } else {
        stallCount = 0;
      }
      lastCT = v.currentTime;
    }
  }

  /* ---------- 7.5 硬修复：面板按钮专用，不管链的中间状态 ---------- */
  function hardRepair() {
    if (!STATE.enabled) return '已停止';
    if (STATE.userPaused) return '用户暂停中';

    STATE.lastAlign = 0;
    STATE.lastClickFix = 0;
    resyncBusy = false;
    if (resyncTimer) { clearTimeout(resyncTimer); resyncTimer = null; }

    fixState(true);

    setTimeout(function () {
      if (playerState() !== 'playing') clickPlayButton();
    }, 400);

    setTimeout(function () {
      if (playerState() !== 'playing') {
        try { if (window.playerVideo) window.playerVideo.play(); } catch (e) {}
      }
      var v = getVideo();
      if (v && v.paused && !v.ended) {
        try { var pr = nativePlay.call(v); if (pr && pr.catch) pr.catch(function () {}); } catch (e) {}
      }
      renderPanel();
    }, 1000);

    return '已触发';
  }

  /* ---------- 8. 可选合成点击 ---------- */
  function syntheticClick() {
    if (!STATE.enabled || !STATE.clickMode) return;
    var v = getVideo();
    if (!v) return;
    var r = v.getBoundingClientRect();
    if (r.width < 20) return;
    var opts = {
      bubbles: true, cancelable: true, view: window, button: 0,
      clientX: r.left + r.width / 2, clientY: r.top + r.height / 2
    };
    try { v.dispatchEvent(new MouseEvent('click', opts)); } catch (e) {}
  }

  /* ---------- 9. 控制面板 ---------- */
  var uiBall = null, uiPanel = null;

  function el(tag, css, html) {
    var n = document.createElement(tag);
    if (css) n.style.cssText = css;
    if (html != null) n.innerHTML = html;
    return n;
  }

  function buildUI() {
    if (!document.body || document.getElementById('zxp-guard-ball')) return;

    uiBall = el('div', [
      'position:fixed', 'left:18px', 'bottom:18px', 'width:46px', 'height:46px',
      'border-radius:50%', 'background:linear-gradient(145deg,#2563eb,#1e3a8a)',
      'color:#fff', 'font-size:22px', 'line-height:46px', 'text-align:center',
      'cursor:pointer', 'z-index:2147483647', 'user-select:none',
      'box-shadow:0 4px 16px rgba(0,0,0,.35)', 'opacity:.6'
    ].join(';'), '🛡');
    uiBall.id = 'zxp-guard-ball';
    uiBall.title = 'ZXPX 播放守护｜单击：启用/停止　双击：设置';

    var clickTimer = null;
    uiBall.addEventListener('click', function (e) {
      e.stopPropagation();
      clearTimeout(clickTimer);
      clickTimer = setTimeout(function () { toggleEnabled(); }, 260);
    });
    uiBall.addEventListener('dblclick', function (e) {
      e.stopPropagation();
      clearTimeout(clickTimer);
      togglePanel();
    });
    uiBall.onmouseenter = function () { uiBall.style.opacity = '1'; };
    uiBall.onmouseleave = function () { uiBall.style.opacity = STATE.enabled ? '.9' : '.75'; };
    document.body.appendChild(uiBall);

    uiPanel = el('div', [
      'position:fixed', 'left:18px', 'bottom:74px', 'width:304px',
      'background:#0f172a', 'color:#e2e8f0', 'border-radius:12px',
      'padding:14px 16px', 'font:13px/1.65 -apple-system,"Microsoft YaHei",sans-serif',
      'z-index:2147483647', 'display:none', 'box-shadow:0 12px 36px rgba(0,0,0,.55)',
      'user-select:text', 'border:1px solid #1e293b',
      'max-height:78vh', 'overflow-y:auto', 'overflow-x:hidden'
    ].join(';'));

    uiPanel.innerHTML = [
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">',
      '  <b style="font-size:14px">ZXPX 播放守护 v' + VERSION + '</b>',
      '  <span id="zxp-x" style="cursor:pointer;color:#94a3b8;font-size:16px">✕</span>',
      '</div>',

      '<button id="zxp-toggle" style="width:100%;padding:11px;border:0;border-radius:8px;',
      'font-size:15px;font-weight:600;cursor:pointer;color:#fff;transition:.15s"></button>',
      '<div style="font-size:11px;color:#64748b;margin-top:6px">默认停止，点上方按钮才生效</div>',

      '<div id="zxp-brief" style="margin-top:10px;padding:8px 10px;background:#1e293b;',
      'border-radius:8px;font-size:13px;color:#e2e8f0"></div>',

      '<div style="display:flex;gap:6px;margin-top:10px">',
      '  <button id="zxp-fix" style="flex:1;background:#0ea5e9;color:#fff;border:0;',
      'border-radius:6px;padding:7px 4px;cursor:pointer;font-size:12px">修复播放</button>',
      '  <button id="zxp-upload" style="flex:1;background:#7c3aed;color:#fff;border:0;',
      'border-radius:6px;padding:7px 4px;cursor:pointer;font-size:12px">上传记录</button>',
      '  <button id="zxp-more" style="background:#334155;color:#e2e8f0;border:0;',
      'border-radius:6px;padding:7px 10px;cursor:pointer;font-size:12px">详情 ▾</button>',
      '</div>',

      '<div id="zxp-detail" style="display:none">',
      '  <div id="zxp-diag" style="margin-top:10px;padding:8px 10px;background:#1e293b;',
      '  border-radius:8px;font:11px/1.7 ui-monospace,Consolas,monospace;color:#cbd5e1;',
      '  word-break:break-all;overflow-wrap:anywhere;white-space:pre-wrap"></div>',
      '  <div id="zxp-count" style="margin-top:6px;font-size:11px;color:#94a3b8"></div>',
      '  <hr style="border:0;border-top:1px solid #334155;margin:8px 0">',
      '  <label style="display:block;cursor:pointer;font-size:12px">',
      '    <input type="checkbox" id="zxp-cb-block" checked> 拦截自动暂停</label>',
      '  <label style="display:block;cursor:pointer;font-size:12px;margin-top:4px">',
      '    <input type="checkbox" id="zxp-cb-align" checked> 进度对齐</label>',
      '  <label style="display:block;cursor:pointer;font-size:12px;margin-top:4px">',
      '    <input type="checkbox" id="zxp-cb-next" checked> 自动下一节（点“确认”）</label>',
      '  <label style="display:block;cursor:pointer;font-size:12px;margin-top:4px">',
      '    <input type="checkbox" id="zxp-cb-click"> 附加合成点击</label>',
      '  <div style="margin-top:6px;font-size:12px">注入间隔 ',
      '    <input type="number" id="zxp-poke" value="2" min="2" max="120" style="width:46px;',
      '  background:#1e293b;border:1px solid #334155;color:#e2e8f0;border-radius:4px;padding:1px 4px"> 秒',
      '  </div>',
      '</div>'
    ].join('');

    document.body.appendChild(uiPanel);

    uiPanel.querySelector('#zxp-toggle').addEventListener('click', toggleEnabled);
    uiPanel.querySelector('#zxp-x').addEventListener('click', togglePanel);
    uiPanel.querySelector('#zxp-more').addEventListener('click', function () {
      var d = uiPanel.querySelector('#zxp-detail');
      var open = d.style.display === 'none';
      d.style.display = open ? 'block' : 'none';
      this.textContent = open ? '收起 ▴' : '详情 ▾';
      renderPanel();
    });
    uiPanel.querySelector('#zxp-fix').addEventListener('click', function () {
      STATE.lastRepair = hardRepair() + ' ' + new Date().toLocaleTimeString();
      renderPanel();
    });
    uiPanel.querySelector('#zxp-upload').addEventListener('click', function () {
      try {
        if (typeof window.mainplayerOK === 'function') {
          window.mainplayerOK();
          STATE.lastUpload = '手动 ' + new Date().toLocaleTimeString();
          setTimeout(fetchDetailsId, 2000);
        } else {
          STATE.lastUpload = 'mainplayerOK 不存在';
        }
      } catch (e) { STATE.lastUpload = '异常: ' + e.message; }
      renderPanel();
    });
    uiPanel.querySelector('#zxp-cb-block').addEventListener('change', function (e) {
      STATE.blockPause = e.target.checked;
    });
    uiPanel.querySelector('#zxp-cb-click').addEventListener('change', function (e) {
      STATE.clickMode = e.target.checked;
    });
    uiPanel.querySelector('#zxp-cb-align').addEventListener('change', function (e) {
      STATE.align = e.target.checked;
    });
    uiPanel.querySelector('#zxp-cb-next').addEventListener('change', function (e) {
      STATE.autoNext = e.target.checked;
    });
    uiPanel.querySelector('#zxp-poke').addEventListener('change', function (e) {
      var n = parseInt(e.target.value, 10);
      if (n >= 2 && n <= 120) { STATE.pokeMs = n * 1000; restartTimers(); }
    });

    renderBall();
    renderPanel();
    showTip();
  }

  function showTip() {
    if (!uiBall || STATE.enabled || !document.body) return;
    var tip = document.createElement('div');
    tip.textContent = '点击启用播放守护';
    tip.style.cssText = [
      'position:fixed', 'left:72px', 'bottom:24px',
      'background:#0f172a', 'color:#e2e8f0',
      'font:12px/1 -apple-system,"Microsoft YaHei",sans-serif',
      'padding:8px 12px', 'border-radius:6px', 'z-index:2147483647',
      'box-shadow:0 4px 16px rgba(0,0,0,.4)',
      'opacity:0', 'transition:opacity .3s', 'pointer-events:none'
    ].join(';');
    document.body.appendChild(tip);
    setTimeout(function () { tip.style.opacity = '1'; }, 60);
    setTimeout(function () {
      tip.style.opacity = '0';
      setTimeout(function () { if (tip.parentNode) tip.parentNode.removeChild(tip); }, 320);
    }, 6000);
  }

  function toggleEnabled() {
    STATE.enabled = !STATE.enabled;
    STATE.userPaused = false;
    STATE.pausedSince = 0;
    applyEnabled();
    if (STATE.enabled) {
      /* 启用的那一瞬间立刻补一刀，不等定时器 */
      bindVideoEvents();
      overrideTstateHandlers();
      hookPlayerObjects();
      keepTstate();
      poke();
      fixState(true);
    }
    if (!STATE.enabled) {
      /* 停止时把播放器与 video 状态对齐，避免留下脱节的界面 */
      try {
        var v = getVideo();
        var pv = window.playerVideo;
        if (v && pv && typeof pv.getState === 'function') {
          if (pv.getState() === 'paused' && !v.paused) pv.play();
        }
      } catch (e) {}
    }
    renderBall();
    renderPanel();
  }

  function renderBall() {
    if (!uiBall) return;
    if (STATE.enabled) {
      uiBall.textContent = '🛡';
      uiBall.style.background = 'linear-gradient(145deg,#22c55e,#15803d)';
      uiBall.style.boxShadow = '0 0 0 3px rgba(34,197,94,.55), 0 4px 16px rgba(0,0,0,.35)';
      uiBall.style.opacity = '1';
      uiBall.title = 'ZXPX 播放守护：运行中｜单击停止　双击设置';
    } else {
      uiBall.textContent = '⏸';
      uiBall.style.background = 'linear-gradient(145deg,#ef4444,#991b1b)';
      uiBall.style.boxShadow = '0 0 0 3px rgba(239,68,68,.45), 0 4px 16px rgba(0,0,0,.35)';
      uiBall.style.opacity = '.75';
      uiBall.title = 'ZXPX 播放守护：已停止｜单击启用　双击设置';
    }
  }

  function renderPanel() {
    if (!uiPanel) return;
    var btn = uiPanel.querySelector('#zxp-toggle');
    if (!btn) return;

    btn.textContent = STATE.enabled ? '● 守护中　点击停止' : '○ 已停止　点击启用';
    btn.style.background = STATE.enabled
      ? 'linear-gradient(145deg,#16a34a,#15803d)'
      : 'linear-gradient(145deg,#dc2626,#b91c1c)';

    var v = getVideo();
    var st = playerState() || '未知';
    var vs = v ? (v.paused ? 'paused' : 'playing') : '无 <video>';
    var inconsistent = (v && !v.paused && st === 'paused') || (v && v.paused && st === 'playing');
    var cm = window.courseMemoryObj || {};
    var lt = (typeof cm.learnTime === 'number') ? cm.learnTime : null;
    /* 平台 CSTIME 只精确到分钟（41），真实长度取 video.duration（2484s = 41:24） */
    var targetSec = cm.cstime ? cm.cstime * 60 : null;
    var durSec = (v && isFinite(v.duration) && v.duration > 0) ? Math.round(v.duration) : null;
    var totalSec = durSec || targetSec;
    var diffSec = (durSec && targetSec) ? Math.abs(durSec - targetSec) : 0;
    var brief = uiPanel.querySelector('#zxp-brief');
    if (brief) {
      if (!STATE.enabled) {
        brief.innerHTML = '<span style="color:#f87171">⏸ 已停止</span>　点上方按钮启用';
      } else if (STATE.userPaused) {
        brief.innerHTML = '<span style="color:#fbbf24">⏸ 你已暂停</span>　计时已停，点播放继续';
      } else if (v && !v.paused) {
        brief.innerHTML = '<span style="color:#4ade80">● 计时中</span>　学习 ' +
          (lt === null ? '--' : fmt(lt)) + (totalSec ? ' / ' + fmt(totalSec) : '') +
          (totalSec && lt !== null ? '　' + (lt / totalSec * 100).toFixed(1) + '%' : '');
      } else {
        brief.innerHTML = '<span style="color:#fbbf24">● 缓冲中</span>　计时继续，正在拉回播放';
      }
    }

    var diag = uiPanel.querySelector('#zxp-diag');
    if (diag) {
      diag.innerHTML = [
        'video     : ' + vs + (v ? '　' + fmt(v.currentTime) + ' / ' + fmt(v.duration) : ''),
        'playerVideo: ' + st,
        '一致性    : ' + (inconsistent
          ? '<span style="color:#f87171">脱节</span>'
          : '<span style="color:#4ade80">正常</span>') +
          '　Tstate: ' + (STATE.tstateOn ? '<span style="color:#4ade80">1</span>' : '<span style="color:#f87171">0</span>'),
        '学习时长  : ' + (lt === null ? '--' : fmt(lt)) +
          (totalSec ? ' / ' + fmt(totalSec) : '') +
          (totalSec && lt !== null ? '　' + Math.min(100, lt / totalSec * 100).toFixed(1) + '%' : '') +
          (diffSec > 5 ? '　完成线 ' + fmt(targetSec) : ''),
        'video 数量 : ' + document.querySelectorAll('video').length +
          '　对齐: ' + STATE.aligned + (STATE.alignFail ? '／失败 ' + STATE.alignFail : ''),
        '上报       : id=' + (document.getElementById('id') && document.getElementById('id').value || '空') +
          (STATE.idSource ? '(' + STATE.idSource + ')' : '') +
          '　list=' + ((window.courseMemory && courseMemory.list) ? courseMemory.list.length : 0) +
          (STATE.lastUpload ? '　' + STATE.lastUpload : '') +
          (STATE.serverProgress ? '　服务端 ' + STATE.serverProgress : '') +
          (STATE.lastRepair ? '　修复:' + STATE.lastRepair : '') +
          (STATE.lastUploadResp
            ? '<br><span style="color:#94a3b8">响应: ' + STATE.lastUploadResp.slice(0, 150) + '</span>'
            : ''),
        STATE.userPaused ? '<span style="color:#fbbf24">用户暂停中（守护不介入）</span>' : '',
        STATE.lastPauseStack
          ? '<span style="color:#fbbf24">暂停来源: ' +
            STATE.lastPauseStack
              .replace(/https?:\/\/[^\s)]*\/([^\/\s)]+\.js):(\d+):(\d+)/g, '$1:$2:$3')
              .replace(/https?:\/\/[^\s)]*/g, '[url]')
              .slice(0, 120) +
            '</span>'
          : ''
      ].filter(Boolean).join('<br>');
    }

    var c = uiPanel.querySelector('#zxp-count');
    if (c) {
      c.innerHTML = '阻止暂停 ' + STATE.blockedPause +
        '｜同步 ' + STATE.resynced +
        '｜按钮修复 ' + STATE.clickFix +
        '｜拉回 ' + STATE.recovered +
        (STATE.autoNextCount ? '｜自动下一节 ' + STATE.autoNextCount : '') +
        (STATE.stopGuarded ? '｜拦误报 ' + STATE.stopGuarded : '') +
        (STATE.burstCount ? '｜熔断 ' + STATE.burstCount : '') +
        '｜对齐 ' + STATE.aligned +
        '｜注入 ' + STATE.pokes +
        (STATE.resyncFailed ? '<br><span style="color:#f87171">修复失败 ' + STATE.resyncFailed + ' 次</span>' : '');
    }
  }

  function fmt(s) {
    if (!isFinite(s)) return '--:--';
    s = Math.floor(s);
    var m = Math.floor(s / 60), r = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  function togglePanel() {
    if (!uiPanel) return;
    var open = uiPanel.style.display === 'none';
    uiPanel.style.display = open ? 'block' : 'none';
    if (open) renderPanel();
  }

  /* ---------- 10. 定时器 ---------- */
  var tPoke = null, tGuard = null, tClick = null, tUI = null;

  function restartTimers() {
    clearInterval(tPoke); clearInterval(tGuard); clearInterval(tClick); clearInterval(tUI);
    tPoke = setInterval(poke, STATE.pokeMs);
    tGuard = setInterval(function () {
      bindVideoEvents();
      hookStopHandler();
      autoNextDialog();
      hookAjax();
      adoptExistingId();
      var repairEl = document.getElementById('id');
      if (repairEl && STATE.lastGoodId &&
          (repairEl.value === '[object Object]' || !repairEl.value)) {
        repairEl.value = STATE.lastGoodId;
        STATE.idSource = '缓存';
      }
      if (STATE.enabled && Date.now() - (STATE.lastIdFetch || 0) > 60000) {
        var idEl = document.getElementById('id');
        if (idEl && !idEl.value) {
          STATE.lastIdFetch = Date.now();
          fetchDetailsId();
        }
      }
      hookPlayerObjects();
      overrideTstateHandlers();
      keepTstate();
      fixState(false);
    }, 500);
    tClick = setInterval(syntheticClick, 15000);
    tUI = setInterval(function () {
      if (uiPanel && uiPanel.style.display !== 'none') renderPanel();
    }, 1000);
    renderPanel();
  }

  function boot() {
    adoptExistingId();
    bindVideoEvents();
    overrideTstateHandlers();
    hookPlayerObjects();
    keepTstate();
    poke();
    fixState(true);
    restartTimers();
    buildUI();
  }

  if (document.readyState === 'loading') {
    nativeAdd.call(document, 'DOMContentLoaded', boot, { once: true });
    setTimeout(boot, 1500);
  } else {
    boot();
  }

  /* ---------- 11. 外部 API ---------- */
  window.__ZXPX_GUARD = {
    version: VERSION,
    state: STATE,
    poke: poke,
    recover: fixState,
    fix: function () { fixState(true); },
    hook: hookPlayerObjects,
    on: function () {
      if (!STATE.enabled) toggleEnabled();
    },
    off: function () {
      if (STATE.enabled) toggleEnabled();
    },
    set: function (obj) {
      Object.keys(obj || {}).forEach(function (k) { if (k in STATE) STATE[k] = obj[k]; });
      restartTimers();
      renderBall();
      renderPanel();
    }
  };

  console.log('%c[ZXPX-GUARD] v' + VERSION + ' 已注入（document_start / MAIN world）',
    'color:#2563eb;font-weight:bold');
})();
