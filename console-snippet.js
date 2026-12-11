/* ============================================================
 * ZXPX 播放守护 —— 控制台速用版 v2
 * 用法：打开播放页 → F12 → Console → 整段粘贴 → 回车
 * 三件事：鼠标事件注入 + Tstate 看护（学习时长）+ 暂停自动点击
 * ============================================================ */
(function () {
  if (window.__ZXPX_CONSOLE_GUARD__) { console.log('已启用，__G 看状态'); return; }
  window.__ZXPX_CONSOLE_GUARD__ = true;

  var G = { enabled: true, pokes: 0, clicks: 0, tstate: 1, userPaused: false };
  window.__G = G;

  /* 1) 伪造可见性，摘掉窗口焦点处理器 */
  try { window.onblur = null; window.onfocus = null; } catch (e) {}
  ['hidden', 'webkitHidden', 'mozHidden', 'msHidden'].forEach(function (k) {
    try { Object.defineProperty(document, k, { configurable: true, get: function () { return false; } }); } catch (e) {}
  });
  ['visibilityState', 'webkitVisibilityState'].forEach(function (k) {
    try { Object.defineProperty(document, k, { configurable: true, get: function () { return 'visible'; } }); } catch (e) {}
  });
  try { document.hasFocus = function () { return true; }; } catch (e) {}

  /* 2) Ckpause 会把 Tstate 清零，换掉 */
  try {
    if (typeof window.Ckpause === 'function') {
      window.Ckpause = function () { window.Tstate = 1; };
    }
  } catch (e) {}

  /* 3) 用户主动暂停识别 */
  var lastGesture = 0;
  ['mousedown', 'keydown', 'wheel', 'pointerdown'].forEach(function (t) {
    window.addEventListener(t, function () { lastGesture = Date.now(); }, true);
  });
  document.addEventListener('pause', function (e) {
    if (e.target.tagName === 'VIDEO' && Date.now() - lastGesture < 2500) G.userPaused = true;
  }, true);
  document.addEventListener('play', function (e) {
    if (e.target.tagName === 'VIDEO') G.userPaused = false;
  }, true);

  /* 4) 暂停时自动点播放按钮（只点图标语义是 play 的） */
  function clickPlay() {
    var sels = ['.jw-icon-playback', '.jw-display-icon-container', '.pv-play-btn', '.pv-icon-play'];
    for (var i = 0; i < sels.length; i++) {
      var n = document.querySelector(sels[i]);
      if (!n) continue;
      var r = n.getBoundingClientRect();
      if (r.width < 10) continue;
      var label = (n.getAttribute('aria-label') || n.getAttribute('title') || '');
      var html = (n.outerHTML || '').toLowerCase();
      if (/pause/i.test(label) || (html.indexOf('pause') >= 0)) continue;
      if (!/play/i.test(label) && html.indexOf('play') < 0) continue;
      n.click();
      G.clicks++;
      return true;
    }
    return false;
  }

  /* 5) 每 2 秒注入鼠标事件，重置 ifvisible 的 600 秒空闲计时 */
  setInterval(function () {
    if (!G.enabled) return;
    G.pokes++;
    var x = 40 + Math.floor(Math.random() * 400);
    var y = 40 + Math.floor(Math.random() * 200);
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y, view: window }));
    document.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Shift' }));
    window.dispatchEvent(new Event('scroll'));
    try { if (window.ifvisible) ifvisible.wakeup(); } catch (e) {}
  }, 2000);

  /* 6) 学习时长看护：按 <video> 真实状态写 Tstate，停了就点播放 */
  setInterval(function () {
    if (!G.enabled) return;
    var v = document.querySelector('video');
    if (!v) return;
    if (!v.paused && !v.ended) {
      window.Tstate = 1; G.tstate = 1; return;
    }
    if (G.userPaused) { window.Tstate = 0; G.tstate = 0; return; }
    G.tstate = 1;
    window.Tstate = 1;
    clickPlay();
  }, 1000);

  console.log('%c[ZXPX-GUARD] 控制台版 v2 已启用：鼠标事件 2s｜Tstate 看护 1s｜暂停自动点击', 'color:#2563eb;font-weight:bold');
  console.log('状态：__G　停止：__G.enabled = false');
})();
