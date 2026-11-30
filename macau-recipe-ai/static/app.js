// 澳門風味 · 豆包式聊天交互 + 筆畫目錄
const $ = (id) => document.getElementById(id);
const messagesEl = $('messages');
const inputEl = $('userInput');
const sendBtn = $('sendBtn');
let busy = false;
// 上下文承接：記住最近一次成功返回嘅食譜請求，等「少鹽少糖」呢類短句可以接住上一道菜
let lastRecipeContext = null;
let catalogState = { q: '', category: '', page: 1, size: 24, sort: 'stroke', total: 0 };
let strokeChipsReady = false;
let categoriesReady = false;

function nowTime() {
  return new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

function escapeHtml(str) {
  return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function scrollBottom() {
  // 純滾動，唔改跟隨狀態：用戶往上睇時唔會被呢個函數鎖死喺底部
  const prev = messagesEl.style.scrollBehavior;
  messagesEl.style.scrollBehavior = 'auto';
  messagesEl.scrollTop = messagesEl.scrollHeight;
  messagesEl.style.scrollBehavior = prev;
}

// 新消息出現時強制跟隨（打字 tick 唔會用呢個，避免同用戶上拉對抗）
function forceScrollBottom() {
  followPinned = true;
  scrollBottom();
}

// 跟隨底部：只有當用戶本身停喺底部附近先自動滾；
// 用戶往上拉咗（睇返之前內容）就唔好再拉佢落嚟。
let followPinned = true;
function followBottom() {
  if (!followPinned) return;
  scrollBottom();
}

// 監聽滾動：偵測「向上滾」即刻暫停跟隨（唔使等離開 90px，
// 否則打字 tick 每 14~34ms 拉一次底，用戶永遠累積唔到距離被鎖死）。
// 程式滾動方向向下（top 增大），唔會誤觸暫停；用戶滾返底部附近自動恢復跟隨。
let lastScrollTop = messagesEl.scrollTop;
function watchScrollPin() {
  const top = messagesEl.scrollTop;
  if (top < lastScrollTop - 1) followPinned = false; // 向上滾 = 想睇之前內容
  lastScrollTop = top;
  const gap = messagesEl.scrollHeight - top - messagesEl.clientHeight;
  if (gap < 90) followPinned = true; // 已喺底部附近 → 恢復跟隨
}
messagesEl.addEventListener('scroll', watchScrollPin, { passive: true });

function autoResize() {
  inputEl.style.height = 'auto';
  inputEl.style.height = Math.min(inputEl.scrollHeight, 120) + 'px';
}

// ---------------------------------------------------------------- 語音播報（TTS · 邊聽邊煮）
const MIC_PLACEHOLDER = '比如：我要做6個葡式蛋撻，少油一點…';
const SPEAK_KEY = 'macau-voice-on';
const ttsSupported = 'speechSynthesis' in window;
const speakBtn = $('speakBtn');
let voiceOn = false;
try { voiceOn = ttsSupported && localStorage.getItem(SPEAK_KEY) === '1'; } catch (_) {}

let zhVoice = null;
function pickVoice() {
  const vs = speechSynthesis.getVoices();
  // 粵語（zh-HK / yue）優先，其次任何中文聲音
  return vs.find(v => /zh[-_](hk|mo)|yue|\u7cb5|\u7ca4|cantonese/i.test(v.lang + ' ' + v.name))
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
  speakBtn.title = voiceOn ? '語音播報：開（點擊關閉）' : '語音播報：關（點擊開啓）';
}
if (!ttsSupported && speakBtn) speakBtn.hidden = true; else updateSpeakBtn();

speakBtn.addEventListener('click', () => {
  voiceOn = !voiceOn;
  try { localStorage.setItem(SPEAK_KEY, voiceOn ? '1' : '0'); } catch (_) {}
  if (!voiceOn) stopSpeak();
  updateSpeakBtn();
});

// 把 AI 回復轉成適合朗讀的文本：guide 讀全文；推薦讀開場 + 逐道菜名；食譜讀開場白 + 製作步驟
function buildSpokenText(data) {
  if (!data) return '';
  if (data.type === 'recommend') {
    const names = (data.items || []).map((x, i) => `第${i + 1}道，${x.name}`).join('；');
    const ingPart = data.ingredient ? `您提到的食材為${data.ingredient}。` : '';
    return `${ingPart}${data.reply || '為您推薦數道菜式。'} ${names}。點選所需菜式即可取得完整食譜。`;
  }
  if (data.type === 'guide') return data.reply || '';
  const steps = Array.isArray(data.steps) ? data.steps : [];
  const stepPart = steps.map((s, i) => `第${i + 1}步，${s}`).join('。');
  return `${data.reply || '食譜如下。'}${stepPart ? ' 製作步驟：' + stepPart + '。' : ''}注意事項請參閱畫面上的過敏原與特殊人群提示。`;
}

// ---------------------------------------------------------------- 語音輸入（Web Speech API · 手動開關）
// 按一下 🎤 開始持續聆聽，講完再按一下 🎤 停止並發送（唔會中途自己斷）
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
const micBtn = $('micBtn');
let recog = null, listening = false, recogErrored = false;

if (SpeechRec && micBtn) {
  recog = new SpeechRec();
  recog.lang = 'zh-HK';            // 粵語優先，普通話也識
  recog.interimResults = true;
  recog.continuous = true;         // 持續模式：停頓唔會斷

  const resetMic = () => {
    listening = false;
    micBtn.classList.remove('listening');
    inputEl.placeholder = MIC_PLACEHOLDER;
  };
  recog.onstart = () => {
    listening = true;
    recogErrored = false;
    micBtn.classList.add('listening');
    inputEl.placeholder = '正在聽你講話…講完再按一次 🎤 發送';
    stopSpeak(); // 播報暫停，避免麥克風聽到自己把AI説的話
  };
  recog.onerror = (e) => {
    recogErrored = true;
    resetMic();
    if (e.error === 'not-allowed') {
      addAiMessage('<p>🎤 麥克風權限遭拒絕，請於瀏覽器網址列右側的鎖頭圖示允許「麥克風」，再按一次 🎤。</p>');
    } else if (e.error === 'no-speech') {
      addAiMessage('<p>🎤 冇聽到你講話呀，再按一次 🎤 慢慢講。</p>');
    } else if (e.error !== 'aborted') {
      addAiMessage('<p>🎤 語音辨識發生異常，可改用文字輸入。</p>');
    }
  };
  recog.onend = () => {
    // 手動停止或識別自動結束時：把聽到嘅內容發送出去
    const text = (inputEl.value || '').trim();
    resetMic();
    if (recogErrored) { inputEl.value = ''; autoResize(); return; }
    if (!text) {
      addAiMessage('<p>🎤 未擷取到語音內容，請再按一次 🎤 並清晰說明。</p>');
      return;
    }
    // 語音辨識有時會把整句聽成「而已」「嗰個」等碎片。太短嘅結果先填入輸入框畀用戶核對，
    // 唔好直接發送——否則會生成一張奇怪嘅假食譜卡。真係想查 2 字菜名，按发送即可。
    const cjkCount = (text.match(/[\u4e00-\u9fff]/g) || []).length;
    if (cjkCount <= 2 && text.length <= 4) {
      inputEl.value = text;
      autoResize();
      inputEl.focus();
      addAiMessage(
        '<p>🎤 似乎只聽到「' + escapeHtml(text) +
        '」幾個字，可能聽錯咗。已填入輸入框，請核對或修改後再按发送。</p>'
      );
      return;
    }
    sendMessage(text);
  };
  recog.onresult = (e) => {
    // continuous 模式：每次都從全部結果重建，已講完的 + 正在講的
    let finalText = '', interim = '';
    for (let i = 0; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) finalText += t; else interim += t;
    }
    inputEl.value = (finalText + interim).trim();
    autoResize();
  };
  micBtn.addEventListener('click', () => {
    if (listening) { recog.stop(); return; } // 停止後 onend 裏發送
    try { recog.start(); } catch (_) {}
  });
} else if (micBtn) {
  micBtn.hidden = true; // 瀏覽器不支持就隱藏按鈕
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
  forceScrollBottom();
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
  forceScrollBottom();
  return el;
}

function buildRecipeHTML(data) {
  const r = data.recipe;
  const isAi = r.source === 'ai_search';
  const meta = data.search_meta || null;
  const sections = Array.isArray(data.sections) && data.sections.length ? data.sections : null;
  const macauRef = data.macau_ref || null;
  const ingredients = r.ingredients.map(ing => `
    <tr>
      <td><span>${escapeHtml(ing.name)}</span><span class="ing-note">${escapeHtml(ing.note || '')}</span></td>
      <td class="ing-amount">${ing.amount} ${escapeHtml(ing.unit || '克')}</td>
    </tr>`).join('');
  // 步驟圖：後端按已生成檔案回傳地址，冇圖嘅步驟就純文字
  const stepImgs = Array.isArray(data.step_images) ? data.step_images : [];
  const stepsWithImgs = (data.steps || []).map((s, i) =>
    `<li>${escapeHtml(s)}</li>` +
    (stepImgs[i]
      ? `<img class="step-img" src="${escapeHtml(stepImgs[i])}" alt="步驟${i + 1}示意圖" loading="lazy">`
      : '')
  ).join('');
  const steps = stepsWithImgs;
  const tips = (data.tips || []).map(t => `<li>${escapeHtml(t)}</li>`).join('');

  // 所需廚具：依烹飪步驟推斷，置於食材清單旁供事先準備
  const tools = Array.isArray(data.tools) ? data.tools : [];
  const toolsBox = tools.length ? `
    <div class="tools-box">
      <span class="tools-label">所需廚具</span>
      ${tools.map(t => `<span class="tool-chip">${escapeHtml(t)}</span>`).join('')}
    </div>` : '';

  // 少鹽少糖調整：逐一列出減量比例、替換原因與健康替代方案
  const diet = data.diet_adjustment || null;
  const dietBox = diet ? `
    <div class="diet-box">
      <div class="diet-title">少鹽少糖調整</div>
      <p class="diet-summary">${escapeHtml(diet.summary || '')}</p>
      ${(diet.reductions || []).length
        ? `<ul class="diet-list">${diet.reductions.map(x => `<li><strong>${escapeHtml(x.item)}</strong>：${escapeHtml(x.original)} → ${escapeHtml(x.adjusted)}（${escapeHtml(x.ratio)}）；${escapeHtml(x.reason)}</li>`).join('')}</ul>`
        : ''}
      ${(diet.substitutes || []).length
        ? `<ul class="diet-list">${diet.substitutes.map(x => `<li>替代方案：${escapeHtml(x)}</li>`).join('')}</ul>`
        : ''}
      ${diet.note ? `<p class="diet-note">${escapeHtml(diet.note)}</p>` : ''}
    </div>` : '';

  let badgeText, badgeClass;
  const engineLabel = window.AI_ENGINE || 'AI 引擎';
  if (isAi) {
    if (data.mode === 'maas_search') {
      badgeText = `✦ ${engineLabel} · AI 檢索生成`; badgeClass = 'maas';
    } else if (data.mode === 'maas_search_fallback') {
      badgeText = '⚠ AI 兜底 · 本地推導'; badgeClass = 'demo';
    } else {
      badgeText = '本地推導估算'; badgeClass = 'demo';
    }
  } else {
    badgeText = data.mode === 'maas'
      ? `✦ ${engineLabel} · AI 生成`
      : (data.mode === 'maas_fallback' ? '⚠ AI 兜底 · 標準配方' : '標準配方');
    badgeClass = data.mode === 'maas' ? 'maas' : 'demo';
  }
  const fallback = data.fallback_reason
    ? `<div style="font-size:10px;color:#9aabc0;margin-top:6px">${escapeHtml(data.fallback_reason)}</div>`
    : '';

  let srcBadge;
  if (isAi) {
    srcBadge = sections
      ? '<span class="src-badge ai">目錄外菜式 · 依菜名正確生成標準做法 · 附澳門風味變化（可選）</span>'
      : `<span class="src-badge ai">目錄外菜式 · ${escapeHtml(engineLabel)} 即時生成配方（估算）</span>`;
  } else {
    srcBadge = '<span class="src-badge standard">澳門傳統菜 · 人工核對克數與傳統做法</span>';
  }

  const codeTag = isAi
    ? '<span class="recipe-code ai-tag">AI 檢索 · 無目錄編號</span>'
    : (r.code ? `<span class="recipe-code">${escapeHtml(r.code)}</span>` : '');
  const strokeTag = r.first_stroke ? ` · 首字 ${r.first_stroke} 畫` : '';
  // meta.time 模型已会带「约」，唔好再喺前面加多次「約 」，避免「約約 60 分鐘」
  const rawTime = (meta && meta.time) ? String(meta.time).replace(/^[约約]\s*/, '') : '';
  const timeTag = rawTime
    ? ` · 約 ${escapeHtml(rawTime)}${meta.difficulty ? ' · ' + escapeHtml(meta.difficulty) : ''}`
    : '';

  // 傳統做法優先；庫外菜沒有考據時顯示「烹飪技巧」
  const traditionText = (r.tradition || '').trim();
  const traditionLabel = isAi || !traditionText
    ? '烹飪技巧（非傳統做法）'
    : '傳統做法';
  const traditionBox = traditionText ? `
    <div class="tradition-box ${isAi ? 'technique' : ''}">
      <div class="tb-label">${traditionLabel}</div>
      <p>${escapeHtml(traditionText)}</p>
    </div>` : '';

  // 注意事項：僅列過敏原與特殊人群禁忌，不寫一般常識性安全提醒
  const safety = r.safety || {};
  const allergyList = (safety.allergens || []).map(a => `<span class="allergen-chip">${escapeHtml(a)}</span>`).join('');
  const peopleText = (safety.people || '').trim();
  const safetyBox = `
    <div class="safety-box">
      <div class="sb-title">⚠️ 過敏原與特殊人群注意事項</div>
      <div class="sb-allergens"><strong>過敏原</strong>${allergyList || '<span class="allergen-chip">請依個人過敏史核對</span>'}</div>
      ${peopleText ? `<div class="safety-row"><strong>特殊人群</strong><span>${escapeHtml(peopleText)}</span></div>` : ''}
    </div>`;

  const refChips = (meta && meta.references || []).map(ref =>
    `<span class="ai-ref">${escapeHtml(ref.name)}${ref.code ? ' · ' + escapeHtml(ref.code) : ''}</span>`
  ).join('');
  const sourceChips = (meta && meta.sources || []).map(s =>
    `<span class="ai-ref src">📖 ${escapeHtml(s)}</span>`
  ).join('');
  const aiBox = (isAi && meta) ? `
    <div class="ai-search-box">
      <p class="ai-line">🔎 <strong>依菜名即時生成</strong>「${escapeHtml(meta.query)}」· 引擎：${escapeHtml(meta.engine)}</p>
      ${meta.verified ? '<p class="ai-line">✅ 已對照公開食譜資料核實主體做法（出處如下），避免借其它菜式亂改主料：</p>' : ''}
      ${sourceChips ? `<div class="ai-refs">${sourceChips}</div>` : ''}
      ${refChips
        ? `<p class="ai-line">目錄內相關傳統菜（僅作風味參考，並非此菜做法）：</p><div class="ai-refs">${refChips}</div>`
        : '<p class="ai-line">目錄內無高度相似菜式 · 已完全依菜名本身的標準做法生成</p>'}
      <p class="ai-caveat ${meta.ai_active ? 'active' : ''}">${meta.ai_active ? 'ℹ️' : '⚠️'} ${escapeHtml(meta.caveat)}</p>
    </div>` : '';

  // 庫外菜：兩份做法各佔一個 .rp，逐段浮現；目錄內菜沿用單一段落
  const stepSection = sections
    ? sections.map((s, i) => `
      <div class="rp">
        <div class="sec-label">${i === 0 ? '①' : '②'} ${escapeHtml(s.label)}</div>
        ${s.note ? `<p class="sec-note">${escapeHtml(s.note)}</p>` : ''}
        <ol class="step-list">${(s.steps || []).map(x => `<li>${escapeHtml(x)}</li>`).join('')}</ol>
        ${(i === 0 && macauRef) ? `<button type="button" class="twist-ref" data-code="${escapeHtml(macauRef.code)}">📖 查看 ${escapeHtml(macauRef.name)} 的完整傳統食譜（${escapeHtml(macauRef.code)}）→</button>` : ''}
      </div>`).join('')
    : `<div class="rp">
      <div class="sec-label">製作步驟</div>
      <ol class="step-list">${steps}</ol>
    </div>`;

  // 每個部分包一層 .rp，前端會逐個浮現（豆包式分段展示）
  return `
    <div class="rp">
      <div class="recipe-title"><span class="r-emoji">${r.emoji || '🍽️'}</span>${escapeHtml(r.name)}</div>
      <div class="recipe-meta">${codeTag}${escapeHtml(r.category || '')} · 已按 ${r.servings} ${escapeHtml(r.serving_unit)} ${isAi ? '估算' : '精確換算'} · 基準 ${r.base_servings} ${escapeHtml(r.serving_unit)}${strokeTag}${timeTag}</div>
    </div>
    ${aiBox ? `<div class="rp">${aiBox}</div>` : ''}
    <div class="rp">${safetyBox}</div>
    <div class="rp">
      <div class="sec-label">食材清單${isAi ? (meta && meta.estimated ? '（AI 估算用量，請按實際核對）' : '') : ''}${isAi && data.ings_note ? `<span class="ing-note">${escapeHtml(data.ings_note)}</span>` : ''}</div>
      ${toolsBox}
      ${ingredients
        ? `<table class="ing-table"><tbody>${ingredients}</tbody></table>`
        : '<div class="tips-box"><ul><li>此菜式暫未提供估算食材用量，建議參考同類傳統菜的份量再按實際調整。</li></ul></div>'}
    </div>
    ${dietBox ? `<div class="rp">${dietBox}</div>` : ''}
    ${stepSection}
    ${traditionBox ? `<div class="rp">${traditionBox}</div>` : ''}
    <div class="rp">
      <div class="sec-label">注意事項（過敏原與特殊人群）</div>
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

// 結構化推薦：每道菜一張卡，標題講清楚「推薦咗乜」，點一下直接出完整食譜
// 食材模式會明確標出「用到：雞腿肉」等硬證據，杜絕「講雞肉卻推薦朱古力西多脆」
function buildRecommendHTML(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  const ing = data.ingredient || '';
  const cards = items.map(it => `
    <button type="button" class="rp rec-item"
            data-code="${escapeHtml(it.code)}" data-name="${escapeHtml(it.name)}"
            aria-label="查看 ${escapeHtml(it.name)} 的完整食譜">
      <span class="rec-emoji">${escapeHtml(it.emoji || '🍽️')}</span>
      <span class="rec-body">
        <span class="rec-name">${escapeHtml(it.name)}</span>
        <span class="rec-meta"><span class="rec-code">${escapeHtml(it.code)}</span>${escapeHtml(it.category || '')}${it.time ? ' · ' + escapeHtml(it.time) : ''}</span>
        <span class="rec-reason">${escapeHtml(it.reason || '')}</span>
        ${it.match ? `<span class="rec-match">✅ 用到：${escapeHtml(it.match)}</span>` : ''}
      </span>
      <span class="rec-go">看食譜 <b>→</b></span>
    </button>`).join('');
  const improv = (!items.length && data.fallback_prompt)
    ? `<button type="button" class="rp rec-improv" data-text="${escapeHtml(data.fallback_prompt)}">${escapeHtml(data.fallback_label || '✨ 即興配一道澳門風味菜')}</button>`
    : '';
  const headTitle = ing
    ? `用【${escapeHtml(ing)}】為你推薦 ${items.length} 道`
    : `今日為你推薦 ${items.length} 道`;
  const headSub = ing
    ? (items.length
        ? `全部真係用到${escapeHtml(ing)} · 點一下即刻出完整食譜`
        : `目錄中暫無以${escapeHtml(ing)}為主料的傳統菜 · 不作無關推薦`)
    : '全部來自澳門傳統菜目錄 · 點選即可取得完整食譜';
  return `
    <div class="rp rec-head">
      <span class="rec-head-icon">🍽️</span>
      <div>
        <div class="rec-head-title">${headTitle}</div>
        <div class="rec-head-sub">${headSub}</div>
      </div>
    </div>
    ${cards}
    ${improv}
    <div class="rp rec-foot">💡 亦可直接輸入菜名或編號（例如「我想做6個葡式蛋撻」「MC-0131」）。</div>`;
}

// 事件委託：推薦卡 / 「查看完整傳統食譜」/ 「即興配」動態注入，統一喺消息區監聽
messagesEl.addEventListener('click', (e) => {
  const improv = e.target.closest && e.target.closest('.rec-improv');
  if (improv && !busy) {
    e.stopPropagation();
    sendMessage(improv.dataset.text || '');
    return;
  }
  const btn = e.target.closest && e.target.closest('.rec-item, .twist-ref');
  if (!btn || busy) return;
  e.stopPropagation();
  const code = btn.dataset.code;
  const name = btn.dataset.name || '';
  sendMessage(code || `我想做${name}`, name ? `我想做${name}` : undefined);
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
  forceScrollBottom();
}

// ---------------------------------------------------------------- 打字機逐字輸出（豆包式）
const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// 把 text 逐字寫入 el；返回「立即完成」函數（點擊跳過用），純展示時返回 null
function typeText(el, text, onDone) {
  if (REDUCED_MOTION || !text) {
    el.textContent = text || '';
    if (onDone) onDone();
    return null;
  }
  // 豆包式穩定節奏：每字約 14~34ms，整段從頭到尾都係逐字出，唔會前慢後彈
  const delay = Math.max(14, Math.min(34, Math.round(2600 / Math.max(text.length, 1))));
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
    followBottom();
    if (i < text.length) timer = setTimeout(step, delay);
    else { cursor.remove(); done = true; if (onDone) onDone(); }
  };
  timer = setTimeout(step, delay);
  return finish;
}

// 卡片豆包式輸出：逐節追加（邊彈邊設計），每節出現後先打該節標題、
// 再逐字補回食材／步驟／貼士文字。唔會預先放好成副空骨架。
// 返回「立即完成」函數（點擊跳過用）。
function streamCard(cardEl, cardHTML, onDone) {
  if (REDUCED_MOTION || !cardHTML) {
    cardEl.innerHTML = cardHTML;
    if (onDone) onDone();
    return null;
  }
  const tpl = document.createElement('div');
  tpl.innerHTML = cardHTML;
  const sections = Array.from(tpl.children);
  const totalText = (tpl.textContent || '').length;
  const delay = Math.max(10, Math.min(30, Math.round(18000 / Math.max(totalText, 1))));
  const cursor = document.createElement('span');
  cursor.className = 'type-cursor';

  let si = 0, ni = 0, ci = 0, done = false, timer = null;
  let nodes = null, full = null;

  const collectTextNodes = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        return (n.nodeValue && n.nodeValue.trim())
          ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    const list = [];
    while (walker.nextNode()) list.push(walker.currentNode);
    return list;
  };

  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    if (cursor.parentNode) cursor.remove();
    cardEl.innerHTML = cardHTML; // 直接補完全部內容
    followPinned = true;
    scrollBottom();
    if (onDone) onDone();
  };

  // 追加下一節；無文字嘅節（圖片／徽標）直接過，有文字嘅節清空後逐字打
  const startNextSection = () => {
    while (si < sections.length) {
      const sec = sections[si++];
      nodes = collectTextNodes(sec);
      full = nodes.map(n => n.nodeValue);
      cardEl.appendChild(sec);
      if (nodes.length) {
        ni = 0; ci = 0;
        nodes.forEach(n => { n.nodeValue = ''; });
        if (followPinned) sec.scrollIntoView({ block: 'start', behavior: 'auto' });
        return true;
      }
      // 空節即刻顯示（例如卡頭圖標），繼續下一節
    }
    return false;
  };

  const step = () => {
    if (done) return;
    const node = nodes[ni];
    ci++;
    node.nodeValue = full[ni].slice(0, ci);
    if (node.nextSibling) node.parentNode.insertBefore(cursor, node.nextSibling);
    else node.parentNode.appendChild(cursor);
    followBottom();
    if (ci >= full[ni].length) { ni++; ci = 0; }
    if (ni < nodes.length) { timer = setTimeout(step, delay); return; }
    // 本節打完：游標收起，稍停一拍再追加下一節
    if (cursor.parentNode) cursor.remove();
    if (startNextSection()) { timer = setTimeout(step, 140); return; }
    done = true;
    followBottom();
    if (onDone) onDone();
  };

  if (!sections.length) {
    cardEl.innerHTML = cardHTML;
    if (onDone) onDone();
    return null;
  }
  startNextSection();
  timer = setTimeout(step, delay);
  return finish;
}

// AI 消息：先逐字打出回復文字，然後食譜卡片的全部文字也逐字補回；點擊氣泡可跳過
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
        ${ttsSupported ? '<button type="button" class="speak-one" title="讀出這條回復">🔊</button>' : ''}
      </div>
    </div>`;
  messagesEl.appendChild(el);
  forceScrollBottom();

  const toSpeak = spokenText != null ? spokenText : (replyText || '');
  const speakOne = el.querySelector('.speak-one');
  if (speakOne && toSpeak) {
    speakOne.addEventListener('click', (ev) => {
      ev.stopPropagation(); // 不要觸發「點擊跳過動畫」
      speakText(toSpeak);
    });
  } else if (speakOne) {
    speakOne.hidden = true;
  }

  const textEl = el.querySelector('.stream-text');
  const cardEl = el.querySelector('.recipe-card');
  let cardDone = false;
  let skip = false;
  let cardTextFinish = null;

  // 滾動錨定到卡片頂部（而不是跳到最底）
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
    // 用戶往上睇緊舊內容時，唔好強制錨定卡片頂部拉走佢
    if (followPinned || instant || skip) {
      anchorCardTop();
      followPinned = true;
    }

    if (REDUCED_MOTION || instant || skip || !cardHTML) {
      cardEl.innerHTML = cardHTML;
      if (followPinned) scrollBottom();
      return;
    }
    // 豆包式：逐節追加（邊彈邊設計），每節文字逐字補回
    cardTextFinish = streamCard(cardEl, cardHTML);
  };

  const finish = typeText(textEl, replyText || '', () => revealCard(false));
  if (finish || cardHTML) {
    el.addEventListener('click', function onClick() {
      // 點擊跳過：回覆文字與卡片文字全部立即補完
      skip = true;
      if (finish) finish();
      if (!cardDone) revealCard(true);
      if (cardTextFinish) cardTextFinish();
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

async function sendMessage(text, displayText) {
  text = (text || '').trim();
  if (!text || busy) return;
  busy = true;
  sendBtn.disabled = true;
  // 气泡显示人类可读的菜名，实际发送仍可保留编号供后端精确识别
  addUserMessage(displayText || text);
  inputEl.value = '';
  autoResize();
  const typing = addTyping();

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text, context: lastRecipeContext }),
    });
    const data = await res.json();
    typing.remove();
    if (!res.ok) {
      addAiMessage(`<p>${escapeHtml(data.error || '發生異常，請重試。')}</p>`);
      return;
    }
    // 收到食譜就記住這次請求，之後用戶淨係講「少鹽少糖」都可以承接上下文
    if (data.type === 'recipe') {
      lastRecipeContext = {
        last_message: text,
        code: (data.recipe && data.recipe.code) || '',
        name: (data.recipe && data.recipe.name) || '',
      };
    }
    if (data.type === 'guide') {
      addAiMessageStream(data.reply || '', null, buildSpokenText(data));
    } else if (data.type === 'recommend') {
      addAiMessageStream(data.reply || '', buildRecommendHTML(data), buildSpokenText(data));
    } else {
      addAiMessageStream(data.reply || '好嘞，食譜來啦！', buildRecipeHTML(data), buildSpokenText(data));
    }
    // 語音播報開着時，收到回復自動讀出來
    if (voiceOn) speakText(buildSpokenText(data));
  } catch (e) {
    typing.remove();
    addAiMessage('<p>網路連線異常，請確認服務已啟動後重試。</p>');
  } finally {
    busy = false;
    sendBtn.disabled = false;
    inputEl.focus();
  }
}

// ---------------------------------------------------------------- 菜譜目錄彈層
function renderStrokeChips(available) {
  if (strokeChipsReady || !available || !available.length) return;
  const box = $('strokeChips');
  box.innerHTML = ['<button class="stroke-chip" data-stroke="">全部</button>']
    .concat(available.map(n => `<button class="stroke-chip" data-stroke="${n}畫">${n}畫</button>`))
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

async function renderCategories() {
  if (categoriesReady) return;
  const box = $('catalogCategories');
  try {
    const res = await fetch('/api/categories');
    const data = await res.json();
    const recipeTotal = data.recipe_total || (data.items || []).reduce((s, c) => s + (c.count || 0), 0);
    const all = `<button class="cat-chip ${catalogState.category ? '' : 'active'}" data-cat="">全部 <span>${recipeTotal}</span></button>`;
    // 人氣 Top 10：固定置頂，作为一个特殊分类（data-cat="__popular__"）
    const popular = `<button class="cat-chip popular-chip ${catalogState.category === '__popular__' ? 'active' : ''}" data-cat="__popular__">🔥 人氣 Top 10 <span>10</span></button>`;
    box.innerHTML = popular + all + data.items.map(c => `
      <button class="cat-chip ${catalogState.category === c.name ? 'active' : ''}" data-cat="${escapeHtml(c.name)}">
        ${escapeHtml(c.name)} <span>${c.count}</span>
      </button>`).join('');
    box.querySelectorAll('.cat-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        catalogState.category = btn.dataset.cat;
        catalogState.page = 1;
        box.querySelectorAll('.cat-chip').forEach(b => b.classList.toggle('active', b === btn));
        loadCatalog();
      });
    });
    categoriesReady = true;
  } catch (e) {
    box.innerHTML = '<div class="catalog-empty">分類載入失敗</div>';
  }
}

async function loadCatalog() {
  const grid = $('catalogGrid');
  grid.innerHTML = '<div class="catalog-empty">正在翻開菜譜目錄…</div>';
  // 人氣 Top 10 特殊分類：改用 /api/popular，顯示排名角標
  if (catalogState.category === '__popular__') {
    try {
      const res = await fetch('/api/popular?limit=10');
      const data = await res.json();
      catalogState.total = data.total;
      const items = data.items || [];
      grid.innerHTML = items.length ? items.map((item, idx) => `
        <button class="catalog-item popular-item"
                data-code="${escapeHtml(item.code)}"
                data-name="${escapeHtml(item.name)}"
                data-servings="${item.base_servings}" data-unit="${escapeHtml(item.serving_unit)}">
          <span class="ci-photo"><img src="${escapeHtml(item.image || ('/api/dish-image/' + item.code))}" alt="${escapeHtml(item.name)}" loading="lazy"><span class="popular-rank">${idx + 1}</span></span>
          <span class="ci-info">
            <span class="ci-name">${escapeHtml(item.name)}</span>
            <span class="ci-code">${escapeHtml(item.code)}</span>
            <span class="ci-meta">人氣排名第 ${idx + 1} 位${item.category ? ' · ' + escapeHtml(item.category) : ''}</span>
            <span class="ci-tag std">🔥 人氣菜式</span>
          </span>
        </button>`).join('') : '<div class="catalog-empty">人氣菜式暫時未能載入。</div>';
      grid.querySelectorAll('.catalog-item').forEach(btn => {
        btn.addEventListener('click', () => {
          closeCatalog();
          sendMessage(`${btn.dataset.code} ${btn.dataset.servings}${btn.dataset.unit}`,
                      `${btn.dataset.name || btn.dataset.code} ${btn.dataset.servings}${btn.dataset.unit}`);
        });
      });
      $('catalogPageInfo').textContent = `人氣菜式 Top 10 · 共 ${items.length} 道`;
      $('catalogPrev').disabled = true;
      $('catalogNext').disabled = true;
    } catch (e) {
      grid.innerHTML = '<div class="catalog-empty">人氣菜式讀取失敗，請檢查服務是否啓動。</div>';
    }
    return;
  }
  const params = new URLSearchParams({
    q: catalogState.q, category: catalogState.category, page: catalogState.page,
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
        ? `暫時沒有「首字 ${data.stroke_filter} 畫」的菜式，可點選其他筆畫瀏覽。`
        : '未找到符合的菜式，請更換關鍵詞或編號。';
      grid.innerHTML = `<div class="catalog-empty">${hint}</div>`;
    } else {
      grid.innerHTML = data.items.map(item => {
        const isStd = item.source === 'standard';
        return `
          <button class="catalog-item"
                  data-code="${escapeHtml(item.code)}"
                  data-name="${escapeHtml(item.name)}"
                  data-servings="${item.base_servings}"
                  data-unit="${escapeHtml(item.serving_unit)}">
            <span class="ci-photo"><img src="${escapeHtml(item.image || ('/api/dish-image/' + item.code))}" alt="${escapeHtml(item.name)}" loading="lazy"></span>
            <span class="ci-info">
              <span class="ci-name">${escapeHtml(item.name)}</span>
              <span class="ci-code">${escapeHtml(item.code)}</span>
              <span class="ci-meta">${escapeHtml(item.category || '')}${item.time ? ' · ' + escapeHtml(item.time) : ''}</span>
              <span class="ci-stroke">首字 ${item.first_stroke} 畫${item.difficulty ? ' · ' + escapeHtml(item.difficulty) : ''}</span>
              <span class="ci-tag std">${isStd ? '傳統菜 · 人工核對' : '館藏'}</span>
            </span>
          </button>`;
      }).join('');
      grid.querySelectorAll('.catalog-item').forEach(btn => {
        btn.addEventListener('click', () => {
          closeCatalog();
          sendMessage(`${btn.dataset.code} ${btn.dataset.servings}${btn.dataset.unit}`,
                      `${btn.dataset.name || btn.dataset.code} ${btn.dataset.servings}${btn.dataset.unit}`);
        });
      });
    }
    const strokes = data.items.map(i => i.first_stroke).filter(n => Number.isFinite(n));
    const range = strokes.length ? ` · 本頁 ${Math.min(...strokes)}–${Math.max(...strokes)} 畫` : '';
    $('catalogPageInfo').textContent = `第 ${data.page} / ${pages} 頁 · 共 ${data.total} 道${range}`;
    $('catalogPrev').disabled = data.page <= 1;
    $('catalogNext').disabled = data.page >= pages;
  } catch (e) {
    grid.innerHTML = '<div class="catalog-empty">目錄讀取失敗，請檢查服務是否啓動。</div>';
  }
}

function openCatalog() {
  $('catalogOverlay').hidden = false;
  document.body.style.overflow = 'hidden';
  renderCategories();
  loadCatalog();
}

function closeCatalog() {
  $('catalogOverlay').hidden = true;
  document.body.style.overflow = '';
}

$('catalogBtn').addEventListener('click', openCatalog);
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

// ---------------------------------------------------------------- 事件綁定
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

// 狀態檢測 + 目錄總數
(async function checkStatus() {
  try {
    const res = await fetch('/api/status');
    const data = await res.json();
    if (data.maas_configured) {
      const ep = data.endpoint || '';
      const engine = ep.includes('modelarts-maas.com') ? '華為雲 MaaS'
        : ep.includes('deepseek') ? 'DeepSeek 官方 API' : 'AI 大模型';
      window.AI_ENGINE = engine;
      $('status').classList.add('maas');
      $('statusText').textContent = `AI 已連接 · ${engine} · ${data.model}`;
      $('engineTagline').textContent = `AZULEJO KITCHEN · ${engine} 驅動`;
    } else {
      $('statusText').textContent = '在線 · 菜譜庫就緒';
      $('engineTagline').textContent = 'AZULEJO KITCHEN · AI 食譜助手';
    }
    const total = data.total_recipes || 0;
    $('catalogCount').innerHTML = `菜譜庫 <strong>${total}</strong> 道`;
    if ($('welcomeCount')) $('welcomeCount').textContent = total;
    $('catalogSubtitle').textContent =
      `共 ${total} 道真實澳門傳統菜 · 依首字筆畫排序 · 編號 ${data.code_first} 至 ${data.code_last}`;
    $('footerCount').textContent =
      `${total} 道傳統菜 · 傳統做法 + 安全提醒 · 核心 AI：${window.AI_ENGINE || 'AI 大模型'}`;
  } catch {
    $('statusText').textContent = '未連接服務';
    $('catalogCount').textContent = '菜譜庫讀取失敗';
  }
})();

// 演示直達：#catalog 打開目錄；#ai=菜名 自動發送一條庫外查詢
if (window.location.hash === '#catalog') {
  openCatalog();
} else if (window.location.hash.startsWith('#ai=')) {
  const demoText = decodeURIComponent(window.location.hash.slice(4));
  if (demoText) setTimeout(() => sendMessage(demoText), 350);
}

inputEl.focus();
