/* 澳門風味 · 功能引導懸浮元件（可重用、零依賴、純前端）
 * ---------------------------------------------------------------------------
 * 接入方式（index.html，順序不可顛倒）：
 *   1. <link rel="stylesheet" href="/static/feature-guide.css?v=版本號">
 *   2. <script src="/static/feature-guide.config.js?v=版本號"></script>
 *   3. <script src="/static/feature-guide.js?v=版本號"></script>
 *   元件會在 DOMContentLoaded 時自動讀取 window.FEATURE_GUIDE_CONFIG 初始化，
 *   無須在頁面寫任何初始化程式碼；亦可呼叫 FeatureGuide.init(config) 手動重建。
 *
 * 對外 API（window.FeatureGuide）：
 *   init(config)                     初始化／重新初始化（冪等）
 *   setItems(items)                  整體替換功能列表並由第一條重新輪播
 *   addItem(item, index)             新增一項，index 省略則加至尾端
 *   removeItem(id)                   依 id 刪除一項
 *   updateItem(id, patch)            依 id 局部修改欄位（title/text/icon/action…）
 *   getItems()                       取得目前列表副本
 *   next() / prev()                  手動切換
 *   goTo(index)                      跳至指定項
 *   open() / close() / toggle()      展開／收起氣泡
 *   pause() / resume()               暫停／恢復自動輪播
 *   destroy()                        移除元件、清空所有計時器
 *
 * 事件：點擊「試一試」會派發 document 上的 CustomEvent('feature-guide:try')，
 *       detail = { item, text }，頁面可自行監聽以擴充行為。
 * --------------------------------------------------------------------------- */
(function (global) {
  'use strict';

  var STORE_KEY = 'macau-feature-guide-collapsed';
  var REDUCED = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var DEFAULTS = {
    mascot: { src: '', alt: '功能導覽小助手', emoji: '🧑‍🍳' },
    title: '功能導覽',
    inputSelector: '#userInput',
    autoOpen: true,
    rememberCollapsed: false,
    startDelay: 900,
    typeSpeed: 26,
    maxTypeDuration: 2600,
    holdTime: 3600,
    gapTime: 260,
    items: []
  };

  var state = {
    cfg: null,
    root: null,
    els: {},
    items: [],
    index: 0,
    timers: { start: null, type: null, hold: null, gap: null, layout: null },
    ro: null,
    typing: false,
    paused: false,
    hovered: false,
    collapsed: false,
    pendingHold: false,
    destroyed: true,
    handlers: {}
  };

  /* ---------------------------------------------------------------- 工具 */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function merge(base, extra) {
    // 淺合併：只複製自有屬性，不做任何遞迴，避免無限遞迴
    var out = {}, k;
    for (k in base) if (Object.prototype.hasOwnProperty.call(base, k)) out[k] = base[k];
    if (extra) for (k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) out[k] = extra[k];
    return out;
  }

  function mergeConfig(base, extra) {
    // 頂層設定才需要把 mascot 再合併一層
    var out = merge(base, extra);
    out.mascot = merge(base.mascot || {}, extra && extra.mascot);
    return out;
  }

  function normalizeItems(items) {
    var seen = {};
    return (Array.isArray(items) ? items : []).filter(function (it) {
      if (!it || typeof it !== 'object') return false;
      var id = String(it.id == null ? '' : it.id);
      if (!id || seen[id]) return false;
      seen[id] = 1;
      return true;
    }).map(function (it) {
      var o = merge({ icon: '✦', title: '', text: '', action: null }, it);
      o.id = String(it.id);
      return o;
    });
  }

  function clearTimer(name) {
    if (state.timers[name]) { clearTimeout(state.timers[name]); state.timers[name] = null; }
  }

  function clearRunTimers() {
    clearTimer('type'); clearTimer('hold'); clearTimer('gap');
    state.typing = false;
  }

  function clearAllTimers() {
    clearTimer('start'); clearTimer('layout'); clearRunTimers();
  }

  /* 動態定位：量度 .composer 實際高度，把吉祥物固定在輸入框之上。
   * 用寫死的 bottom 會在安全區較大／提示文字較高的機型上壓住發送鍵。 */
  function placeMascot() {
    if (!state.root) return;
    var composer = document.querySelector('.composer');
    if (!composer) return;
    // 以輸入框實際高度定位，統一適用於桌面／手機／橫屏／各種安全區，
    // 避免寫死 bottom 在部分機型壓住發送鍵。取得高度已含其 padding 的安全區。
    var h = composer.getBoundingClientRect().height;
    if (h > 0) state.root.style.bottom = (Math.ceil(h) + 12) + 'px';
  }

  /* ---------------------------------------------------------------- 建立 DOM */

  function build() {
    var root = document.createElement('div');
    root.className = 'fg-root';
    root.id = 'featureGuide';
    root.setAttribute('data-state', 'open');
    root.innerHTML =
      '<div class="fg-bubble" role="dialog" aria-label="功能導覽">' +
        '<div class="fg-head">' +
          '<span class="fg-kicker"><i class="fg-kicker-dot"></i><span class="fg-title"></span></span>' +
          '<span class="fg-nav">' +
            '<button type="button" class="fg-btn fg-prev" aria-label="上一項">‹</button>' +
            '<button type="button" class="fg-btn fg-next" aria-label="下一項">›</button>' +
            '<button type="button" class="fg-btn fg-close" aria-label="收起功能導覽">✕</button>' +
          '</span>' +
        '</div>' +
        '<div class="fg-body">' +
          '<div class="fg-icon"></div>' +
          '<div class="fg-main">' +
            '<div class="fg-item-title"></div>' +
            '<p class="fg-item-text"><span class="fg-typed"></span><span class="fg-cursor" aria-hidden="true"></span></p>' +
          '</div>' +
        '</div>' +
        '<div class="fg-foot">' +
          '<div class="fg-dots"></div>' +
          '<button type="button" class="fg-try" hidden></button>' +
        '</div>' +
        '<span class="fg-sr" aria-live="polite" aria-atomic="true"></span>' +
      '</div>' +
      '<button type="button" class="fg-mascot" aria-label="收起功能導覽" aria-expanded="true">' +
        '<span class="fg-mascot-art"></span>' +
        '<span class="fg-mascot-badge" aria-hidden="true">?</span>' +
      '</button>';

    document.body.appendChild(root);
    state.root = root;
    state.els = {
      bubble: root.querySelector('.fg-bubble'),
      title: root.querySelector('.fg-title'),
      icon: root.querySelector('.fg-icon'),
      itemTitle: root.querySelector('.fg-item-title'),
      typed: root.querySelector('.fg-typed'),
      cursor: root.querySelector('.fg-cursor'),
      dots: root.querySelector('.fg-dots'),
      tryBtn: root.querySelector('.fg-try'),
      sr: root.querySelector('.fg-sr'),
      mascot: root.querySelector('.fg-mascot'),
      art: root.querySelector('.fg-mascot-art'),
      prev: root.querySelector('.fg-prev'),
      next: root.querySelector('.fg-next'),
      close: root.querySelector('.fg-close')
    };

    // 自訂圖片／佔位圖形
    var m = state.cfg.mascot || {};
    if (m.src) {
      state.els.art.innerHTML = '<img src="' + esc(m.src) + '" alt="' + esc(m.alt || '') + '">';
    } else {
      state.els.art.textContent = m.emoji || '🧑‍🍳';
    }
    state.els.title.textContent = state.cfg.title || '功能導覽';

    bindEvents();
    bindLayout();
    placeMascot();
  }

  /* 輸入框高度會因機型／提示顯隱／鍵盤而變，需重新計算吉祥物位置 */
  function bindLayout() {
    state.handlers.resize = function () { placeMascot(); };
    global.addEventListener('resize', state.handlers.resize, { passive: true });

    // 用 ResizeObserver 追蹤輸入框自身尺寸變化（如 textarea 換行長高）
    var composer = document.querySelector('.composer');
    if (composer && global.ResizeObserver) {
      state.ro = new global.ResizeObserver(function () { placeMascot(); });
      state.ro.observe(composer);
    }

    // 鍵盤收起／旋屏後短延遲再算一次，確保拿到穩定尺寸
    if (global.visualViewport) {
      state.handlers.vvResize = function () {
        placeMascot();
        clearTimer('layout');
        state.timers.layout = setTimeout(placeMascot, 120);
      };
      global.visualViewport.addEventListener('resize', state.handlers.vvResize);
    }
  }

  function bindEvents() {
    var e = state.els;
    e.mascot.addEventListener('click', toggle);
    e.close.addEventListener('click', close);
    e.prev.addEventListener('click', function () { goTo(state.index - 1); });
    e.next.addEventListener('click', function () { goTo(state.index + 1); });
    e.dots.addEventListener('click', function (ev) {
      var dot = ev.target.closest && ev.target.closest('.fg-dot');
      if (dot) goTo(Number(dot.getAttribute('data-i')) || 0);
    });
    e.tryBtn.addEventListener('click', function () {
      var item = state.items[state.index];
      if (item && item.action) tryIt(item);
    });

    // 滑鼠移入時暫停「停留倒數」，方便讀完；移開後續播
    e.bubble.addEventListener('mouseenter', function () {
      state.hovered = true;
      clearTimer('hold');
      state.pendingHold = true;
    });
    e.bubble.addEventListener('mouseleave', function () {
      state.hovered = false;
      if (state.pendingHold && !state.typing) scheduleNext();
    });

    // 分頁切到背景時暫停，回到前景恢復，避免空轉與半截文字
    state.handlers.visibility = function () {
      if (state.destroyed) return;
      if (document.hidden) pause(); else resume();
    };
    document.addEventListener('visibilitychange', state.handlers.visibility);

    // 手機鍵盤彈起時自動收起氣泡，避免遮擋輸入區
    if (global.visualViewport) {
      state.handlers.viewport = function () {
        if (state.destroyed || state.collapsed) return;
        var vv = global.visualViewport;
        if (vv.height < global.innerHeight * 0.75) close();
      };
      global.visualViewport.addEventListener('resize', state.handlers.viewport);
    }
  }

  /* ---------------------------------------------------------------- 播放邏輯 */

  function renderMeta(item) {
    var e = state.els;
    e.icon.textContent = item.icon || '✦';
    e.itemTitle.textContent = item.title || '';
    e.sr.textContent = (item.title || '') + '。' + (item.text || '');

    if (item.action && item.action.text) {
      e.tryBtn.textContent = item.action.label || '試一試';
      e.tryBtn.hidden = false;
    } else {
      e.tryBtn.hidden = true;
    }

    Array.prototype.forEach.call(e.dots.children, function (dot, i) {
      dot.classList.toggle('active', i === state.index);
      dot.setAttribute('aria-current', i === state.index ? 'true' : 'false');
    });
    e.bubble.classList.remove('fg-switching');
  }

  function renderDots() {
    state.els.dots.innerHTML = state.items.map(function (_, i) {
      return '<button type="button" class="fg-dot" data-i="' + i + '" aria-label="第 ' + (i + 1) + ' 項"></button>';
    }).join('');
  }

  function typeInto(text, done) {
    clearTimer('type');
    var e = state.els;
    e.typed.textContent = '';
    e.cursor.style.visibility = 'visible';

    if (REDUCED || !text) {
      e.typed.textContent = text || '';
      e.cursor.style.visibility = 'hidden';
      state.typing = false;
      if (done) done();
      return;
    }

    // 長句自動加速，令整段打字時間維持在 maxTypeDuration 以內
    var speed = Math.max(12, Math.min(state.cfg.typeSpeed,
      Math.round(state.cfg.maxTypeDuration / Math.max(text.length, 1))));
    var i = 0;
    state.typing = true;

    function step() {
      if (state.destroyed || state.collapsed) { state.typing = false; return; }
      i++;
      e.typed.textContent = text.slice(0, i);
      if (i < text.length) {
        state.timers.type = setTimeout(step, speed);
      } else {
        state.typing = false;
        e.cursor.style.visibility = 'hidden';
        if (done) done();
      }
    }
    state.timers.type = setTimeout(step, speed);
  }

  function scheduleNext() {
    clearTimer('hold');
    if (state.destroyed || state.collapsed || state.paused || state.hovered || !state.items.length) {
      state.pendingHold = true;
      return;
    }
    state.pendingHold = false;
    state.timers.hold = setTimeout(function () {
      if (state.destroyed || state.collapsed || state.paused || state.hovered) {
        state.pendingHold = true;
        return;
      }
      goTo(state.index + 1);
    }, state.cfg.holdTime);
  }

  function play(i) {
    if (state.destroyed || state.collapsed || !state.items.length) return;
    clearRunTimers();
    var n = state.items.length;
    state.index = ((i % n) + n) % n;
    var item = state.items[state.index];
    renderMeta(item);
    typeInto(item.text || '', scheduleNext);
  }

  function goTo(i) {
    if (state.destroyed || state.collapsed || !state.items.length) return;
    clearRunTimers();
    state.els.bubble.classList.add('fg-switching');
    state.timers.gap = setTimeout(function () {
      play(i);
    }, REDUCED ? 0 : state.cfg.gapTime);
  }

  function next() { goTo(state.index + 1); }
  function prev() { goTo(state.index - 1); }

  function renderEmpty() {
    clearRunTimers();
    state.els.icon.textContent = '✦';
    state.els.itemTitle.textContent = state.cfg.title || '功能導覽';
    state.els.typed.textContent = '更多功能即將推出，敬請期待。';
    state.els.cursor.style.visibility = 'hidden';
    state.els.tryBtn.hidden = true;
    state.els.dots.innerHTML = '';
    state.els.sr.textContent = '目前沒有功能導覽項目。';
  }

  /* ---------------------------------------------------------------- 收起／展開／暫停 */

  function close() {
    if (state.destroyed || state.collapsed) return;
    state.collapsed = true;
    clearRunTimers();
    state.pendingHold = false;
    state.root.setAttribute('data-state', 'collapsed');
    state.els.mascot.setAttribute('aria-expanded', 'false');
    state.els.mascot.setAttribute('aria-label', '展開功能導覽');
    if (state.cfg.rememberCollapsed) {
      try { localStorage.setItem(STORE_KEY, '1'); } catch (err) { /* 隱私模式忽略 */ }
    }
  }

  function open() {
    if (state.destroyed || !state.collapsed) return;
    state.collapsed = false;
    state.root.setAttribute('data-state', 'open');
    state.els.mascot.setAttribute('aria-expanded', 'true');
    state.els.mascot.setAttribute('aria-label', '收起功能導覽');
    if (state.cfg.rememberCollapsed) {
      try { localStorage.removeItem(STORE_KEY); } catch (err) { /* 忽略 */ }
    }
    if (state.items.length) play(state.index); else renderEmpty();
  }

  function toggle() { if (state.collapsed) open(); else close(); }

  function pause() {
    state.paused = true;
    clearTimer('hold');
    state.pendingHold = true;
  }

  function resume() {
    state.paused = false;
    if (state.pendingHold && !state.typing && !state.collapsed && !state.hovered) scheduleNext();
  }

  /* ---------------------------------------------------------------- 「試一試」 */

  function tryIt(item) {
    var text = item.action && item.action.text;
    if (!text) return;
    var input = null;
    try { input = document.querySelector(state.cfg.inputSelector || '#userInput'); } catch (err) { /* 忽略 */ }
    if (input) {
      input.value = text;
      try { input.dispatchEvent(new Event('input', { bubbles: true })); } catch (err) { /* 忽略 */ }
    }
    try {
      document.dispatchEvent(new CustomEvent('feature-guide:try', {
        detail: { item: item, text: text }
      }));
    } catch (err) { /* 舊瀏覽器忽略 */ }
    close();                       // 收起氣泡，避免遮擋輸入區與手機鍵盤
    if (input) {
      try { input.focus({ preventScroll: true }); } catch (err) { input.focus(); }
    }
  }

  /* ---------------------------------------------------------------- 列表增刪改 */

  function setItems(items) {
    if (state.destroyed) return;
    state.items = normalizeItems(items);
    state.index = 0;
    state.pendingHold = false;
    clearRunTimers();
    renderDots();
    if (state.items.length) {
      if (state.collapsed) renderMeta(state.items[0]);
      else play(0);
    } else {
      renderEmpty();
    }
  }

  function addItem(item, at) {
    if (!item || item.id == null || !String(item.id)) return false;
    var arr = state.items.slice();
    var pos = (typeof at === 'number') ? Math.max(0, Math.min(at, arr.length)) : arr.length;
    arr.splice(pos, 0, item);
    setItems(arr);
    return true;
  }

  function removeItem(id) {
    var arr = state.items.filter(function (x) { return x.id !== String(id); });
    if (arr.length === state.items.length) return false;
    setItems(arr);
    return true;
  }

  function updateItem(id, patch) {
    var hit = false;
    var arr = state.items.map(function (x) {
      if (x.id !== String(id)) return x;
      hit = true;
      var o = {}, k;
      for (k in x) if (Object.prototype.hasOwnProperty.call(x, k)) o[k] = x[k];
      if (patch) for (k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) o[k] = patch[k];
      o.id = x.id;                 // id 不允許被改動
      return o;
    });
    if (!hit) return false;
    setItems(arr);
    return true;
  }

  function getItems() {
    return state.items.map(function (x) { return merge({}, x); });
  }

  /* ---------------------------------------------------------------- 生命週期 */

  function destroy() {
    if (state.destroyed) return;
    clearAllTimers();
    state.destroyed = true;
    if (state.handlers.visibility) document.removeEventListener('visibilitychange', state.handlers.visibility);
    if (state.handlers.viewport && global.visualViewport) {
      global.visualViewport.removeEventListener('resize', state.handlers.viewport);
    }
    if (state.handlers.resize) global.removeEventListener('resize', state.handlers.resize);
    if (state.handlers.vvResize && global.visualViewport) {
      global.visualViewport.removeEventListener('resize', state.handlers.vvResize);
    }
    if (state.ro) { try { state.ro.disconnect(); } catch (err) {} state.ro = null; }
    state.handlers = {};
    if (state.root && state.root.parentNode) state.root.parentNode.removeChild(state.root);
    state.root = null;
    state.els = {};
    state.items = [];
  }

  function init(config) {
    destroy();
    state.cfg = mergeConfig(DEFAULTS, config || global.FEATURE_GUIDE_CONFIG || {});
    state.cfg.items = normalizeItems(state.cfg.items);
    state.destroyed = false;
    state.paused = false;
    state.hovered = false;
    state.pendingHold = false;
    state.index = 0;

    var remembered = false;
    if (state.cfg.rememberCollapsed) {
      try { remembered = localStorage.getItem(STORE_KEY) === '1'; } catch (err) { /* 忽略 */ }
    }
    state.collapsed = !state.cfg.autoOpen || remembered;

    build();
    state.root.setAttribute('data-state', state.collapsed ? 'collapsed' : 'open');
    state.els.mascot.setAttribute('aria-expanded', state.collapsed ? 'false' : 'true');
    state.els.mascot.setAttribute('aria-label', state.collapsed ? '展開功能導覽' : '收起功能導覽');

    state.items = state.cfg.items.slice();
    renderDots();

    if (state.items.length) {
      if (state.collapsed) {
        renderMeta(state.items[0]);
      } else {
        state.timers.start = setTimeout(function () { play(0); },
          REDUCED ? 0 : state.cfg.startDelay);
      }
    } else {
      renderEmpty();
    }
    return api;
  }

  var api = {
    init: init,
    setItems: setItems,
    addItem: addItem,
    removeItem: removeItem,
    updateItem: updateItem,
    getItems: getItems,
    next: next,
    prev: prev,
    goTo: goTo,
    open: open,
    close: close,
    toggle: toggle,
    pause: pause,
    resume: resume,
    destroy: destroy
  };

  global.FeatureGuide = api;

  // 自動初始化：頁面只需引入三個資源，無須寫任何初始化程式碼
  function autoInit() { init(global.FEATURE_GUIDE_CONFIG || {}); }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoInit);
  } else {
    autoInit();
  }
})(window);
