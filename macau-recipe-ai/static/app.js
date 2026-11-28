// 澳门风味 · 豆包式聊天交互 + 笔画目录
const $ = (id) => document.getElementById(id);
const messagesEl = $('messages');
const inputEl = $('userInput');
const sendBtn = $('sendBtn');
let busy = false;
let catalogState = { q: '', page: 1, size: 24, sort: 'stroke', total: 0 };
let strokeChipsReady = false;

function nowTime() {
  return new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

function escapeHtml(str) {
  return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function scrollBottom() {
  // 即时滚到底：长食谱卡片出现时也能第一时间看到完整回复
  const prev = messagesEl.style.scrollBehavior;
  messagesEl.style.scrollBehavior = 'auto';
  messagesEl.scrollTop = messagesEl.scrollHeight;
  messagesEl.style.scrollBehavior = prev;
}

function autoResize() {
  inputEl.style.height = 'auto';
  inputEl.style.height = Math.min(inputEl.scrollHeight, 120) + 'px';
}

// ---------------------------------------------------------------- 语音播报（TTS · 边听边煮）
const MIC_PLACEHOLDER = '比如：我要做6个葡式蛋挞，少油一点…';
const SPEAK_KEY = 'macau-voice-on';
const ttsSupported = 'speechSynthesis' in window;
const speakBtn = $('speakBtn');
let voiceOn = false;
try { voiceOn = ttsSupported && localStorage.getItem(SPEAK_KEY) === '1'; } catch (_) {}

let zhVoice = null;
function pickVoice() {
  const vs = speechSynthesis.getVoices();
  // 粤语（zh-HK / yue）优先，其次任何中文声音
  return vs.find(v => /zh[-_](hk|mo)|yue|粵|粤|cantonese/i.test(v.lang + ' ' + v.name))
      || vs.find(v => /^zh/i.test(v.lang)) || null;
}
function loadVoices() { zhVoice = pickVoice(); }
if (ttsSupported) {
  loadVoices();
  speechSynthesis.onvoiceschanged = loadVoices;
}

function speakText(text) {
  if (!ttsSupported || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = zhVoice ? zhVoice.lang : 'zh-HK';
  if (zhVoice) u.voice = zhVoice;
  u.rate = 1; u.pitch = 1;
  speechSynthesis.speak(u);
}
function stopSpeak() { if (ttsSupported) speechSynthesis.cancel(); }

function updateSpeakBtn() {
  if (!speakBtn) return;
  speakBtn.classList.toggle('on', voiceOn);
  speakBtn.textContent = voiceOn ? '🔊' : '🔇';
  speakBtn.title = voiceOn ? '语音播报：开（点击关闭）' : '语音播报：关（点击开启）';
}
if (!ttsSupported && speakBtn) speakBtn.hidden = true; else updateSpeakBtn();

speakBtn.addEventListener('click', () => {
  voiceOn = !voiceOn;
  try { localStorage.setItem(SPEAK_KEY, voiceOn ? '1' : '0'); } catch (_) {}
  if (!voiceOn) stopSpeak();
  updateSpeakBtn();
});

// 把 AI 回复转成适合朗读的文本：guide 读全文；推荐读开场 + 逐道菜名；食谱读开场白 + 制作步骤
function buildSpokenText(data) {
  if (!data) return '';
  if (data.type === 'recommend') {
    const names = (data.items || []).map((x, i) => `第${i + 1}道，${x.name}`).join('；');
    return `${data.reply || '为你推荐几道菜。'} ${names}。点一下想做的菜就有完整食谱。`;
  }
  if (data.type === 'guide') return data.reply || '';
  if (data.type === 'catalog_stroke') return data.reply || '';
  const steps = Array.isArray(data.steps) ? data.steps : [];
  const stepPart = steps.map((s, i) => `第${i + 1}步，${s}`).join('。');
  return `${data.reply || '食谱来啦。'}${stepPart ? ' 制作步骤：' + stepPart + '。' : ''}温馨提示请看画面上的安全提醒。`;
}

// ---------------------------------------------------------------- 语音输入（Web Speech API · 手动开关）
// 按一下 🎤 开始持续聆听，讲完再按一下 🎤 停止并发送（不会中途自己断）
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
const micBtn = $('micBtn');
let recog = null, listening = false, recogErrored = false;

if (SpeechRec && micBtn) {
  recog = new SpeechRec();
  recog.lang = 'zh-HK';            // 粤语优先，普通话也识
  recog.interimResults = true;
  recog.continuous = true;         // 持续模式：停顿不会断

  const resetMic = () => {
    listening = false;
    micBtn.classList.remove('listening');
    inputEl.placeholder = MIC_PLACEHOLDER;
  };
  recog.onstart = () => {
    listening = true;
    recogErrored = false;
    micBtn.classList.add('listening');
    inputEl.placeholder = '正在听你讲话…讲完再按一次 🎤 发送';
    stopSpeak(); // 播报暂停，避免麦克风听到自己把AI说的话
  };
  recog.onerror = (e) => {
    recogErrored = true;
    resetMic();
    if (e.error === 'not-allowed') {
      addAiMessage('<p>🎤 麦克风权限被拒绝啦～ 请在浏览器地址栏右侧的锁头图标里允许「麦克风」，再按一次 🎤。</p>');
    } else if (e.error === 'no-speech') {
      addAiMessage('<p>🎤 没有听到你说话，请再按一次 🎤 慢慢说。</p>');
    } else if (e.error !== 'aborted') {
      addAiMessage('<p>🎤 语音识别开小差了，可以用打字继续～</p>');
    }
  };
  recog.onend = () => {
    // 手动停止或识别自动结束时：把听到的内容发送出去
    const text = (inputEl.value || '').trim();
    resetMic();
    if (recogErrored) { inputEl.value = ''; autoResize(); return; }
    if (text) {
      sendMessage(text);
    } else {
      addAiMessage('<p>🎤 没有听到内容，请再按一次 🎤 慢慢说。</p>');
    }
  };
  recog.onresult = (e) => {
    // continuous 模式：每次都从全部结果重建，已讲完的 + 正在讲的
    let finalText = '', interim = '';
    for (let i = 0; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) finalText += t; else interim += t;
    }
    inputEl.value = (finalText + interim).trim();
    autoResize();
  };
  micBtn.addEventListener('click', () => {
    if (listening) { recog.stop(); return; } // 停止后 onend 里发送
    try { recog.start(); } catch (_) {}
  });
} else if (micBtn) {
  micBtn.hidden = true; // 浏览器不支持就隐藏按钮
}

function addUserMessage(text) {
  const el = document.createElement('div');
  el.className = 'msg msg-user';
  el.innerHTML = `
    <div class="msg-avatar">我</div>
    <div class="msg-content">
      <div class="bubble">${escapeHtml(text)}</div>
      <div class="msg-time">${nowTime()}</div>
    </div>`;
  messagesEl.appendChild(el);
  scrollBottom();
}

function addTyping() {
  const el = document.createElement('div');
  el.className = 'msg msg-ai typing-msg';
  el.innerHTML = `
    <div class="msg-avatar">🧑‍🍳</div>
    <div class="msg-content">
      <div class="bubble"><span style="font-size:12px;color:#7b8ea6">正在整理配方…</span></div>
    </div>`;
  messagesEl.appendChild(el);
  scrollBottom();
  return el;
}

function buildRecipeHTML(data) {
  const r = data.recipe;
  const isAi = r.source === 'ai_search';
  const meta = data.search_meta || null;
  const ingredients = r.ingredients.map(ing => `
    <tr>
      <td><span>${escapeHtml(ing.name)}</span><span class="ing-note">${escapeHtml(ing.note || '')}</span></td>
      <td class="ing-amount">${ing.amount} ${escapeHtml(ing.unit || 'g')}</td>
    </tr>`).join('');
  const steps = data.steps.map(s => `<li>${escapeHtml(s)}</li>`).join('');
  const tips = data.tips.map(t => `<li>${escapeHtml(t)}</li>`).join('');

  let badgeText, badgeClass;
  const engineLabel = window.AI_ENGINE || '华为云 MaaS';
  if (isAi) {
    if (data.mode === 'maas_search') {
      badgeText = `✦ ${engineLabel} · AI 检索生成`; badgeClass = 'maas';
    } else if (data.mode === 'maas_search_fallback') {
      badgeText = '⚠ MaaS 兜底 · 本地推导'; badgeClass = 'demo';
    } else {
      badgeText = '演示模式 · 本地推导估算'; badgeClass = 'demo';
    }
  } else {
    badgeText = data.mode === 'maas'
      ? `✦ ${engineLabel} · AI 生成`
      : (data.mode === 'maas_fallback' ? '⚠ MaaS 兜底 · 标准配方' : '演示模式 · 标准配方');
    badgeClass = data.mode === 'maas' ? 'maas' : 'demo';
  }
  const fallback = data.fallback_reason
    ? `<div style="font-size:10px;color:#9aabc0;margin-top:6px">${escapeHtml(data.fallback_reason)}</div>`
    : '';

  let srcBadge;
  if (isAi) {
    srcBadge = '<span class="src-badge ai">目录外菜式 · 华为云 MaaS 检索配方（估算）</span>';
  } else {
    srcBadge = '<span class="src-badge standard">澳门传统菜 · 人工核对克数与传统做法</span>';
  }

  const codeTag = isAi
    ? '<span class="recipe-code ai-tag">AI 检索 · 无目录编号</span>'
    : (r.code ? `<span class="recipe-code">${escapeHtml(r.code)}</span>` : '');
  const strokeTag = r.first_stroke ? ` · 首字 ${r.first_stroke} 画` : '';
  const timeTag = (meta && meta.time)
    ? ` · 约 ${escapeHtml(meta.time)}${meta.difficulty ? ' · ' + escapeHtml(meta.difficulty) : ''}`
    : '';

  // 传统做法优先；库外菜没有考据时显示「烹饪技巧」
  const traditionText = (r.tradition || '').trim();
  const traditionLabel = isAi || !traditionText
    ? '烹饪技巧（非传统做法）'
    : '传统做法';
  const traditionBox = traditionText ? `
    <div class="tradition-box ${isAi ? 'technique' : ''}">
      <div class="tb-label">${traditionLabel}</div>
      <p>${escapeHtml(traditionText)}</p>
    </div>` : '';

  // 安全提醒：所有配方都显示（人工核对 / 通用推导）
  const safety = r.safety || {};
  const allergyList = (safety.allergens || []).map(a => `<span class="allergen-chip">${escapeHtml(a)}</span>`).join('');
  const safetyRows = [
    safety.food ? ['🥢 食材安全', safety.food] : null,
    safety.heat ? ['🔥 火候器具', safety.heat] : null,
    safety.people ? ['👥 特殊人群', safety.people] : null,
    safety.note ? ['ℹ️ 说明', safety.note] : null,
  ].filter(Boolean).map(([label, text]) =>
    `<div class="safety-row"><strong>${label}</strong><span>${escapeHtml(text)}</span></div>`
  ).join('');
  const safetyBox = `
    <div class="safety-box">
      <div class="sb-title">⚠️ 安全提醒 · 落厨前先看</div>
      <div class="sb-allergens"><strong>常见过敏原</strong>${allergyList || '<span class="allergen-chip">请自行核对</span>'}</div>
      ${safetyRows}
    </div>`;

  const aiBox = (isAi && meta) ? `
    <div class="ai-search-box">
      <p class="ai-line">🔎 <strong>AI 检索</strong>「${escapeHtml(meta.query)}」· 引擎：${escapeHtml(meta.engine)}</p>
      <p class="ai-line">从菜谱库检索到的参考菜式：</p>
      <div class="ai-refs">${
        (meta.references || []).map(ref =>
          `<span class="ai-ref">${escapeHtml(ref.name)}${ref.code ? ' · ' + escapeHtml(ref.code) : ''}</span>`
        ).join('') || '<span class="ai-ref">无相似菜式</span>'
      }</div>
      <p class="ai-caveat ${meta.ai_active ? 'active' : ''}">${meta.ai_active ? 'ℹ️' : '⚠️'} ${escapeHtml(meta.caveat)}</p>
    </div>` : '';

  // 每个部分包一层 .rp，前端会逐个浮现（豆包式分段展示）
  return `
    <div class="rp">
      <div class="recipe-title"><span class="r-emoji">${r.emoji || '🍽️'}</span>${escapeHtml(r.name)}</div>
      <div class="recipe-meta">${codeTag}${escapeHtml(r.category || '')} · 已按 ${r.servings} ${escapeHtml(r.serving_unit)} ${isAi ? '估算' : '精确换算'} · 基准 ${r.base_servings} ${escapeHtml(r.serving_unit)}${strokeTag}${timeTag}</div>
    </div>
    ${aiBox ? `<div class="rp">${aiBox}</div>` : ''}
    <div class="rp">${safetyBox}</div>
    <div class="rp">
      <div class="sec-label">食材清单${isAi ? '（估算克数，请按实际核对）' : ''}</div>
      <table class="ing-table"><tbody>${ingredients}</tbody></table>
    </div>
    <div class="rp">
      <div class="sec-label">制作步骤</div>
      <ol class="step-list">${steps}</ol>
    </div>
    ${traditionBox ? `<div class="rp">${traditionBox}</div>` : ''}
    <div class="rp">
      <div class="sec-label">温馨提示（含安全提醒）</div>
      <div class="tips-box"><ul>${tips}</ul></div>
    </div>
    <div class="rp">
      <div class="badge-row">
        ${srcBadge}
        <span class="mode-badge ${badgeClass}">${badgeText}</span>
      </div>
      ${fallback}
    </div>`;
}

// 结构化推荐：每道菜一张卡，标题讲清楚「推荐了什么」，点一下直接出完整食谱
function buildRecommendHTML(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  if (!items.length) return '';
  const cards = items.map(it => `
    <button type="button" class="rp rec-item"
            data-code="${escapeHtml(it.code)}" data-name="${escapeHtml(it.name)}"
            aria-label="查看 ${escapeHtml(it.name)} 的完整食谱">
      <span class="rec-emoji">${escapeHtml(it.emoji || '🍽️')}</span>
      <span class="rec-body">
        <span class="rec-name">${escapeHtml(it.name)}</span>
        <span class="rec-meta"><span class="rec-code">${escapeHtml(it.code)}</span>${escapeHtml(it.category || '')}${it.time ? ' · ' + escapeHtml(it.time) : ''}</span>
        <span class="rec-reason">${escapeHtml(it.reason || '')}</span>
      </span>
      <span class="rec-go">看食谱 <b>→</b></span>
    </button>`).join('');
  return `
    <div class="rp rec-head">
      <span class="rec-head-icon">🍽️</span>
      <div>
        <div class="rec-head-title">今日为你推荐 ${items.length} 道</div>
        <div class="rec-head-sub">全部来自澳门传统菜目录 · 点一下马上出完整食谱</div>
      </div>
    </div>
    ${cards}
    <div class="rp rec-foot">💡 也可以直接说菜名或编号（例如「我想做6个葡式蛋挞」「MC-0131」）</div>`;
}

// 事件委托：推荐卡动态注入，统一在消息区监听点击 → 用编号直接出食谱
messagesEl.addEventListener('click', (e) => {
  const btn = e.target.closest && e.target.closest('.rec-item');
  if (!btn || busy) return;
  e.stopPropagation();
  const code = btn.dataset.code;
  sendMessage(code || `我想做${btn.dataset.name || ''}`);
});

function addAiMessage(html) {
  const el = document.createElement('div');
  el.className = 'msg msg-ai';
  el.innerHTML = `
    <div class="msg-avatar">🧑‍🍳</div>
    <div class="msg-content">
      <div class="bubble">${html}</div>
      <div class="msg-time">${nowTime()}</div>
    </div>`;
  messagesEl.appendChild(el);
  scrollBottom();
}

// ---------------------------------------------------------------- 打字机逐字输出（豆包式）
const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// 把 text 逐字写入 el；返回「立即完成」函数（点击跳过用），纯展示时返回 null
function typeText(el, text, onDone) {
  if (REDUCED_MOTION || !text) {
    el.textContent = text || '';
    if (onDone) onDone();
    return null;
  }
  // 速度自适应：短句慢一点有仪式感，长句加速避免久等（总时长约 1.2~2.4 秒）
  const delay = Math.max(10, Math.min(32, Math.round(2200 / Math.max(text.length, 1))));
  const cursor = document.createElement('span');
  cursor.className = 'type-cursor';
  let i = 0, timer = null, done = false;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    el.textContent = text;
    if (onDone) onDone();
  };
  const step = () => {
    if (done) return;
    i++;
    el.textContent = text.slice(0, i);
    el.appendChild(cursor);
    scrollBottom();
    if (i < text.length) timer = setTimeout(step, delay);
    else { cursor.remove(); done = true; if (onDone) onDone(); }
  };
  timer = setTimeout(step, delay);
  return finish;
}

// AI 消息：先逐字打出回复文字，结束后食谱卡片逐个部分浮现；点击气泡可跳过
function addAiMessageStream(replyText, cardHTML, spokenText) {
  const el = document.createElement('div');
  el.className = 'msg msg-ai';
  el.innerHTML = `
    <div class="msg-avatar">🧑‍🍳</div>
    <div class="msg-content">
      <div class="bubble">
        <p class="stream-text"></p>
        ${cardHTML ? '<div class="recipe-card revealed" hidden></div>' : ''}
      </div>
      <div class="msg-foot">
        <span class="msg-time">${nowTime()}</span>
        ${ttsSupported ? '<button type="button" class="speak-one" title="读出这条回复">🔊</button>' : ''}
      </div>
    </div>`;
  messagesEl.appendChild(el);
  scrollBottom();

  const toSpeak = spokenText != null ? spokenText : (replyText || '');
  const speakOne = el.querySelector('.speak-one');
  if (speakOne && toSpeak) {
    speakOne.addEventListener('click', (ev) => {
      ev.stopPropagation(); // 不要触发「点击跳过动画」
      speakText(toSpeak);
    });
  } else if (speakOne) {
    speakOne.hidden = true;
  }

  const textEl = el.querySelector('.stream-text');
  const cardEl = el.querySelector('.recipe-card');
  let cardDone = false;
  let skip = false;
  let partTimer = null;

  // 滚动锚定到卡片顶部（而不是跳到最底）
  const anchorCardTop = () => {
    const top = cardEl.getBoundingClientRect().top - messagesEl.getBoundingClientRect().top;
    messagesEl.style.scrollBehavior = 'auto';
    messagesEl.scrollTop = Math.max(0, messagesEl.scrollTop + top - 14);
    messagesEl.style.scrollBehavior = '';
  };

  const showAllParts = () => {
    cardEl.querySelectorAll('.rp-hidden').forEach(p => p.classList.remove('rp-hidden'));
  };

  const revealCard = (instant) => {
    if (cardDone || !cardEl) return;
    cardDone = true;
    cardEl.hidden = false;
    cardEl.innerHTML = cardHTML;
    const parts = cardEl.querySelectorAll(':scope > .rp');
    anchorCardTop();

    if (REDUCED_MOTION || instant || skip || !parts.length) {
      parts.forEach(p => p.classList.remove('rp-hidden'));
      const last = cardEl.lastElementChild;
      if (last) last.scrollIntoView({ block: 'nearest', behavior: 'auto' });
      return;
    }
    // 逐个部分浮现：标题 → 安全 → 食材 → 步骤 → 传统 → 贴士 → 徽标
    parts.forEach(p => p.classList.add('rp-hidden'));
    let idx = 0;
    const revealNext = () => {
      if (idx >= parts.length) return;
      const p = parts[idx++];
      p.classList.remove('rp-hidden');
      // 只滚动刚好露出这个部分所需的量，顶部保持锚定
      p.scrollIntoView({ block: 'nearest', behavior: 'auto' });
      if (idx < parts.length) partTimer = setTimeout(revealNext, 170);
    };
    partTimer = setTimeout(revealNext, 60);
  };

  const finish = typeText(textEl, replyText || '', () => revealCard(false));
  if (finish) {
    el.addEventListener('click', function onClick() {
      // 点击跳过：文字立刻显示 + 所有部分立刻浮现
      skip = true;
      if (partTimer) { clearTimeout(partTimer); partTimer = null; }
      finish();
      if (!cardDone) revealCard(true);
      showAllParts();
      el.removeEventListener('click', onClick);
    });
  } else {
    cardDone = true;
    if (cardEl) {
      cardEl.hidden = false;
      cardEl.innerHTML = cardHTML;
      showAllParts();
    }
  }
  return el;
}

async function sendMessage(text) {
  text = (text || '').trim();
  if (!text || busy) return;
  busy = true;
  sendBtn.disabled = true;
  addUserMessage(text);
  inputEl.value = '';
  autoResize();
  const typing = addTyping();

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text }),
    });
    const data = await res.json();
    typing.remove();
    if (!res.ok) {
      addAiMessage(`<p>${escapeHtml(data.error || '出了点小问题，请重试～')}</p>`);
      return;
    }
    if (data.type === 'guide') {
      addAiMessageStream(data.reply || '', null, buildSpokenText(data));
    } else if (data.type === 'recommend') {
      addAiMessageStream(data.reply || '', buildRecommendHTML(data), buildSpokenText(data));
    } else if (data.type === 'catalog_stroke') {
      addAiMessageStream(data.reply || '', null, buildSpokenText(data));
      if (data.total > 0) {
        catalogState.q = `${data.stroke}画`;
        catalogState.page = 1;
        $('catalogSearch').value = catalogState.q;
        openCatalog();
      }
    } else {
      addAiMessageStream(data.reply || '好嘞，食谱来啦！', buildRecipeHTML(data), buildSpokenText(data));
    }
    // 语音播报开着时，收到回复自动读出来
    if (voiceOn) speakText(buildSpokenText(data));
  } catch (e) {
    typing.remove();
    addAiMessage('<p>网络开小差了，请检查服务是否启动，然后重试～</p>');
  } finally {
    busy = false;
    sendBtn.disabled = false;
    inputEl.focus();
  }
}

// ---------------------------------------------------------------- 菜谱目录弹层
function renderStrokeChips(available) {
  if (strokeChipsReady || !available || !available.length) return;
  const box = $('strokeChips');
  box.innerHTML = ['<button class="stroke-chip" data-stroke="">全部</button>']
    .concat(available.map(n => `<button class="stroke-chip" data-stroke="${n}画">${n}画</button>`))
    .join('');
  box.querySelectorAll('.stroke-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      catalogState.q = btn.dataset.stroke;
      catalogState.page = 1;
      $('catalogSearch').value = btn.dataset.stroke;
      box.querySelectorAll('.stroke-chip').forEach(b => b.classList.toggle('active', b === btn));
      loadCatalog();
    });
  });
  strokeChipsReady = true;
}

async function loadCatalog() {
  const grid = $('catalogGrid');
  grid.innerHTML = '<div class="catalog-empty">正在翻开菜谱目录…</div>';
  const params = new URLSearchParams({
    q: catalogState.q, page: catalogState.page,
    size: catalogState.size, sort: catalogState.sort
  });
  try {
    const res = await fetch('/api/catalog?' + params.toString());
    const data = await res.json();
    catalogState.total = data.total;
    renderStrokeChips(data.available_strokes);
    const pages = Math.max(1, Math.ceil(data.total / data.size));
    if (catalogState.page > pages) { catalogState.page = pages; return loadCatalog(); }

    if (!data.items.length) {
      const hint = data.stroke_filter
        ? `暂时没有「首字 ${data.stroke_filter} 画」的菜式，点上面其他笔画试试～`
        : '没找到这道菜，换个关键词或编号试试～';
      grid.innerHTML = `<div class="catalog-empty">${hint}</div>`;
    } else {
      grid.innerHTML = data.items.map(item => {
        const isStd = item.source === 'standard';
        return `
          <button class="catalog-item"
                  data-code="${escapeHtml(item.code)}"
                  data-servings="${item.base_servings}"
                  data-unit="${escapeHtml(item.serving_unit)}">
            <span class="ci-top">
              <span class="ci-code">${escapeHtml(item.code)}</span>
              <span class="ci-stroke">首字 ${item.first_stroke} 画</span>
            </span>
            <span class="ci-emoji">${escapeHtml(item.emoji || '🍽️')}</span>
            <span class="ci-name">${escapeHtml(item.name)}</span>
            <span class="ci-meta">${escapeHtml(item.category || '')}${item.time ? ' · ' + escapeHtml(item.time) : ''}</span>
            <span class="ci-tag std">${isStd ? '传统菜 · 人工核对' : '馆藏'}</span>
          </button>`;
      }).join('');
      grid.querySelectorAll('.catalog-item').forEach(btn => {
        btn.addEventListener('click', () => {
          closeCatalog();
          sendMessage(`${btn.dataset.code} ${btn.dataset.servings}${btn.dataset.unit}`);
        });
      });
    }
    const strokes = data.items.map(i => i.first_stroke).filter(n => Number.isFinite(n));
    const range = strokes.length ? ` · 本页 ${Math.min(...strokes)}–${Math.max(...strokes)} 画` : '';
    $('catalogPageInfo').textContent = `第 ${data.page} / ${pages} 页 · 共 ${data.total} 道${range}`;
    $('catalogPrev').disabled = data.page <= 1;
    $('catalogNext').disabled = data.page >= pages;
  } catch (e) {
    grid.innerHTML = '<div class="catalog-empty">目录读取失败，请检查服务是否启动。</div>';
  }
}

function openCatalog() {
  $('catalogOverlay').hidden = false;
  document.body.style.overflow = 'hidden';
  loadCatalog();
}

function closeCatalog() {
  $('catalogOverlay').hidden = true;
  document.body.style.overflow = '';
}

// ---------------------------------------------------------------- 常驻目录速览
async function loadMiniCatalog() {
  const box = $('miniCatalogList');
  try {
    const res = await fetch('/api/catalog?size=6&sort=stroke');
    const data = await res.json();
    box.innerHTML = data.items.map(item => `
      <button class="mini-item" data-code="${escapeHtml(item.code)}"
              data-servings="${item.base_servings}" data-unit="${escapeHtml(item.serving_unit)}">
        <span class="mini-code">${escapeHtml(item.code)}</span>
        <span class="mini-name">${escapeHtml(item.name)}</span>
        <span class="mini-stroke">${item.first_stroke}画</span>
      </button>`).join('');
    box.querySelectorAll('.mini-item').forEach(btn => {
      btn.addEventListener('click', () =>
        sendMessage(`${btn.dataset.code} ${btn.dataset.servings}${btn.dataset.unit}`));
    });
  } catch (e) {
    box.innerHTML = '<span style="font-size:11px;color:#8b9bb0">目录读取失败</span>';
  }
}

$('catalogBtn').addEventListener('click', openCatalog);
$('miniCatalogMore').addEventListener('click', () => {
  catalogState.q = '';
  catalogState.page = 1;
  $('catalogSearch').value = '';
  $('strokeChips').querySelectorAll('.stroke-chip').forEach(b => b.classList.remove('active'));
  openCatalog();
});
$('catalogClose').addEventListener('click', closeCatalog);
$('catalogOverlay').addEventListener('click', (e) => {
  if (e.target === $('catalogOverlay')) closeCatalog();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('catalogOverlay').hidden) closeCatalog();
});
$('catalogSearchBtn').addEventListener('click', () => {
  catalogState.q = $('catalogSearch').value.trim();
  catalogState.page = 1;
  loadCatalog();
});
$('catalogSearch').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    catalogState.q = $('catalogSearch').value.trim();
    catalogState.page = 1;
    loadCatalog();
  }
});
$('catalogSort').addEventListener('change', (e) => {
  catalogState.sort = e.target.value;
  catalogState.page = 1;
  loadCatalog();
});
$('catalogPrev').addEventListener('click', () => { if (catalogState.page > 1) { catalogState.page--; loadCatalog(); } });
$('catalogNext').addEventListener('click', () => { catalogState.page++; loadCatalog(); });

// ---------------------------------------------------------------- 事件绑定
sendBtn.addEventListener('click', () => sendMessage(inputEl.value));
inputEl.addEventListener('input', autoResize);
inputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage(inputEl.value);
  }
});
document.querySelectorAll('.sample-chip').forEach(chip => {
  chip.addEventListener('click', () => sendMessage(chip.dataset.text));
});

// 网页上直接配置华为云 MaaS API Key（写入 maas_key.txt，即时生效）
$('keyBtn').addEventListener('click', async () => {
  const current = await fetch('/api/status').then(r => r.json()).catch(() => ({}));
  const hint = current.maas_configured
    ? '当前已配置 Key，输入新 Key 会覆盖旧配置。'
    : '粘贴 API Key（sk- 开头，DeepSeek 官方平台或华为云 MaaS 均可，只在创建时显示一次）。';
  const key = prompt(hint + '\n\nAPI Key：', '');
  if (!key) return;
  const model = prompt(
    '模型名（照抄控制台「调用说明」里的 model；回车用默认值）：',
    current.model || 'deepseek-v4.1-flash'
  );
  const endpoint = prompt(
    '接口地址（回车=DeepSeek 官方 API；用华为云 MaaS 时填 https://api-ap-southeast-1.modelarts-maas.com/openai/v1/chat/completions）：',
    current.endpoint || 'https://api.deepseek.com/chat/completions'
  );
  try {
    const res = await fetch('/api/config_key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: key.trim(),
        model: (model || '').trim(),
        endpoint: (endpoint || '').trim()
      })
    });
    const d = await res.json();
    if (d.ok) {
      alert('✅ 华为云 MaaS 已接入！模型：' + d.model + '\n页面即将刷新。');
      location.reload();
    } else {
      alert('❌ 配置失败：' + (d.error || '未知错误'));
    }
  } catch (e) {
    alert('❌ 请求失败：' + e);
  }
});

// 状态检测 + 目录总数
(async function checkStatus() {
  try {
    const res = await fetch('/api/status');
    const data = await res.json();
    if (data.maas_configured) {
      const engine = (data.endpoint || '').includes('deepseek') ? 'DeepSeek 官方 API' : '华为云 MaaS';
      window.AI_ENGINE = engine;
      $('status').classList.add('maas');
      $('statusText').textContent = `AI 已连接 · ${engine} · ${data.model}`;
      $('engineTagline').textContent = `AZULEJO KITCHEN · ${engine} 驱动`;
    } else {
      $('statusText').textContent = '演示模式 · 待接入华为云 MaaS';
    }
    const total = data.total_recipes || 0;
    $('catalogCount').innerHTML = `菜谱库 <strong>${total}</strong> 道`;
    $('welcomeCount').textContent = total + ' 道';
    $('catalogSubtitle').textContent =
      `共 ${total} 道真实澳门传统菜 · 逐字笔画排序 · 编号 ${data.code_first} ～ ${data.code_last}`;
    $('footerCount').textContent =
      `${total} 道传统菜 · 传统做法 + 安全提醒 · 核心 AI：${window.AI_ENGINE || 'AI 大模型'}`;
    $('miniCatalogHint').textContent =
      `编号 ${data.code_first} ～ ${data.code_last}，输入编号即可查询；目录外菜交 ${window.AI_ENGINE || 'AI 大模型'} 检索。`;
  } catch {
    $('statusText').textContent = '未连接服务';
    $('catalogCount').textContent = '菜谱库读取失败';
  }
  loadMiniCatalog();
})();

// 演示直达：#catalog 打开目录；#ai=菜名 自动发送一条库外查询
if (window.location.hash === '#catalog') {
  openCatalog();
} else if (window.location.hash.startsWith('#ai=')) {
  const demoText = decodeURIComponent(window.location.hash.slice(4));
  if (demoText) setTimeout(() => sendMessage(demoText), 350);
}

inputEl.focus();
