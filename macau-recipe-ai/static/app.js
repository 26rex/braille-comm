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
  if (isAi) {
    if (data.mode === 'maas_search') {
      badgeText = '✦ 华为云 MaaS · AI 检索生成'; badgeClass = 'maas';
    } else if (data.mode === 'maas_search_fallback') {
      badgeText = '⚠ MaaS 兜底 · 本地推导'; badgeClass = 'demo';
    } else {
      badgeText = '演示模式 · 本地推导估算'; badgeClass = 'demo';
    }
  } else {
    badgeText = data.mode === 'maas'
      ? '✦ 华为云 MaaS · AI 生成'
      : (data.mode === 'maas_fallback' ? '⚠ MaaS 兜底 · 标准配方' : '演示模式 · 标准配方');
    badgeClass = data.mode === 'maas' ? 'maas' : 'demo';
  }
  const fallback = data.fallback_reason
    ? `<div style="font-size:10px;color:#9aabc0;margin-top:6px">${escapeHtml(data.fallback_reason)}</div>`
    : '';

  let srcBadge;
  if (isAi) {
    srcBadge = '<span class="src-badge ai">目录外菜式 · 华为云 MaaS 检索配方（估算）</span>';
  } else if (r.creative) {
    srcBadge = '<span class="src-badge generated">新派创作 · 人工核对克数（非传统菜）</span>';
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
  const traditionLabel = isAi
    ? '烹饪技巧（非传统做法）'
    : (r.creative ? '新派创作说明（非传统菜）'
      : (traditionText ? '传统做法' : '烹饪技巧（非传统做法）'));
  const traditionBox = traditionText ? `
    <div class="tradition-box ${(isAi || r.creative) ? 'technique' : ''}">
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

  return `
    <p>${escapeHtml(data.reply || '好嘞，食谱来啦！')}</p>
    <div class="recipe-card">
      <div class="recipe-title"><span class="r-emoji">${r.emoji || '🍽️'}</span>${escapeHtml(r.name)}</div>
      <div class="recipe-meta">${codeTag}${escapeHtml(r.category || '')} · 已按 ${r.servings} ${escapeHtml(r.serving_unit)} ${isAi ? '估算' : '精确换算'} · 基准 ${r.base_servings} ${escapeHtml(r.serving_unit)}${strokeTag}${timeTag}</div>

      ${aiBox}
      ${safetyBox}

      <div class="sec-label">食材清单${isAi ? '（估算克数，请按实际核对）' : ''}</div>
      <table class="ing-table"><tbody>${ingredients}</tbody></table>

      <div class="sec-label">制作步骤</div>
      <ol class="step-list">${steps}</ol>

      ${traditionBox}

      <div class="sec-label">温馨提示（含安全提醒）</div>
      <div class="tips-box"><ul>${tips}</ul></div>

      <div class="badge-row">
        ${srcBadge}
        <span class="mode-badge ${badgeClass}">${badgeText}</span>
      </div>
      ${fallback}
    </div>`;
}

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
      addAiMessage(`<p>${escapeHtml(data.reply)}</p>`);
    } else if (data.type === 'catalog_stroke') {
      addAiMessage(`<p>${escapeHtml(data.reply)}</p>`);
      if (data.total > 0) {
        catalogState.q = `${data.stroke}画`;
        catalogState.page = 1;
        $('catalogSearch').value = catalogState.q;
        openCatalog();
      }
    } else {
      addAiMessage(buildRecipeHTML(data));
    }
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
    // 让笔画 chip 与当前查询同步（对话输入「12画」时也能高亮）
    $('strokeChips').querySelectorAll('.stroke-chip').forEach(b => {
      b.classList.toggle('active', (b.dataset.stroke || '') === (catalogState.q || ''));
    });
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
        const tag = item.creative
          ? '<span class="ci-tag gen">新派创作</span>'
          : `<span class="ci-tag std">${isStd ? '传统菜 · 人工核对' : '馆藏'}</span>`;
        return `
          <button class="catalog-item"
                  data-code="${escapeHtml(item.code)}"
                  data-servings="${item.base_servings}"
                  data-unit="${escapeHtml(item.serving_unit)}">
            <span class="ci-top">
              <span class="ci-code">${escapeHtml(item.code)}</span>
              <span class="ci-stroke">${item.first_stroke ? '首字 ' + item.first_stroke + ' 画' : '非中文名'}</span>
            </span>
            <span class="ci-emoji">${escapeHtml(item.emoji || '🍽️')}</span>
            <span class="ci-name">${escapeHtml(item.name)}</span>
            <span class="ci-meta">${escapeHtml(item.category || '')}${item.time ? ' · ' + escapeHtml(item.time) : ''}</span>
            ${tag}
          </button>`;
      }).join('');
      grid.querySelectorAll('.catalog-item').forEach(btn => {
        btn.addEventListener('click', () => {
          closeCatalog();
          sendMessage(`${btn.dataset.code} ${btn.dataset.servings}${btn.dataset.unit}`);
        });
      });
    }
    const strokes = data.items.map(i => i.first_stroke).filter(n => Number.isFinite(n) && n > 0);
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
    : '粘贴在华为云 MaaS 控制台创建的 API Key（sk- 开头，只显示一次）。';
  const key = prompt(hint + '\n\nAPI Key：', '');
  if (!key) return;
  const model = prompt(
    '模型名（照抄控制台「调用说明」里的 model；回车用默认值）：',
    current.model || 'glm-5.3'
  );
  const endpoint = prompt(
    '接口地址（回车=国际站；国内站请填 https://api.modelarts-maas.com/openai/v1/chat/completions）：',
    current.endpoint || 'https://api-ap-southeast-1.modelarts-maas.com/openai/v1/chat/completions'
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
      $('status').classList.add('maas');
      $('statusText').textContent = `华为云 MaaS 已连接 · ${data.model}`;
    } else {
      $('statusText').textContent = '演示模式 · 待接入华为云 MaaS';
    }
    const total = data.total_recipes || 0;
    $('catalogCount').innerHTML = `菜谱库 <strong>${total}</strong> 道`;
    $('welcomeCount').textContent = total;
    $('catalogSubtitle').textContent =
      `共 ${total} 道菜谱 · 传统菜 ${data.traditional_recipes} 道、新派创作 ${data.creative_recipes} 道 · 逐字笔画排序 · 编号 ${data.code_first} ～ ${data.code_last}`;
    $('footerCount').textContent =
      `${total} 道菜谱 · 传统做法 + 安全提醒 · 核心 AI：华为云 MaaS`;
    $('miniCatalogHint').textContent =
      `编号 ${data.code_first} ～ ${data.code_last}，输入编号即可查询；目录外菜交华为云 AI 检索。`;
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
