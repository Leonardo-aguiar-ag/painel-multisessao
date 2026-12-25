const $ = (selector, root = document) => root.querySelector(selector);
const content = $('#page-content');
const dialog = $('#dialog');
const dialogContent = $('#dialog-content');
const appShell = $('.app-shell');
const PAGE_NAMES = { overview: 'Visão geral', accounts: 'Números WhatsApp', workspace: 'Central WhatsApp', notes: 'Anotações', calculator: 'Calculadora', reminders: 'Lembretes e Agenda', agenda: 'Lembretes e Agenda', settings: 'Configurações', health: 'Saúde das sessões', diagnostics: 'Diagnóstico avançado', inbox: 'Inbox unificada', 'global-search': 'Busca global', 'unified-inbox': 'Caixa única', batch: 'Disparo protegido', recordings: 'Gravações de chamadas', crm: 'CRM', 'proposal-calc': 'Proposta rápida', automations: 'Automações locais', 'commercial-dashboard': 'Dashboard comercial', 'quick-links': 'Links Rápidos' };
const state = {
  page: 'overview', accounts: [], selectedAccountId: '', focusMode: false, responseProfileFilter: 'all',
  viewLayout: { mode: 'desktop', width: 430, height: 680, x: 0.5, y: 0.3 },
  activity: [], agenda: [], notifications: [], diagnostics: [], sessionStatuses: {}, messageStats: {}, responses: [], reminders: [], unreadCounts: {}, responseSearch: '', secureStorageAvailable: false, vaultCanWrite: false, vaultState: 'uninitialized', vaultWriteWarned: false, theme: 'light',
  preferences: { closeToTray: true, startWithWindows: false, preventSleep: false, autoSuspendInactive: false, restoreSessionsOnLaunch: true, updateFeed: '', updaterSupported: false }, mediaSystemStatus: { platform: '', microphone: 'unknown', camera: 'unknown' }, memory: null, updateInfo: { state: 'idle' },
  workspaceCollapsed: false, workspaceToolsCollapsed: false, sidebarCollapsed: false, topbarCollapsed: false, visibleAccountIds: [],
  maxAccounts: 32,
  discoveredExtensions: [], dashboardHidden: [], quickLinks: [], quickLinkGroups: [], quickLinkSearch: '', quickLinkCategory: 'all', quickLinkGroup: 'all', quickLinkSort: 'custom', accentColor: '#1c8278', accentIntensity: 100, googleStatus: { configured: false, connected: false, calendarId: 'primary', calendarName: 'Principal' }, crmStatus: { enabled: false, url: '', defaultUrl: '', hasSecret: false, queueLength: 0, lastResult: null },
  chatSearchQuery: '', chatSearchResults: null, chatSearchMeta: null, chatSearchLoading: false,
  chatSearchFilters: { accountId: '', status: '', onlyUnread: false },
  inboxItems: null, inboxMeta: null, inboxLoading: false,
  inboxFilters: { accountId: '', status: '', onlyUnread: true },
  batch: {
    accountId: '', spacingSeconds: 90, recipientsText: '', message: '',
    doNotContactText: '', confirmed: false, evaluation: null,
    running: false, queue: [], position: 0, timer: null
  },
  // Aba CRM (0.22.34): busca/ficha/contexto da conversa. Rascunhos ficam no
  // estado para um re-render (ex.: mensagem nova) não apagar o que foi digitado.
  crmPanel: {
    query: '', searching: false, results: null, ficha: null, fichaLoading: false,
    busy: false, context: null,
    drafts: { status: '', motivo: '', nota: '', tarefaTitulo: '', tarefaData: '', cadNome: '', cadTelefone: '', cadCidade: '', cadCampanha: '', transcript: '', transcriptConfirmed: false },
    audioSummary: '', docKind: 'pf', docReceived: [], documents: []
  }
};
let pendingConfirmation = null;
let rendererReady = false;
let toolsInitialized = false;
let renderDebounceTimer = null;
let googlePollTimer = null;
let reminderPollTimer = null;
function scheduleRender(delay = 150) {
  clearTimeout(renderDebounceTimer);
  renderDebounceTimer = setTimeout(() => { renderDebounceTimer = null; render(); }, delay);
}
let pendingReminderCommands = [];
let appLockStatus = { configured: false };
let appLocked = false;
let lockIdleTimer = null;
let pendingReminderOpens = [];
let pendingConversationRequests = [];
let pendingConversationChoice = null;
let reminderView = 'list';
let onboardingDismissed = false;
let reminderCalendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1, 12);
let reminderSelectedDate = window.taskViews.dateKey(new Date());
let reminderFilters = { status: 'pending', sort: 'due', search: '' };
let unifiedView = 'list';
let unifiedCalendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1, 12);
let unifiedSelectedDate = window.taskViews.dateKey(new Date());

function readUiPreference(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function loadQuickLinks() {
  try {
    const stored = JSON.parse(localStorage.getItem('quick-links') || '[]');
    if (!Array.isArray(stored)) return [];
    return stored.map((item, index) => {
      let url = '';
      try { const parsed = new URL(String(item.url || '')); if (!['http:', 'https:'].includes(parsed.protocol)) return null; url = parsed.toString(); } catch { return null; }
      return { id: typeof item.id === 'string' && item.id ? item.id : uid(), name: String(item.name || item.title || url).trim().slice(0, 80), url, category: String(item.category || '').trim().slice(0, 40), group: String(item.group || '').trim().slice(0, 50), pinned: Boolean(item.pinned), order: Number.isFinite(Number(item.order)) ? Number(item.order) : index, createdAt: item.createdAt || new Date().toISOString() };
    }).filter(Boolean).slice(0, 200).sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || a.order - b.order);
  } catch { return []; }
}
function loadQuickLinkGroups() {
  try { const stored = JSON.parse(localStorage.getItem('quick-link-groups') || '[]'); return Array.isArray(stored) ? [...new Set(stored.map((group) => String(group || '').trim().slice(0, 50)).filter(Boolean))].slice(0, 100) : []; } catch { return []; }
}
function persistQuickLinks() {
  try { localStorage.setItem('quick-links', JSON.stringify(state.quickLinks.map((item, index) => ({ ...item, order: index })))); return true; } catch { return false; }
}
function persistQuickLinkGroups() { try { localStorage.setItem('quick-link-groups', JSON.stringify(state.quickLinkGroups)); return true; } catch { return false; } }
function quickLinkHost(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } }
function quickLinkFavicon(url) { try { const host = new URL(url).origin; let cache = {}; try { cache = JSON.parse(localStorage.getItem('quick-link-favicon-cache') || '{}'); } catch {} const key = host.slice(0, 240); if (cache[key]) return cache[key]; const favicon = `${host}/favicon.ico`; cache[key] = favicon; try { localStorage.setItem('quick-link-favicon-cache', JSON.stringify(Object.fromEntries(Object.entries(cache).slice(-200)))); } catch {} return favicon; } catch { return ''; } }
function quickLinkCategories() { return [...new Set(state.quickLinks.map((item) => item.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')); }
function quickLinkGroups() { return [...new Set([...state.quickLinkGroups, ...state.quickLinks.map((item) => item.group).filter(Boolean)])].sort((a, b) => a.localeCompare(b, 'pt-BR')); }
function quickLinkFiltered() {
  const query = state.quickLinkSearch.trim().toLocaleLowerCase('pt-BR');
  let items = state.quickLinks.filter((item) => (!query || `${item.name} ${item.url} ${item.category} ${item.group}`.toLocaleLowerCase('pt-BR').includes(query)) && (state.quickLinkCategory === 'all' || item.category === state.quickLinkCategory) && (state.quickLinkGroup === 'all' || item.group === state.quickLinkGroup));
  if (state.quickLinkSort === 'name') items.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  else if (state.quickLinkSort === 'category') items.sort((a, b) => (a.category || 'Sem categoria').localeCompare(b.category || 'Sem categoria', 'pt-BR') || a.name.localeCompare(b.name, 'pt-BR'));
  else items.sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || a.order - b.order);
  return items;
}
function parseBrowserBookmarks(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  const results = [], groups = [];
  function walk(container, parents = []) {
    for (const child of [...container.children]) {
      const anchor = child.matches?.('a[href]') ? child : child.querySelector?.(':scope > a[href]');
      if (anchor) {
        try {
          const parsed = new URL(anchor.getAttribute('href') || '');
          if (!['http:', 'https:'].includes(parsed.protocol)) continue;
          const group = parents.filter(Boolean).join(' / ');
          results.push({ name: (anchor.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80) || parsed.hostname, url: parsed.toString(), group });
        } catch {}
        continue;
      }
      const heading = child.matches?.('h3') ? child : child.querySelector?.(':scope > h3');
      const nested = child.matches?.('dl') ? child : child.querySelector?.(':scope > dl');
      if (heading && nested) { const name = (heading.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 50); if (name) groups.push(name); walk(nested, [...parents, name]); }
      else if (nested) walk(nested, parents);
    }
  }
  walk(doc.body);
  return { results, groups: [...new Set(groups)] };
}
async function importBrowserBookmarks() {
  const result = await window.panelApi.tools.importBookmarks();
  if (!result?.ok) { if (result?.reason !== 'cancelled') showToast(result.reason === 'file_too_large' ? 'O arquivo de favoritos é grande demais (limite de 10 MB).' : 'Não foi possível ler o arquivo de favoritos.', 'error'); return; }
  const parsed = parseBrowserBookmarks(result.content);
  if (!parsed.results.length) { showToast('Nenhum favorito HTTP ou HTTPS foi encontrado no arquivo.', 'warn'); return; }
  const existing = new Set(state.quickLinks.map((item) => `${item.url}|${item.group || ''}`));
  let added = 0, skipped = 0;
  for (const bookmark of parsed.results) {
    const key = `${bookmark.url}|${bookmark.group}`;
    if (existing.has(key)) { skipped++; continue; }
    if (bookmark.group && !state.quickLinkGroups.includes(bookmark.group)) state.quickLinkGroups.push(bookmark.group);
    state.quickLinks.push({ id: uid(), name: bookmark.name, url: bookmark.url, group: bookmark.group, category: '', pinned: false, order: state.quickLinks.length, createdAt: new Date().toISOString() });
    existing.add(key); added++;
  }
  persistQuickLinkGroups(); persistQuickLinks(); render();
  showToast(`${added} favorito(s) importado(s)${skipped ? `; ${skipped} duplicado(s) ignorado(s)` : ''}.`);
}
function quickLinkDialog(link = null) {
  const groups = quickLinkGroups();
  openDialog(`<h2>${link ? 'Editar link rápido' : 'Adicionar link rápido'}</h2><p>Cadastre um site usado no dia a dia. Ele será salvo somente neste computador.</p><div class="field"><label for="quick-link-name">Nome do atalho</label><input id="quick-link-name" maxlength="80" value="${esc(link?.name || '')}" placeholder="Ex.: Google Planilhas" autofocus></div><div class="field"><label for="quick-link-url">Endereço completo</label><input id="quick-link-url" type="url" maxlength="500" value="${esc(link?.url || '')}" placeholder="https://www.exemplo.com"></div><div class="field"><label for="quick-link-group">Grupo</label><select id="quick-link-group"><option value="">Sem grupo</option>${groups.map((group) => `<option value="${esc(group)}" ${link?.group === group ? 'selected' : ''}>${esc(group)}</option>`).join('')}</select><div class="field-help">Para criar um grupo novo, use “Criar grupo” antes de cadastrar o link. Para subgrupos, use o formato Pai / Filho.</div></div><div class="field"><label for="quick-link-category">Categoria (opcional)</label><input id="quick-link-category" maxlength="40" value="${esc(link?.category || '')}" placeholder="Ex.: Trabalho"></div><label class="checkbox-line"><input id="quick-link-pinned" type="checkbox" ${link?.pinned ? 'checked' : ''}> Deixar este link em destaque</label><div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancelar</button><button class="btn btn-primary" data-action="save-quick-link" data-id="${esc(link?.id || '')}">Salvar link</button></div>`);
  $('#quick-link-name').focus();
}
function quickLinkGroupDialog() { openDialog(`<h2>Criar grupo de links</h2><p>Use grupos para separar seus atalhos por operação, equipe ou projeto.</p><div class="field"><label for="quick-link-group-name">Nome do grupo</label><input id="quick-link-group-name" maxlength="50" placeholder="Ex.: Operação comercial / SDR" autofocus></div><div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancelar</button><button class="btn btn-primary" data-action="save-quick-link-group">Criar grupo</button></div>`); $('#quick-link-group-name').focus(); }
function quickLinkCard(item) { return `<article class="quick-link-card card ${item.pinned ? 'is-pinned' : ''}" draggable="true" data-quick-link-id="${esc(item.id)}"><button class="quick-link-open" type="button" data-action="open-quick-link" data-id="${esc(item.id)}" title="Abrir ${esc(item.url)}"><span class="quick-link-icon"><img src="${esc(quickLinkFavicon(item.url))}" alt=""><span hidden>${esc((item.name || '?').slice(0, 1).toUpperCase())}</span></span><span class="quick-link-copy"><strong>${esc(item.name)}</strong><small>${esc(quickLinkHost(item.url))}</small>${item.category ? `<span class="tag">${esc(item.category)}</span>` : ''}</span></button><div class="quick-link-actions"><button class="btn btn-small" data-action="toggle-quick-link-pin" data-id="${esc(item.id)}" title="${item.pinned ? 'Remover destaque' : 'Destacar'}">${item.pinned ? '★' : '☆'}</button><button class="btn btn-small" data-action="edit-quick-link" data-id="${esc(item.id)}">Editar</button><button class="btn btn-danger btn-small" data-action="delete-quick-link" data-id="${esc(item.id)}">Excluir</button></div></article>`; }
function renderQuickLinks() {
  const items = quickLinkFiltered(), categories = quickLinkCategories(), groups = quickLinkGroups();
  const names = state.quickLinkGroup !== 'all' && !items.length ? [state.quickLinkGroup] : (state.quickLinkGroup === 'all' && !state.quickLinkSearch && state.quickLinkCategory === 'all' ? [...groups, ''] : [...new Set(items.map((item) => item.group))]);
  const sections = names.map((group) => { const groupItems = items.filter((item) => item.group === group); if (!groupItems.length && state.quickLinkGroup !== group && group !== '') return `<section class="quick-link-group-section"><div class="quick-link-group-heading"><h2>${esc(group)}</h2><span>Grupo vazio</span><button class="btn btn-small btn-danger" data-action="delete-quick-link-group" data-group="${esc(group)}">Excluir grupo</button></div><div class="quick-link-group-empty">Adicione um link a este grupo.</div></section>`; if (!groupItems.length) return ''; return `<section class="quick-link-group-section"><div class="quick-link-group-heading"><h2>${esc(group || 'Sem grupo')}</h2><span>${groupItems.length} link(s)</span>${group ? `<button class="btn btn-small btn-danger" data-action="delete-quick-link-group" data-group="${esc(group)}">Excluir grupo</button>` : ''}</div><div class="quick-links-grid">${groupItems.map(quickLinkCard).join('')}</div></section>`; }).join('');
  return `${heading('FERRAMENTAS DO DIA A DIA', 'Links Rápidos', 'Acesse seus sites de trabalho em um clique, com grupos, categorias e favoritos organizados.', '<div class="toolbar"><button class="btn" data-action="import-browser-bookmarks">⇩ Importar favoritos</button><button class="btn" data-action="add-quick-link-group">＋ Criar grupo</button><button class="btn btn-primary" data-action="add-quick-link">＋ Adicionar link</button></div>')}<div class="quick-links-toolbar"><label class="quick-link-search"><span>Pesquisar</span><input data-quick-link-search type="search" maxlength="100" value="${esc(state.quickLinkSearch)}" placeholder="Buscar por nome, endereço ou categoria"></label><label class="quick-link-search"><span>Grupo</span><select data-quick-link-group-filter><option value="all">Todos os grupos</option>${groups.map((group) => `<option value="${esc(group)}" ${state.quickLinkGroup === group ? 'selected' : ''}>${esc(group)}</option>`).join('')}</select></label><label class="quick-link-search"><span>Categoria</span><select data-quick-link-category><option value="all">Todas as categorias</option>${categories.map((category) => `<option value="${esc(category)}" ${state.quickLinkCategory === category ? 'selected' : ''}>${esc(category)}</option>`).join('')}</select></label><label class="quick-link-search"><span>Ordenar</span><select data-quick-link-sort><option value="custom" ${state.quickLinkSort === 'custom' ? 'selected' : ''}>Personalizada</option><option value="name" ${state.quickLinkSort === 'name' ? 'selected' : ''}>Nome</option><option value="category" ${state.quickLinkSort === 'category' ? 'selected' : ''}>Categoria</option></select></label></div>${state.quickLinks.length ? (sections || '<div class="card empty-state"><strong>Nenhum link encontrado</strong><p>Altere a busca ou selecione outro grupo ou categoria.</p></div>') : '<div class="card empty-state quick-links-empty"><div class="empty-mark">↗</div><strong>Nenhum link rápido cadastrado</strong><p>Adicione seus sites mais usados para encontrá-los na barra lateral.</p><button class="btn btn-primary" data-action="add-quick-link">＋ Adicionar primeiro link</button></div>'}`;
}
function applyTheme(theme = state.theme, persist = true) {
  state.theme = theme === 'dark' ? 'dark' : 'light';
  document.body.dataset.theme = state.theme;
  window.panelApi.theme?.set(state.theme);
  if (persist) { try { localStorage.setItem('panel-theme', state.theme); } catch {} }
  const button = $('#theme-toggle');
  if (button) {
    button.textContent = state.theme === 'dark' ? '☀ Claro' : '☾ Escuro';
    button.setAttribute('aria-label', state.theme === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro');
  }
}
function normalizeAccentColor(value) { return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value).toLowerCase() : '#1c8278'; }
function accentColorForIntensity(color, intensity) {
  const hex = normalizeAccentColor(color), rgb = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
  const amount = Math.max(50, Math.min(140, Number(intensity) || 100)) / 100;
  const adjusted = amount < 1 ? rgb.map((channel) => Math.round(255 - (255 - channel) * amount)) : rgb.map((channel) => Math.round(channel / amount));
  return `#${adjusted.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}
function applyAccent(color = state.accentColor, intensity = state.accentIntensity, persist = true) {
  state.accentColor = normalizeAccentColor(color); state.accentIntensity = Math.max(50, Math.min(140, Number(intensity) || 100));
  const accent = accentColorForIntensity(state.accentColor, state.accentIntensity);
  document.body.style.setProperty('--accent-base', state.accentColor); document.body.style.setProperty('--teal', accent); document.body.style.setProperty('--teal-light', `${accent}22`);
  if (persist) { try { localStorage.setItem('panel-accent-color', state.accentColor); localStorage.setItem('panel-accent-intensity', String(state.accentIntensity)); } catch {} }
  const colorInput = $('#accent-color'), intensityInput = $('#accent-intensity'), output = $('#accent-intensity-value');
  if (colorInput) colorInput.value = state.accentColor; if (intensityInput) intensityInput.value = String(state.accentIntensity); if (output) output.textContent = `${state.accentIntensity}%`;
}
function applyShellLayout() {
  appShell.classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
  appShell.classList.toggle('topbar-collapsed', state.topbarCollapsed && state.page !== 'workspace');
  const side = $('#sidebar-toggle');
  side.textContent = state.sidebarCollapsed ? '›' : '‹';
  const sideLabel = state.sidebarCollapsed ? 'Expandir barra lateral' : 'Recolher barra lateral';
  side.title = sideLabel; side.setAttribute('aria-label', sideLabel);
  const top = $('#topbar-toggle');
  top.textContent = state.topbarCollapsed ? '⌄ Mostrar barra superior' : '⌃ Recolher barra superior';
  top.setAttribute('aria-expanded', String(!state.topbarCollapsed));
  try {
    localStorage.setItem('sidebar-collapsed', String(state.sidebarCollapsed));
    localStorage.setItem('topbar-collapsed', String(state.topbarCollapsed));
    localStorage.setItem('workspace-tools-collapsed', String(state.workspaceToolsCollapsed));
  } catch {}
  window.panelApi?.layout?.setChrome({
    sidebarCollapsed: state.sidebarCollapsed,
    topbarCollapsed: state.topbarCollapsed,
    workspaceToolsCollapsed: state.workspaceToolsCollapsed,
    focusMode: state.focusMode
  }).catch(() => {});
}
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}
function uid() { return crypto.randomUUID(); }
const WELCOME_RESPONSE_TITLE = 'Boas-vindas — novo seguidor/cliente';
const WELCOME_RESPONSE_BODY = 'Oi! Seja bem-vindo(a) por aqui! 👋 Eu sou o Leonardo, consultor Hapvida NotreDame, e atendo SP e RJ. Em dezembro tem 75% OFF na 1ª mensalidade do plano empresarial. Se quiser uma simulação para você ou sua família, é só me chamar aqui mesmo. 😊';
// Modelo de resposta rápida aprovado pelo dono do projeto (texto exato).
// Semeado quando o cofre não tem respostas com esse texto; a comparação é
// pelo texto exato, para nunca duplicar. Nasce aprovado: o painel só copia,
// nunca envia — o fluxo de aprovação dos demais modelos não muda.
function ensureWelcomeResponse() {
  if (state.responses.some((item) => item.body === WELCOME_RESPONSE_BODY)) return false;
  state.responses.unshift({ id: uid(), title: WELCOME_RESPONSE_TITLE, category: 'Boas-vindas', body: WELCOME_RESPONSE_BODY, approved: true, accountId: '', updatedAt: new Date().toISOString() });
  return true;
}
function loadResponses() {
  try {
    const stored = JSON.parse(localStorage.getItem('approved-response-library') || '[]');
    return Array.isArray(stored) ? stored.filter((item) => item && typeof item.id === 'string' && typeof item.title === 'string' && typeof item.body === 'string').slice(0, 200) : [];
  } catch { return []; }
}
async function persistResponses() {
  const result = await window.panelApi.vault.save({ activity: state.activity, responses: state.responses, reminders: state.reminders });
  handleVaultWriteResult(result);
  return Boolean(result.ok);
}
function googleCalendarTemplateUrl(item) {
  const start = new Date(item.at), end = new Date(start.getTime() + 30 * 60000);
  const fmt = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.000Z$/, 'Z');
  const params = new URLSearchParams({ action: 'TEMPLATE', text: String(item.title || 'Compromisso'), dates: `${fmt(start)}/${fmt(end)}`, details: String(item.note || item.description || '').slice(0, 1000), location: '' });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
function when(value) {
  if (!value) return '—';
  try { return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)); }
  catch { return '—'; }
}
function accountName(id) { return state.accounts.find((account) => account.id === id)?.label || 'Perfil removido'; }
function showToast(message, type = '') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`; toast.textContent = message; $('#toast-region').append(toast);
  setTimeout(() => toast.remove(), 4700);
}
async function persistActivity() {
  const result = await window.panelApi.vault.save({ activity: state.activity, responses: state.responses, reminders: state.reminders });
  handleVaultWriteResult(result);
  return result;
}
function handleVaultWriteResult(result) {
  state.secureStorageAvailable = Boolean(result?.ok || state.secureStorageAvailable);
  if (result?.ok) { state.vaultCanWrite = true; state.vaultState = 'loaded'; }
  else {
    state.vaultCanWrite = false;
    if (result?.reason === 'vault_locked') state.vaultState = 'corrupt';
    if (!state.vaultWriteWarned) {
      showToast(result?.reason === 'vault_locked' ? 'Cofre protegido: não gravei alterações para preservar os dados existentes. Exporte o backup quando possível.' : 'Não foi possível salvar os dados locais com segurança.', 'error');
      state.vaultWriteWarned = true;
    }
  }
  updateStorageStatus();
}
function addActivity(title, detail = '') {
  state.activity.unshift({ id: uid(), title, detail, at: new Date().toISOString() });
  state.activity = state.activity.slice(0, 300);
  persistActivity();
}
function updateStorageStatus() {
  const node = $('#storage-status');
  if (!node) return;
  node.textContent = state.vaultCanWrite ? 'Cofre local cifrado ativo' : state.vaultState === 'corrupt' ? 'Cofre bloqueado; dados preservados' : 'Sem cofre seguro nesta sessão';
}
function go(page) {
  if (page !== 'workspace') window.panelApi.accounts.hideAll().catch(() => {});
  state.page = page;
  $('#page-title').textContent = PAGE_NAMES[page] || 'Painel';
  document.querySelectorAll('.nav-item[data-page]').forEach((button) => button.classList.toggle('active', button.dataset.page === page));
  render();
}
function heading(eyebrow, title, subtitle, action = '') {
  return `<div class="page-heading"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p>${subtitle}</p></div>${action ? `<div class="toolbar">${action}</div>` : ''}</div>`;
}
function notice(title, text, style = 'warn') {
  return `<div class="notice ${style}"><span class="notice-icon">${style === 'warn' ? '!' : 'i'}</span><div><strong>${title}</strong>${text}</div></div>`;
}
function accountStatus(account) {
  const live = state.sessionStatuses[account.id] || { state: 'idle', detail: 'Sessão ainda não aberta' };
  const labels = {
    idle: ['idle', 'Não aberta'], loading: ['loading', 'Conectando'], qr: ['qr', 'QR disponível'],
    connected: ['connected', 'Conectado'], ready: ['ready', 'Sessão carregada'], suspended: ['idle', 'Suspensa · dados preservados'], error: ['error', 'Erro de conexão'],
    recovering: ['loading', 'Recuperando automaticamente'], exhausted: ['error', 'Recuperação esgotada — ação manual'], restricted: ['error', 'Restringido/banido']
  };
  const [key, label] = labels[live.state] || labels.idle;
  return { key, label, detail: live.detail || label };
}
function accountMediaSettings(account) {
  const value = account?.mediaSettings || {};
  return { microphone: value.microphone === true, camera: value.camera === true, allowSpeakerSelection: value.allowSpeakerSelection === true, audioOutputEnabled: value.audioOutputEnabled !== false };
}
function accountCard(account) {
  const status = accountStatus(account);
  const extensions = Array.isArray(account.extensions) ? account.extensions : [];
  const unread = state.unreadCounts[account.id] || 0;
  const messageStats = state.messageStats[account.id] || account.messageStats || { received: 0, sent: 0 };
  const running = !['idle', 'suspended'].includes(state.sessionStatuses[account.id]?.state || 'idle');
  return `<article class="account-card card">
    <div class="account-head"><div class="account-ident"><div class="account-icon">◉</div><div><strong>${esc(account.label)}${unread ? ` <span class="unread-badge">${unread > 99 ? '99+' : unread}</span>` : ''}</strong><small>Aba interna · sessão isolada</small>${(account.tags || []).length ? `<div class="account-tags">${account.tags.map((tag) => `<span class="tag">${esc(tag)}</span>`).join('')}</div>` : ''}</div></div><span class="status ${status.key}" title="${esc(status.detail)}">${status.label}</span></div>
    <div class="account-actions"><button class="btn btn-primary btn-small" data-action="open-account" data-id="${esc(account.id)}">Abrir QR / sessão</button><button class="btn btn-small" data-action="open-phone-dialog" data-id="${esc(account.id)}">Abrir conversa</button>${running ? `<button class="btn btn-small" data-action="suspend-account" data-id="${esc(account.id)}">Suspender</button>` : `<button class="btn btn-small" data-action="recover-session" data-id="${esc(account.id)}">Recuperar</button>`}<button class="btn btn-small" data-action="discover-browser-extensions" data-id="${esc(account.id)}">Importar navegador</button><button class="btn btn-small" data-action="install-extension" data-id="${esc(account.id)}">ZIP/pasta</button><button class="btn btn-small" data-action="edit-account" data-id="${esc(account.id)}">Editar perfil</button></div>
    ${extensions.length ? `<div class="account-extension-list">${extensions.map((extension) => `<span>${esc(extension.name)}<button type="button" title="Abrir extensão" data-action="open-extension" data-id="${esc(account.id)}" data-extension="${esc(extension.id)}">Usar</button><button type="button" title="Remover extensão" data-action="remove-extension" data-id="${esc(account.id)}" data-extension="${esc(extension.id)}">×</button></span>`).join('')}</div>` : ''}
    <div class="account-foot"><span>${extensions.length} extensão(ões) · recebidas: ${messageStats.received || 0} · enviadas: ${messageStats.sent || 0}</span><button class="btn btn-danger btn-small" data-action="remove-account" data-id="${esc(account.id)}">Remover</button></div>
  </article>`;
}
function nextBestAction() {
  const overdue = unifiedItems().find((item) => !item.completed && !item.paused && Date.parse(item.at) <= Date.now());
  if (overdue) return { title: 'Trate o próximo item atrasado', detail: `${overdue.title}${overdue.accountId ? ` · ${accountName(overdue.accountId)}` : ''}`, action: 'go-reminders', label: 'Abrir lembretes' };
  const failed = state.accounts.find((account) => ['error', 'loading'].includes(state.sessionStatuses[account.id]?.state));
  if (failed) return { title: 'Verifique uma sessão com alerta', detail: failed.label, action: 'recover-session', id: failed.id, label: 'Recuperar sessão' };
  const disconnected = state.accounts.find((account) => !['connected', 'ready'].includes(state.sessionStatuses[account.id]?.state));
  if (disconnected) return { title: 'Conecte um perfil WhatsApp', detail: disconnected.label, action: 'open-account', id: disconnected.id, label: 'Abrir sessão' };
  if (!state.accounts.length) return { title: 'Configure sua operação', detail: 'Adicione o primeiro perfil WhatsApp para começar.', action: 'add-account', label: 'Adicionar perfil' };
  return { title: 'Planeje o próximo contato', detail: 'Mantenha retornos e compromissos registrados na Inbox operacional.', action: 'add-reminder', label: 'Criar lembrete' };
}
function renderOnboarding() {
  if (onboardingDismissed || state.accounts.length) return '';
  return `<section class="card onboarding-card"><div class="eyebrow">PRIMEIROS PASSOS</div><h2>Configure seu painel em três etapas</h2><p>Adicione um perfil, conecte o QR Code e crie seu primeiro retorno comercial. Tudo permanece neste computador.</p><div class="onboarding-steps"><span><b>1</b> Adicionar perfil</span><span><b>2</b> Parear WhatsApp</span><span><b>3</b> Criar próxima ação</span></div><div class="toolbar"><button class="btn btn-primary btn-small" data-action="add-account">Começar onboarding</button><button class="btn btn-small" data-action="dismiss-onboarding">Agora não</button></div></section>`;
}
function renderOverview() {
  const extensionCount = state.accounts.reduce((sum, account) => sum + (account.extensions?.length || 0), 0);
  const totals = Object.values(state.messageStats).reduce((a, v) => ({ received: a.received + (v.received || 0), sent: a.sent + (v.sent || 0) }), { received: 0, sent: 0 });
  const widgets = [
    ['profiles', `<div class="card metric"><div class="metric-label">Perfis cadastrados</div><div class="metric-value">${state.accounts.length}</div><div class="metric-foot">Até ${state.maxAccounts} perfis locais · 8 sessões visíveis por vez</div></div>`],
    ['received', `<div class="card metric"><div class="metric-label">Mensagens recebidas</div><div class="metric-value">${totals.received}</div><div class="metric-foot">Mensagens observadas nas sessões</div></div>`],
    ['sent', `<div class="card metric"><div class="metric-label">Mensagens enviadas</div><div class="metric-value">${totals.sent}</div><div class="metric-foot">Mensagens observadas nas sessões</div></div>`],
    ['memory', `<div class="card metric"><div class="metric-label">Memória da aplicação</div><div class="metric-value">${state.memory?.totalMb ? `${state.memory.totalMb} MB` : '—'}</div><div class="metric-foot">Use Saúde das sessões para medir</div></div>`],
    ['extensions', `<div class="card metric"><div class="metric-label">Extensões carregadas</div><div class="metric-value">${extensionCount}</div><div class="metric-foot">Instaladas por sessão</div></div>`],
  ].filter(([id]) => !state.dashboardHidden.includes(id)).map(([, html]) => html).join('');
  const action = nextBestAction();
  const actionButton = action.action === 'recover-session' || action.action === 'open-account' ? `<button class="btn btn-primary btn-small" data-action="${action.action}" data-id="${esc(action.id)}">${action.label}</button>` : `<button class="btn btn-primary btn-small" data-action="${action.action}">${action.label}</button>`;
  return `${heading('RESUMO OPERACIONAL', 'Visão geral', 'Gerencie vários perfis WhatsApp e suas extensões em uma única janela.', `<button class="btn btn-small" data-action="customize-dashboard">Personalizar painel</button><button class="btn btn-primary" data-page="accounts">Ver números</button>`)}
    ${renderOnboarding()}
    <section class="card next-action-card"><div><div class="eyebrow">PRÓXIMA MELHOR AÇÃO</div><h2>${esc(action.title)}</h2><p>${esc(action.detail)}</p></div>${actionButton}</section>
    ${notice('Sessões separadas por perfil', 'O painel identifica carregamento, QR visível, lista de conversas, sessões suspensas e falhas. As métricas de mensagens são atualizadas a partir das mensagens carregadas no WhatsApp Web.', 'info')}
    <div class="grid metric-grid">${widgets}</div>
    <div class="grid split-grid"><section class="card section-card"><div class="section-title"><div><h2>Números WhatsApp</h2><p>Abra uma sessão para conectar por QR.</p></div><button class="btn btn-small" data-page="accounts">Ver todos</button></div>${state.accounts.length ? `<div class="account-list">${state.accounts.slice(0, 2).map(accountCard).join('')}</div>` : `<div class="empty-state"><div class="empty-mark">◉</div><strong>Adicione o primeiro perfil</strong><p>As sessões de cada conta ficam isoladas dentro do aplicativo.</p><button class="btn btn-primary btn-small" data-action="add-account">＋ Adicionar perfil</button></div>`}</section>`;
}
function renderHealth() {
  const rows = state.accounts.map((account) => { const status = accountStatus(account), stats = state.messageStats[account.id] || account.messageStats || {}; const mem = state.memory?.memoryByAccount?.[account.id]; const ram = !mem ? '—' : `${mem.memoryMb} MB${mem.shared ? ' (compartilhada)' : ''}`; return `<article class="card health-row"><div><strong>${esc(account.label)}</strong><small>${esc(status.detail)}</small></div><span class="status ${status.key}">${status.label}</span><span class="health-metric">RAM: ${ram}<br>Recebidas ${stats.received || 0} · Enviadas ${stats.sent || 0}</span><div class="toolbar"><button class="btn btn-small" data-action="recover-session" data-id="${esc(account.id)}">Recuperar sessão</button><button class="btn btn-small" data-action="suspend-account" data-id="${esc(account.id)}">Suspender para poupar RAM</button></div></article>`; }).join('');
  return `${heading('MONITORAMENTO', 'Central de saúde das sessões', 'Acompanhe status, recuperação guiada, métricas e memória sem precisar abrir cada perfil.', '<button class="btn btn-primary" data-action="measure-memory">Medir memória</button>')}${notice('Otimização de memória', 'Sessões suspensas encerram a view Chromium, mas preservam cookies e dados locais. Ative “suspender perfis inativos” nas configurações para reduzir o consumo.', 'info')}<div class="health-list">${rows || '<div class="card empty-state">Nenhum perfil cadastrado.</div>'}</div>`;
}

function renderAccounts() {
  return `${heading('CONTAS E SESSÕES', 'Números WhatsApp', 'Cadastre um perfil por conta. Cada sessão mantém dados isolados dentro do aplicativo.', `<button class="btn btn-primary" data-action="add-account">＋ Adicionar perfil</button>`)}
    ${notice('Status automático', 'O painel identifica carregamento, QR visível, lista de conversas, sessões suspensas e falhas. O estado “Conectado” é inferido da interface do WhatsApp Web.', 'info')}
    ${notice('Importar extensões do navegador', 'O app pode localizar cópias instaladas de Chrome, Edge, Brave, Vivaldi e Opera. Firefox e outros motores não são compatíveis diretamente; use ZIP/pasta somente se a extensão for Chromium Manifest V3.', 'warn')}
    ${state.accounts.length ? `<div class="account-list">${state.accounts.map(accountCard).join('')}</div>` : `<div class="card empty-state"><div class="empty-mark">◉</div><strong>Nenhum perfil cadastrado</strong><p>Adicione um perfil e abra sua sessão para iniciar o pareamento por QR.</p><button class="btn btn-primary" data-action="add-account">＋ Adicionar perfil</button></div>`}`;
}
function renderActivity() {
  return `${heading('REGISTRO LOCAL', 'Atividade', 'Ações registradas pelo painel neste computador.')}
    <div class="card section-card">${state.activity.length ? state.activity.map((item) => `<div class="activity-row"><i class="activity-dot"></i><div>${esc(item.title)}<small>${esc(item.detail || '')}</small></div><span class="muted">${when(item.at)}</span></div>`).join('') : '<div class="empty-inline">Nenhuma atividade registrada ainda.</div>'}</div>`;
}
function reminderStatus(item){
  if(item.completed)return 'completed';
  if(item.paused)return 'paused';
  if(Date.parse(item.at)<=Date.now())return 'overdue';
  return 'pending';
}
function reminderStats(){
  const today=window.taskViews.dateKey(new Date());
  const active=state.reminders.filter(item=>!item.completed);
  return {pending:active.length,today:active.filter(item=>!item.paused&&window.taskViews.dateKey(item.at)===today).length,overdue:active.filter(item=>reminderStatus(item)==='overdue').length,completed:state.reminders.filter(item=>item.completed).length};
}
function reminderTypeLabel(value){return ({'follow-up':'Follow-up','ligacao':'Ligação','retorno':'Retorno','cotacao':'Cotação','proposta':'Proposta','documentacao':'Documentação','tarefa':'Tarefa'})[value]||value||'Retorno';}
function reminderFiltered(){
  const today=window.taskViews.dateKey(new Date()),query=reminderFilters.search.trim().toLocaleLowerCase('pt-BR');
  let result=state.reminders.filter(item=>{
    const status=reminderStatus(item),date=window.taskViews.dateKey(item.at);
    if(reminderFilters.status==='pending'&&!['pending','overdue','paused'].includes(status))return false;
    if(reminderFilters.status==='today'&&(date!==today||item.completed||item.paused))return false;
    if(reminderFilters.status==='overdue'&&status!=='overdue')return false;
    if(reminderFilters.status==='completed'&&status!=='completed')return false;
    if(reminderFilters.status==='paused'&&status!=='paused')return false;
    if(query&&!`${item.title} ${item.note} ${reminderTypeLabel(item.type)} ${item.priority} ${accountName(item.accountId)}`.toLocaleLowerCase('pt-BR').includes(query))return false;
    return true;
  });
  const rank={urgente:0,alta:1,normal:2,baixa:3};
  result.sort((a,b)=>reminderFilters.sort==='newest'?Date.parse(b.at)-Date.parse(a.at):reminderFilters.sort==='priority'?(rank[a.priority]??2)-(rank[b.priority]??2)||Date.parse(a.at)-Date.parse(b.at):Date.parse(a.at)-Date.parse(b.at));
  return result;
}
function reminderRow(item){
  const status=reminderStatus(item);
  const labels={completed:'Concluído',paused:'Pausado',overdue:'Atrasado',pending:'Agendado'};
  const classes={completed:'connected',paused:'paused',overdue:'open',pending:'idle'};
  return `<article class="reminder-row card"><div class="reminder-copy"><strong>${esc(item.title)}</strong><small>${when(item.at)} · ${esc(reminderTypeLabel(item.type))} · ${esc(item.priority||'normal')}${item.accountId?` · ${esc(accountName(item.accountId))}`:''}${item.note?` · ${esc(item.note)}`:''}</small></div><span class="status ${classes[status]}">${labels[status]}</span><div class="toolbar">${item.completed?'':`<button class="btn btn-small" data-action="toggle-reminder-pause" data-id="${esc(item.id)}">${item.paused?'Continuar':'Pausar'}</button><button class="btn btn-small" data-action="complete-reminder" data-id="${esc(item.id)}">Concluir</button>`}<button class="btn btn-small" data-action="edit-reminder" data-id="${esc(item.id)}">Editar</button><button class="btn btn-small" data-action="manual-google-calendar" data-id="${esc(item.id)}">Adicionar ao Google Agenda</button><button class="btn btn-danger btn-small" data-action="delete-reminder" data-id="${esc(item.id)}">Apagar</button></div></article>`;
}
function unifiedItems(){
  const agenda=window.productivityTools?.getAgenda?.()||[];
  return [...state.reminders.map(item=>({kind:'reminder',at:item.at,title:item.title,source:'Lembrete',id:item.id,completed:item.completed,paused:item.paused,priority:item.priority||'normal',accountId:item.accountId,note:item.note||'',type:item.type||'retorno',completedAt:item.completedAt})),...agenda.map(item=>({kind:'agenda',at:item.at,title:item.title,source:'Agenda comercial',id:item.id,completed:item.status==='completed',paused:false,priority:item.priority||'normal',accountId:item.accountId,note:item.description||'',type:item.type||'tarefa',completedAt:item.completedAt}))].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
}
function unifiedStatus(item){return item.completed?'completed':item.paused?'paused':Date.parse(item.at)<=Date.now()?'overdue':'pending';}
function unifiedRow(item){const done=unifiedStatus(item);const action=item.kind==='reminder'?`<button class="btn btn-small" data-action="edit-reminder" data-id="${esc(item.id)}">Editar</button><button class="btn btn-small" data-action="manual-google-calendar" data-kind="reminder" data-id="${esc(item.id)}">Adicionar ao Google Agenda</button>${item.completed?'':`<button class="btn btn-small" data-action="complete-reminder" data-id="${esc(item.id)}">Concluir</button>`}`:`<button class="btn btn-small" data-action="prod-edit-task" data-id="${esc(item.id)}">Editar</button><button class="btn btn-small" data-action="manual-google-calendar" data-kind="agenda" data-id="${esc(item.id)}">Adicionar ao Google Agenda</button>${item.completed?'':`<button class="btn btn-small" data-action="prod-complete-task" data-id="${esc(item.id)}">Concluir</button>`}`;const labels={completed:'Concluído',paused:'Pausado',overdue:'Atrasado',pending:'Agendado'};return `<article class="unified-productivity-row card ${item.completed?'is-completed':''}"><div class="unified-row-date"><strong>${esc(new Intl.DateTimeFormat('pt-BR',{day:'2-digit',month:'short'}).format(new Date(item.at)))}</strong><small>${esc(new Intl.DateTimeFormat('pt-BR',{hour:'2-digit',minute:'2-digit'}).format(new Date(item.at)))}</small></div><div class="unified-row-copy"><span class="tag">${esc(item.source)}</span><strong>${esc(item.title)}</strong><small>${esc(item.priority)}${item.accountId?` · ${esc(accountName(item.accountId))}`:''}${item.note?` · ${esc(item.note)}`:''}</small></div><span class="status ${done==='completed'?'connected':done==='overdue'?'open':'idle'}">${labels[done]}</span><div class="toolbar">${action}</div></article>`;}
function renderUnifiedProductivity(){
  const items=unifiedItems(); const tabs=window.taskViews.renderTabs('unified-view',unifiedView);
  let body='';
  if(unifiedView==='dashboard') body=window.taskViews.renderDashboard(items,{statusOf:unifiedStatus,atOf:item=>item.at,typeOf:item=>item.type,priorityOf:item=>item.priority,completedAtOf:item=>item.completedAt||item.at,typeLabel:item=>item.source});
  else if(unifiedView==='calendar'){
    const calendarItems=items.map(item=>({...item,status:unifiedStatus(item)}));
    const calendar=window.taskViews.renderCalendar({actionPrefix:'unified',items:calendarItems,month:unifiedCalendarMonth,selectedDate:unifiedSelectedDate,atOf:item=>item.at,statusOf:unifiedStatus});
    const selected=items.filter(item=>window.taskViews.dateKey(item.at)===unifiedSelectedDate);
    body=`<div class="task-calendar-layout">${calendar}<section class="task-calendar-selected"><div class="section-title"><div><h2>${esc(window.taskViews.formatDate(window.taskViews.atNoon(unifiedSelectedDate)))}</h2><p>${selected.length} item(ns) nesta data.</p></div></div><div class="unified-productivity-list">${selected.map(unifiedRow).join('')||'<div class="empty-inline">Nenhum item nesta data.</div>'}</div></section></div>`;
  } else body=`<div class="unified-productivity-single"><div class="section-title"><div><h2>Próximos itens</h2><p>${items.length} item(ns) entre lembretes e agenda comercial.</p></div></div><div class="unified-productivity-list">${items.map(unifiedRow).join('')||'<div class="empty-inline">Nenhum lembrete ou compromisso cadastrado.</div>'}</div></div>`;
  return `${heading('ACOMPANHAMENTO','Lembretes e Agenda','Um único sistema para retornos, compromissos e tarefas comerciais.', '<button class="btn btn-small" data-action="show-reminder-popup">Mostrar pop-up</button><button class="btn btn-small" data-action="add-reminder">＋ Novo lembrete</button><button class="btn btn-primary" data-action="prod-add-task">＋ Novo compromisso</button>')}${tabs}${body}`;
}
function renderReminders(){return renderUnifiedProductivity();}
function systemMediaStatusLabel(status) {
  return ({ granted: 'permitido', denied: 'bloqueado no sistema', restricted: 'restrito pelo sistema', 'not-determined': 'ainda não solicitado', unknown: 'não informado', 'not-supported': 'status indisponível neste sistema' })[status] || 'não informado';
}
function renderMediaSettings() {
  const profiles = state.accounts.map((account) => {
    const media = accountMediaSettings(account);
    return `<article class="media-profile-card" data-media-profile="${esc(account.id)}">
      <div class="media-profile-head"><strong>${esc(account.label)}</strong><span class="muted">Configuração isolada deste número</span></div>
      <div class="media-preference-grid">
        <label class="checkbox-line"><input type="checkbox" data-media-setting="microphone" ${media.microphone ? 'checked' : ''}> Permitir microfone — voz, videochamadas e gravação de áudio</label>
        <label class="checkbox-line"><input type="checkbox" data-media-setting="camera" ${media.camera ? 'checked' : ''}> Permitir câmera — videochamadas</label>
        <label class="checkbox-line"><input type="checkbox" data-media-setting="allowSpeakerSelection" ${media.allowSpeakerSelection ? 'checked' : ''}> Permitir selecionar alto-falante/fone no WhatsApp Web</label>
        <label class="checkbox-line"><input type="checkbox" data-media-setting="audioOutputEnabled" ${media.audioOutputEnabled ? 'checked' : ''}> Reproduzir áudio neste perfil</label>
      </div>
      <p class="field-help">A saída usa o dispositivo padrão do Windows; quando o WhatsApp Web oferece a opção, selecione outro fone/alto-falante nas configurações de chamada. Desmarcar “Reproduzir áudio” silencia somente este perfil.</p>
      <div class="toolbar setting-toolbar"><button class="btn btn-primary btn-small" data-action="save-media-settings" data-id="${esc(account.id)}">Salvar e aplicar</button></div>
    </article>`;
  }).join('');
  const micStatus = systemMediaStatusLabel(state.mediaSystemStatus.microphone);
  const cameraStatus = systemMediaStatusLabel(state.mediaSystemStatus.camera);
  return `<section class="card setting-card"><h2>Áudio, câmera e chamadas por WhatsApp</h2>
    <p>Permita separadamente o microfone, a câmera e a seleção de saída para cada perfil. Só solicitações originadas em <code>https://web.whatsapp.com</code> podem receber essas permissões; extensões e outros sites continuam bloqueados.</p>
    <div class="notice info"><span class="notice-icon">i</span><div><strong>Status de privacidade do sistema</strong>Microfone: ${esc(micStatus)} · Câmera: ${esc(cameraStatus)}. No Windows 10/11, confira também Configurações → Privacidade e segurança → Microfone/Câmera → permitir acesso para aplicativos da área de trabalho.</div></div>
    ${profiles ? `<div class="media-profile-list">${profiles}</div>` : '<div class="empty-inline">Adicione um perfil WhatsApp para configurar os dispositivos de mídia.</div>'}
    <p class="field-help">Alterar permissões pode recarregar uma sessão aberta e encerrar uma chamada em andamento. O app não grava nem envia chamadas; a conexão, os dispositivos e a disponibilidade dependem do WhatsApp Web, do Windows e da rede.</p>
  </section>`;
}
function renderGoogleSettings() {
  const g = state.googleStatus || {};
  return `<section class="card setting-card"><h2>Google Agenda</h2><p>Conecte sua conta Google para criar e atualizar eventos automaticamente ao adicionar itens em Lembretes e Agenda comercial. As credenciais e tokens ficam protegidos pelo cofre seguro do sistema.</p>
    <div class="notice ${g.connected ? 'info' : 'warn'}"><span class="notice-icon">${g.connected ? '✓' : '!'}</span><div><strong>${g.connected ? `Conectado · ${esc(g.calendarName || 'Principal')}` : 'Não conectado'}</strong>${g.connected ? ' Novos itens serão sincronizados com o calendário selecionado.' : ' Configure o OAuth Client do tipo Aplicativo para computador no Google Cloud.'}</div></div>
    <div class="field"><label for="google-client-id">Client ID OAuth</label><input id="google-client-id" maxlength=300 placeholder="...apps.googleusercontent.com"></div>
    <div class="field"><label for="google-client-secret">Client Secret OAuth</label><input id="google-client-secret" type="password" maxlength=300 placeholder="Secret do aplicativo desktop"></div>
    <div class="toolbar setting-toolbar"><button class="btn btn-small" data-action="google-configure">Salvar credenciais</button><button class="btn btn-primary btn-small" data-action="google-connect">${g.connected ? 'Reconectar Google' : 'Conectar Google'}</button>${g.connected ? `<button class="btn btn-small" data-action="google-calendar">Escolher calendário</button><button class="btn btn-danger btn-small" data-action="google-disconnect">Desconectar</button>` : ''}</div>
    <p class="field-help">O primeiro evento criado após a conexão será enviado ao Google Agenda. Cada item guarda o ID do evento para evitar duplicação.</p></section>`;
}

function renderCrmSettings() {
  const c = state.crmStatus || {};
  const last = c.lastResult ? `Último envio: ${c.lastResult.ok ? 'ok' : `falhou (${esc(c.lastResult.reason || c.lastResult.status || 'erro')})`} · ${esc(c.lastResult.event || '')}` : 'Nenhum envio ainda.';
  return `<section class="card setting-card"><h2>Integração CRM</h2>
    <p>Envia ao CRM eventos observados nas sessões conectadas (mensagem nova, etiqueta/status, histórico etiquetado e follow-up de 2h30 em Negociação). Somente leitura do WhatsApp Web: nada é enviado ao cliente. O segredo fica cifrado pelo cofre do sistema (safeStorage), nunca em texto puro.</p>
    <div class="notice ${c.connection?.ready ? 'info' : 'warn'}"><span class="notice-icon">${c.connection?.ready ? '✓' : '!'}</span><div><strong>${esc(c.connection?.title || (c.enabled ? 'Integração ativa' : 'Integração desligada'))}</strong> Fila offline: ${Number(c.queueLength) || 0} evento(s). ${last}${(c.connection?.guidance || []).length ? `<br>${c.connection.guidance.map(esc).join('<br>')}` : ''}</div></div>
    <label class="checkbox-line"><input id="crm-enabled" type="checkbox" ${c.enabled ? 'checked' : ''}> Ativar sincronização com o CRM</label>
    <div class="field"><label for="crm-url">URL do CRM</label><input id="crm-url" type="url" maxlength="500" value="${esc(c.url || c.defaultUrl || '')}" placeholder="${esc(c.defaultUrl || '')}"></div>
    <div class="field"><label for="crm-secret">Segredo (x-painel-secret)</label><input id="crm-secret" type="password" maxlength="500" autocomplete="new-password" placeholder="${c.hasSecret ? '•••••••• (salvo; deixe vazio para manter)' : 'Cole o segredo do CRM'}"></div>
    <div class="toolbar setting-toolbar"><button class="btn btn-primary btn-small" data-action="save-crm">Salvar integração</button><button class="btn btn-small" data-action="test-crm">Testar conexão</button>${c.hasSecret ? '<button class="btn btn-danger btn-small" data-action="clear-crm-secret">Remover segredo</button>' : ''}</div>
    <p class="field-help">A aba <strong>CRM</strong> usa este mesmo segredo (busca, ficha, status, nota, tarefa e cadastro rápido em /api/painel-crm na mesma origem da URL acima) e exige a integração ativada. Limitação do WhatsApp Web: o telefone só é legível quando o contato não está salvo (nome = número) e etiquetas só quando visíveis na lista; nesses casos nada é inventado e o evento não é enviado.</p></section>`;
}
function renderSettings() {
  const memory = state.memory ? `${state.memory.totalMb} MB · ${state.memory.processCount} processos` : 'Ainda não medido';
  const updateStatus = ({ idle: 'Feed não verificado', checking: 'Verificando atualizações…', available: `Versão ${state.updateInfo.version || ''} disponível`, none: 'Aplicativo atualizado', downloading: `Baixando atualização: ${state.updateInfo.percent || 0}%`, downloaded: `Versão ${state.updateInfo.version || ''} baixada`, error: `Falha: ${state.updateInfo.message || 'verifique o feed'}` })[state.updateInfo.state] || 'Feed não verificado';
  return `${heading('PREFERÊNCIAS LOCAIS', 'Configurações', 'Aparência e barras podem ser ajustadas pelos controles no topo e na lateral.')}
    ${renderMediaSettings()}
    ${renderGoogleSettings()}
    ${renderCrmSettings()}
    <section class="card setting-card"><h2>Bloqueio por senha</h2><p>Protege a interface quando o painel abre ou fica sem atividade. A senha nunca é armazenada em texto puro.</p><div class="field"><label for="app-lock-password">Nova senha (mínimo 8 caracteres; vazio desativa)</label><input id="app-lock-password" type="password" maxlength="128" autocomplete="new-password"></div><div class="toolbar setting-toolbar"><button class="btn btn-primary btn-small" data-action="save-app-lock">Salvar bloqueio</button><span class="muted">${appLockStatus.configured ? 'Bloqueio configurado' : 'Bloqueio desativado'}</span></div></section>
    <section class="card setting-card"><h2>Tema do sistema</h2><p>Quando nenhum tema manual está salvo, o painel acompanha automaticamente o tema claro/escuro definido no Windows.</p><button class="btn btn-small" data-action="use-system-theme">Usar tema do Windows</button></section>
    <section class="card setting-card"><h2>Cor e intensidade do painel</h2><p>Escolha a cor principal dos botões, destaques e indicadores. A alteração fica salva somente neste computador e também é usada como referência visual dentro da Central WhatsApp.</p><div class="appearance-controls"><label class="color-control"><span>Cor principal</span><input id="accent-color" type="color" value="${esc(state.accentColor)}" aria-label="Escolher cor principal"></label><label class="intensity-control"><span>Intensidade <output id="accent-intensity-value">${state.accentIntensity}%</output></span><input id="accent-intensity" type="range" min="50" max="140" step="5" value="${state.accentIntensity}" aria-label="Ajustar intensidade da cor"></label></div></section>
    <section class="card setting-card"><h2>Corretor ortográfico integrado</h2><p>As sessões WhatsApp usam o corretor nativo do Chromium em português do Brasil. Palavras incorretas podem receber sublinhado; clique com o botão direito para ver sugestões e, quando apropriado, adicioná-las ao dicionário. Esse recurso corrige ortografia — não faz revisão gramatical avançada, paráfrase nem humanização como o QuillBot. O dicionário Hunspell pode ser baixado na primeira utilização; o corretor não envia o texto digitado ao Google.</p></section>
    <section class="card setting-card"><h2>Extensões de navegador</h2><p>Importe uma cópia instalada localmente de um navegador Chromium ou use um ZIP/diretório descompactado. O app oferece suporte parcial às APIs do Chrome; algumas extensões podem não funcionar. Arquivos CRX, instalação direta pela Chrome Web Store e extensões do Firefox não são aceitos.</p></section>
    <section class="card setting-card"><h2>Tray e uso de memória</h2><p>Ocultar a área do WhatsApp apenas remove a sessão da tela e mantém sua conexão em segundo plano. Suspender encerra a view Chromium, preserva os dados locais e permite recuperar depois. A suspensão automática só funciona quando ativada e respeita a sessão atualmente visível.</p>
      <div class="preference-grid"><label class="checkbox-line"><input id="pref-close-tray" type="checkbox" ${state.preferences.closeToTray ? 'checked' : ''}> Fechar janela para a bandeja do sistema</label>${state.preferences.platform === 'win32' ? `<label class="checkbox-line"><input id="pref-startup" type="checkbox" ${state.preferences.startWithWindows ? 'checked' : ''} ${state.preferences.startupSupported ? '' : 'disabled'}> Iniciar com o Windows${state.preferences.startupSupported ? '' : ' (disponível após empacotamento)'}</label>` : ''}<label class="checkbox-line"><input id="pref-prevent-sleep" type="checkbox" ${state.preferences.preventSleep ? 'checked' : ''}> Impedir suspensão do computador durante o atendimento</label><label class="checkbox-line"><input id="pref-auto-suspend" type="checkbox" ${state.preferences.autoSuspendInactive ? 'checked' : ''}> Ativar suspensão automática de sessões inativas</label><label class="checkbox-line"><input id="pref-idle-suspend-minutes" type="number" min="0" max="1440" step="1" value="${Number(state.preferences.autoSuspendAfterMinutes) || 0}" class="pref-number-input"> Suspender após minutos sem interação (0 = desligado)</label><label class="checkbox-line"><input id="pref-memory-guard" type="number" min="0" max="32768" step="256" value="${Number(state.preferences.memoryLimitMb) || 0}" class="pref-number-input"> Limite de RAM em MB (0 = desligado; suspende somente sessões inativas)</label><label class="checkbox-line"><input id="pref-lock-minutes" type="number" min="0" max="1440" step="5" value="${Number(state.preferences.lockAfterMinutes) || 0}" class="pref-number-input"> Bloquear após minutos sem atividade (0 = desligado)</label><label class="checkbox-line"><input id="pref-restore-sessions" type="checkbox" ${state.preferences.restoreSessionsOnLaunch ? 'checked' : ''}> Reabrir os perfis cadastrados no início para receber alertas em segundo plano</label></div>
      <div class="toolbar setting-toolbar"><button class="btn btn-primary btn-small" data-action="save-preferences">Salvar preferências</button><button class="btn btn-small" data-action="measure-memory">Medir memória do app</button><span id="memory-status" class="muted">${memory}</span></div></section>
    <section class="card setting-card"><h2>Backup e restauração</h2><p>O arquivo é cifrado com a frase secreta que você escolher; guarde a frase separadamente. Inclui perfis e suas configurações, leads, anotações, respostas aprovadas, lembretes, histórico, Links Rápidos, regras de automação, atalhos, preferências e layout, além do armazenamento das sessões — incluindo sessões suspensas e o conteúdo do IndexedDB, com limites. Antes de restaurar, o estado atual é salvo como snapshot cifrado para desfazer depois. Cookies só são restaurados para *.whatsapp.com. Arquivos de extensões e tokens internos não fazem parte do formato; em outro computador o WhatsApp pode solicitar novo QR Code.</p><div class="toolbar setting-toolbar"><button class="btn btn-primary btn-small" data-action="backup-export">Exportar backup cifrado</button><button class="btn btn-small" data-action="backup-restore">Restaurar backup</button><button class="btn btn-small" data-action="backup-undo">Desfazer última restauração</button></div></section>
    <section class="card setting-card"><h2>Atualizações automáticas</h2><p>Requer uma instalação NSIS assinada e um feed HTTPS da organização contendo os metadados de release. Não configurado por padrão. Builds portáteis ZIP não são atualizados automaticamente; sem certificado de publicação, o SmartScreen pode continuar exibindo alerta.</p>
      <div class="field"><label for="update-feed">URL HTTPS do feed de atualizações</label><input id="update-feed" type="url" maxlength="500" placeholder="https://servidor-da-organizacao/updates/" value="${esc(state.preferences.updateFeed || '')}"><div class="field-help">A URL deve apontar para o diretório que contém latest.yml e os arquivos assinados. Nunca use links com usuário/senha.</div></div>
      <div class="toolbar setting-toolbar"><button class="btn btn-small" data-action="save-update-feed">Salvar URL</button><button class="btn btn-small" data-action="check-updates" ${state.preferences.updaterSupported && state.preferences.updateFeed ? '' : 'disabled'}>Verificar agora</button><button class="btn btn-small" data-action="download-update" ${state.updateInfo.state === 'available' ? '' : 'disabled'}>Baixar atualização</button><button class="btn btn-primary btn-small" data-action="install-update" ${state.updateInfo.state === 'downloaded' ? '' : 'disabled'}>Instalar e reiniciar</button><span id="update-status" class="muted">${esc(updateStatus)}</span></div></section>
    <section class="card setting-card"><h2>Backup automático e segurança</h2><p>O backup manual continua cifrado com AES-256-GCM e frase secreta. Estas preferências não enviam dados para a nuvem e não incluem cookies, tokens ou conteúdo do WhatsApp.</p><div class="preference-grid"><label class="checkbox-line"><input id="security-auto-backup" type="checkbox" ${readUiPreference('security-auto-backup','false') === 'true' ? 'checked' : ''}> Lembrar de revisar o backup periodicamente</label><label class="checkbox-line"><input id="security-integrity-check" type="checkbox" ${readUiPreference('security-integrity-check','true') !== 'false' ? 'checked' : ''}> Verificar o cofre ao abrir o painel</label></div><div class="toolbar setting-toolbar"><button class="btn btn-small" data-action="save-security-preferences">Salvar segurança</button><button class="btn btn-small" data-action="verify-storage">Verificar armazenamento</button><span class="muted">${readUiPreference('last-backup-at','') ? `Último backup: ${when(readUiPreference('last-backup-at',''))}` : 'Nenhum backup manual registrado nesta interface'}</span></div></section>
    <section class="card setting-card"><h2>Privacidade e armazenamento</h2><p>As sessões WhatsApp são isoladas por perfil e o histórico, respostas, lembretes, agenda, notificações e diagnósticos são cifrados no cofre local quando o sistema oferece criptografia. Extensões podem acessar conteúdo conforme as permissões declaradas; carregue apenas código autorizado. Se o cofre não puder ser descriptografado, o painel bloqueia gravações para preservar o arquivo. Contatos/campanhas antigos continuam preservados e não são exibidos nem usados.</p></section>`;
}
function renderWorkspace() {
  const account = state.accounts.find((item) => item.id === state.selectedAccountId);
  if (state.workspaceCollapsed) return `${heading('SESSÕES EM SEGUNDO PLANO', 'Central WhatsApp recolhida', 'A área do WhatsApp foi ocultada, mas as sessões já abertas ficam residentes enquanto o aplicativo estiver aberto.', '<button class="btn btn-primary" data-action="expand-workspace">Mostrar WhatsApp</button>')}`;
  return `${heading('SESSÕES INTERNAS', 'Central WhatsApp', account ? `Sessão selecionada: ${esc(account.label)}. Use a navegação rápida ou Ctrl+Shift+1–9; os demais perfis ficam disponíveis sob demanda para trocar de número.` : 'Selecione um perfil na lista à esquerda ou abra um QR na página Números WhatsApp.', `<button class="btn btn-primary" data-action="workspace-open-selected" ${account ? '' : 'disabled'}>Abrir sessão</button>`)}
    ${notice('Sessões residentes', 'Recolher a área ou alternar para outro perfil oculta a view, sem destruí-la. As extensões continuam sujeitas às APIs compatíveis, à conexão e ao estado da conta; a continuidade de tarefas não é garantida.', 'warn')}
    <section class="card setting-card workspace-help"><h2>Posicione a sessão</h2><p>Use os controles acima para alternar entre Computador, Celular e Lado a lado, redimensionar a área e reposicionar a view.</p><div class="toolbar"><button class="btn btn-small" data-action="save-layout-preset">Salvar layout</button><button class="btn btn-small" data-action="load-layout-preset">Carregar layout</button></div><p class="extension-warning">Importe apenas extensões autorizadas e revise as permissões. Muitas sessões ativas podem aumentar o consumo de memória, CPU e bateria.</p></section>`;
}
function renderOfficialQueries() {
  return `${heading('PORTAIS EXTERNOS', 'Consultas oficiais', 'Atalhos para os portais da Receita Federal, gov.br e Hapvida Corretor. As consultas e os logins acontecem no navegador padrão, fora do painel.')}
    ${notice('Acesso e privacidade', 'O painel não solicita nem armazena senha, código de autenticação, cookie ou resultado de consulta. Faça login somente no domínio oficial aberto pelo navegador. O preenchimento, eventuais verificações e o envio dos dados são feitos diretamente no portal.', 'info')}
    <section class="card official-cnpj-card"><div><h2>Copiar CNPJ para usar no portal</h2><p>Informe o número somente para copiá-lo à área de transferência; ele não é salvo pelo painel.</p></div><div class="official-cnpj-controls"><input id="official-cnpj" type="text" inputmode="numeric" maxlength="18" autocomplete="off" placeholder="00.000.000/0000-00" aria-label="CNPJ para copiar"><button class="btn btn-small" data-action="copy-official-cnpj">Copiar CNPJ</button></div><small class="field-help">A consulta pública exige que você cole o número e conclua as etapas apresentadas pelo site da Receita.</small></section>
    <div class="official-site-grid">
      <article class="card official-site-card"><span class="official-site-tag">MEI · gov.br</span><h2>Portal do MEI / consulta</h2><p>Acesse a área de consulta do MEI. Se o portal solicitar autenticação, faça-a diretamente no navegador oficial.</p><small>mei.receita.economia.gov.br</small><button class="btn btn-primary btn-small" data-action="open-official-site" data-site="mei">Abrir portal do MEI</button></article>
      <article class="card official-site-card"><span class="official-site-tag">Receita Federal</span><h2>Consulta pública do CNPJ</h2><p>Abra a consulta pública de dados cadastrais de pessoa jurídica.</p><small>solucoes.receita.fazenda.gov.br</small><button class="btn btn-primary btn-small" data-action="open-official-site" data-site="cnpj">Abrir consulta de CNPJ</button></article>
      <article class="card official-site-card"><span class="official-site-tag">Receita Federal</span><h2>Situação cadastral do CPF</h2><p>Atalho complementar para consulta de CPF; não substitui a consulta de CNPJ.</p><small>servicos.receita.fazenda.gov.br</small><button class="btn btn-small" data-action="open-official-site" data-site="cpf">Abrir consulta de CPF</button></article>
      <article class="card official-site-card"><span class="official-site-tag">Acesso de corretor</span><h2>Portal do Corretor Hapvida</h2><p>Acesse o login de corretor da Hapvida. Use suas credenciais apenas na página oficial.</p><small>hapvida.com.br</small><button class="btn btn-small" data-action="open-official-site" data-site="hapvida">Abrir portal Hapvida</button></article>
    </div>`;
}
function renderResponseItems() {
  const host = $('#response-list');
  if (!host) return;
  const query = state.responseSearch.trim().toLocaleLowerCase('pt-BR');
  const responses = state.responses.filter((item) => {
    const scoped = state.responseProfileFilter === 'all' || !item.accountId || item.accountId === state.responseProfileFilter;
    return scoped && `${item.title} ${item.category} ${item.body}`.toLocaleLowerCase('pt-BR').includes(query);
  });
  if (!responses.length) {
    host.innerHTML = `<div class="empty-inline">${state.responses.length ? 'Nenhuma resposta corresponde à busca.' : 'Sua biblioteca está vazia. Adicione textos aprovados internamente para encontrá-los e copiá-los rapidamente.'}</div>`;
    return;
  }
  host.innerHTML = responses.map((item) => `<article class="response-card card">
    <div class="response-head"><div><span class="tag">${esc(item.category || 'Geral')}</span><span class="tag">${item.accountId ? esc(accountName(item.accountId)) : 'Todos os perfis'}</span><h2>${esc(item.title)}</h2></div><span class="status ${item.approved ? 'connected' : 'pending'}">${item.approved ? 'Aprovada internamente' : 'Pendente de aprovação'}</span></div>
    <pre>${esc(item.body)}</pre>
    <div class="response-actions"><button class="btn btn-primary btn-small" data-action="copy-response" data-id="${esc(item.id)}" ${item.approved ? '' : 'disabled'}>Copiar texto</button><button class="btn btn-small" data-action="edit-response" data-id="${esc(item.id)}">Editar</button><button class="btn btn-danger btn-small" data-action="delete-response" data-id="${esc(item.id)}">Remover</button></div>
  </article>`).join('');
}
function renderResponses() {
  const selected = state.responseProfileFilter;
  const profileOptions = `<option value="all" ${selected === 'all' ? 'selected' : ''}>Todos os perfis</option>${state.accounts.map((account) => `<option value="${esc(account.id)}" ${selected === account.id ? 'selected' : ''}>${esc(account.label)}</option>`).join('')}`;
  return `${heading('TEXTOS LOCAIS', 'Respostas aprovadas', 'Organize mensagens autorizadas pela sua equipe e copie-as para revisar antes de usar.', '<button class="btn btn-primary" data-action="add-response">＋ Nova resposta</button>')}
    ${notice('Somente textos revisados', 'O painel não envia respostas. Cadastre apenas conteúdo aprovado pela empresa; modelos pendentes ficam bloqueados para cópia até você marcar que houve aprovação interna.', 'warn')}
    <label class="response-search-label" for="response-search">Buscar por título, categoria ou texto</label><input id="response-search" class="response-search" type="search" maxlength="100" placeholder="Ex.: apresentação, retorno…" value="${esc(state.responseSearch)}">
    <div class="response-filter"><label for="response-profile-filter">Mostrar para</label><select id="response-profile-filter">${profileOptions}</select></div><div id="response-list" class="response-list"></div>`;
}
function responseDialog(response = null) {
  const editing = Boolean(response);
  openDialog(`<h2>${editing ? 'Editar resposta' : 'Nova resposta aprovada'}</h2><p>Os textos ficam somente neste computador. Marque aprovação apenas depois da revisão interna.</p>
    <div class="field"><label for="response-title">Título</label><input id="response-title" maxlength="100" value="${esc(response?.title || '')}" placeholder="Ex.: Apresentação inicial"></div>
    <div class="field"><label for="response-category">Categoria</label><input id="response-category" maxlength="40" value="${esc(response?.category || '')}" placeholder="Ex.: Primeiro contato"></div>
    <div class="field"><label for="response-account">Disponível em</label><select id="response-account"><option value="" ${!response?.accountId ? 'selected' : ''}>Todos os perfis</option>${state.accounts.map((account) => `<option value="${esc(account.id)}" ${response?.accountId === account.id ? 'selected' : ''}>${esc(account.label)}</option>`).join('')}</select></div>
    <div class="field"><label for="response-body">Texto</label><textarea id="response-body" maxlength="4000" placeholder="Digite ou cole o texto revisado">${esc(response?.body || '')}</textarea><div class="field-help">Até 4.000 caracteres. O painel apenas copia; não envia para o WhatsApp.</div></div>
    <label class="checkbox-line"><input id="response-approved" type="checkbox" ${response?.approved ? 'checked' : ''}> Confirmo que este texto foi aprovado internamente para uso.</label>
    <div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancelar</button><button class="btn btn-primary" data-action="save-response" data-id="${esc(response?.id || '')}">Salvar resposta</button></div>`);
  $('#response-title').focus();
}

// Seletor de sessão (18/12/2026): pedido vindo do CRM (deep link
// painel-multisessao://conversa), de link wa.me/api.whatsapp ou do botão
// WhatsApp de um lead. Nada abre antes da escolha; a conversa abre direto
// no WhatsApp Web da sessão escolhida, sem enviar mensagem.
function formatPhoneBR(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  const national = digits.startsWith('55') ? digits.slice(2) : digits;
  if (national.length === 11) return `(${national.slice(0, 2)}) ${national.slice(2, 7)}-${national.slice(7)}`;
  if (national.length === 10) return `(${national.slice(0, 2)}) ${national.slice(2, 6)}-${national.slice(6)}`;
  return String(phone || '');
}
function lastUsedConversationAccount() {
  try { return JSON.parse(localStorage.getItem('conversation-last-account') || '{}') || {}; } catch { return {}; }
}
async function openConversationInAccount(accountId, choice) {
  const result = await window.panelApi.accounts.openPhone(accountId, choice.phone, choice.text || '');
  if (!result.ok) { showToast(result.reason === 'invalid_phone' ? 'Telefone inválido para abrir a conversa.' : 'Não foi possível abrir a conversa nessa sessão.', 'error'); return false; }
  const account = state.accounts.find((item) => item.id === accountId);
  try { localStorage.setItem('conversation-last-account', JSON.stringify({ accountId, phone: window.crmSync?.accountPhone(account) || '' })); } catch {}
  pendingConversationChoice = null;
  state.selectedAccountId = accountId; state.workspaceCollapsed = false; closeDialog(); go('workspace');
  showToast(`Conversa aberta em “${accountName(accountId)}”. Nenhuma mensagem foi enviada.`);
  // Aba CRM: casa o telefone aberto com a ficha (mostra na aba + toast).
  void matchCrmContext({ source: 'open', accountId, phone: choice.phone, name: choice.name || '' }, { announceMissing: true });
  return true;
}
function openConversationSelector(request = {}) {
  if (appLocked) { pendingConversationRequests.push(request); return; }
  if (!rendererReady) { pendingConversationRequests.push(request); return; }
  if (!state.accounts.length) { showToast('Cadastre um perfil WhatsApp antes de abrir uma conversa.', 'warn'); return; }
  pendingConversationChoice = { phone: request.phone || '', text: request.text || '', name: request.name || '', prefer: request.prefer || '' };
  const lastUsed = lastUsedConversationAccount();
  const ordered = window.crmSync.orderAccountsForSelector(state.accounts, state.sessionStatuses, {
    prefer: pendingConversationChoice.prefer,
    lastUsedAccountId: lastUsed.accountId || '',
    lastUsedPhone: lastUsed.phone || ''
  });
  const connected = ordered.filter((item) => item.status.enabled);
  // Só uma sessão conectada: abre direto nela, sem seletor.
  if (connected.length === 1) { void openConversationInAccount(connected[0].account.id, pendingConversationChoice); return; }
  const destino = pendingConversationChoice.name
    ? `${esc(pendingConversationChoice.name)} · ${esc(formatPhoneBR(pendingConversationChoice.phone))}`
    : esc(formatPhoneBR(pendingConversationChoice.phone));
  const buttons = ordered.map(({ account, status, isPrefer, isLastUsed }) => {
    const detail = state.sessionStatuses[account.id]?.detail || '';
    const badges = `${isPrefer ? '<span class="conversation-badge">Preferido (CRM)</span>' : ''}${isLastUsed ? '<span class="conversation-badge">Último usado</span>' : ''}${account.id === state.selectedAccountId ? '<span class="conversation-badge">Atual</span>' : ''}`;
    const aviso = status.enabled ? '' : '<span class="conversation-account-warning">Não conectada — reconecte esta sessão para falar por ela.</span>';
    return `<button class="btn conversation-account-choice${isPrefer || isLastUsed ? ' is-highlighted' : ''}" data-action="choose-conversation-account" data-id="${esc(account.id)}" ${status.enabled ? '' : 'disabled'}><strong><span class="session-status-dot status-${status.color}" aria-hidden="true"></span>${esc(account.label)}${badges}</strong><span class="conversation-account-detail">${esc(status.label)}${detail ? ` · ${esc(detail)}` : ''}</span>${aviso}</button>`;
  }).join('');
  const noneConnected = connected.length === 0
    ? '<div class="notice warn"><span class="notice-icon">!</span><div><strong>Nenhuma sessão conectada</strong>Conecte um WhatsApp (QR) na Central WhatsApp e tente de novo.</div></div>' : '';
  openDialog(`<h2>Por qual WhatsApp falar?</h2><p>Conversa com ${destino}. Escolha a sessão/número que vai entrar em contato; a conversa abre direto nela, sem enviar mensagem automaticamente.</p>${noneConnected}${pendingConversationChoice.text ? `<div class="field"><label>Mensagem preparada</label><div class="field-help">${esc(pendingConversationChoice.text)}</div></div>` : ''}${buttons}<div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancelar</button></div>`);
}
window.openConversationSelector = openConversationSelector;
function receiveConversationRequest(request) {
  if (appLocked || !rendererReady) { pendingConversationRequests.push(request); return; }
  openConversationSelector(request);
}
function openPhoneDialog(defaultAccountId = state.selectedAccountId) {
  if (!state.accounts.length) { showToast('Cadastre um perfil WhatsApp antes de abrir uma conversa.', 'warn'); return; }
  const options = state.accounts.map((account) => `<option value="${esc(account.id)}" ${account.id === defaultAccountId ? 'selected' : ''}>${esc(account.label)}</option>`).join('');
  openDialog(`<h2>Abrir conversa por telefone</h2><p>Informe DDD e número. O painel abrirá o link do WhatsApp Web no perfil escolhido, sem salvar o contato e sem enviar mensagem automaticamente.</p>
    <div class="field"><label for="phone-account">Perfil WhatsApp</label><select id="phone-account">${options}</select></div>
    <div class="field"><label for="direct-phone">Telefone brasileiro</label><input id="direct-phone" inputmode="tel" maxlength="20" placeholder="(11) 91234-5678" autocomplete="off"><div class="field-help">Digite DDD + número. O código do Brasil (55) é incluído automaticamente.</div></div>
    <div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancelar</button><button class="btn btn-primary" data-action="open-phone">Abrir conversa</button></div>`);
  $('#direct-phone').focus();
}
function localDateTimeValue(value) {
  const date = value ? new Date(value) : new Date(Date.now() + 60 * 60 * 1000);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}
function reminderDialog(reminder = null) {
  const options = `<option value="">Sem perfil vinculado</option>${state.accounts.map((account) => `<option value="${esc(account.id)}" ${account.id === reminder?.accountId ? 'selected' : ''}>${esc(account.label)}</option>`).join('')}`;
  const types=[['follow-up','Follow-up'],['ligacao','Ligação agendada'],['retorno','Retorno comercial'],['cotacao','Cotação'],['proposta','Proposta'],['documentacao','Documentação'],['tarefa','Tarefa personalizada']];
  const priorities=[['baixa','Baixa'],['normal','Normal'],['alta','Alta'],['urgente','Urgente']];
  openDialog(`<h2>${reminder ? 'Editar lembrete' : 'Novo lembrete'}</h2><p>O alerta aparece em uma janela flutuante do Windows enquanto o painel estiver em execução.</p>
    <div class="field"><label for="reminder-title">Título</label><input id="reminder-title" maxlength="120" value="${esc(reminder?.title || '')}" placeholder="Ex.: Retornar ligação"></div>
    <div class="field-row"><div class="field"><label for="reminder-type">Tipo</label><select id="reminder-type">${types.map(([id,label])=>`<option value="${id}" ${(reminder?.type||'retorno')===id?'selected':''}>${label}</option>`).join('')}</select></div><div class="field"><label for="reminder-priority">Urgência</label><select id="reminder-priority">${priorities.map(([id,label])=>`<option value="${id}" ${(reminder?.priority||'normal')===id?'selected':''}>${label}</option>`).join('')}</select></div></div>
    <div class="field"><label for="reminder-at">Data e horário</label><input id="reminder-at" type="datetime-local" value="${localDateTimeValue(reminder?.at)}"></div>
    <div class="field"><label for="reminder-account">Perfil (opcional)</label><select id="reminder-account">${options}</select></div>
    <div class="field"><label for="reminder-note">Observação (opcional)</label><textarea id="reminder-note" maxlength="500" placeholder="Contexto do retorno">${esc(reminder?.note || '')}</textarea></div>
    <div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancelar</button><button class="btn btn-primary" data-action="save-reminder" data-id="${esc(reminder?.id || '')}">Salvar lembrete</button></div>`);
  $('#reminder-title').focus();
}
function backupExportDialog() {
  openDialog(`<h2>Exportar backup cifrado</h2><p>Escolha uma frase secreta com pelo menos 12 caracteres e confirme-a. O arquivo é cifrado; a frase não é armazenada pelo app. Se esquecê-la, não será possível restaurar. Sessões suspensas são abertas brevemente para capturar o login — o celular pode mostrar a notificação de WhatsApp Web ativo.</p>
    <div class="field"><label for="backup-passphrase">Frase secreta</label><input id="backup-passphrase" type="password" minlength="12" maxlength="128" autocomplete="new-password"></div>
    <div class="field"><label for="backup-passphrase-confirm">Confirmar frase</label><input id="backup-passphrase-confirm" type="password" minlength="12" maxlength="128" autocomplete="new-password"></div>
    <div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancelar</button><button class="btn btn-primary" data-action="backup-export-confirm">Exportar arquivo cifrado</button></div>`);
  $('#backup-passphrase').focus();
}
function backupRestoreDialog() {
  openDialog(`<h2>Restaurar backup cifrado</h2><p>Digite a mesma frase secreta usada na exportação. O arquivo só será aplicado após validação e sua confirmação; perfis se mesclam e respostas/lembretes/histórico serão substituídos. Antes de aplicar, o estado atual é salvo como snapshot cifrado para desfazer depois.</p>
    <div class="field"><label for="restore-passphrase">Frase secreta</label><input id="restore-passphrase" type="password" minlength="12" maxlength="128" autocomplete="current-password"></div>
    <div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancelar</button><button class="btn btn-primary" data-action="backup-restore-confirm">Escolher arquivo</button></div>`);
  $('#restore-passphrase').focus();
}
// Estado que só o renderer conhece e que entra no backup v2 (Fase 4,
// M-02) — também usado para montar o snapshot pré-restauração no main.
function backupPayload() {
  let layoutPresets = {};
  try { layoutPresets = JSON.parse(localStorage.getItem('layout-presets') || '{}'); } catch {}
  return {
    responses: state.responses, reminders: state.reminders, activity: state.activity,
    agenda: state.agenda, notifications: state.notifications, diagnostics: state.diagnostics,
    quickLinks: state.quickLinks, quickLinkGroups: state.quickLinkGroups,
    automationRules: window.operationsTools?.getRules?.() || [],
    shortcuts: window.productivityTools?.getShortcuts?.() || {},
    dashboardHidden: state.dashboardHidden || [], layoutPresets
  };
}
// Aplica o resultado de uma restauração ou de um desfazer no estado do
// renderer. Seções `null` no resultado significam "não estava no backup":
// o estado atual é preservado, nunca apagado.
function applyBackupResult(result) {
  state.accounts = result.accounts; state.responses = result.responses; state.reminders = result.reminders; state.activity = result.activity; state.agenda = result.agenda || []; state.notifications = result.notifications || []; state.diagnostics = result.diagnostics || [];
  window.salesTools?.replaceData?.(result.leads, result.notes); window.productivityTools?.replaceData?.({ agenda: state.agenda, notifications: state.notifications, diagnostics: state.diagnostics });
  if (Array.isArray(result.quickLinks)) { state.quickLinks = result.quickLinks; persistQuickLinks(); }
  if (Array.isArray(result.quickLinkGroups)) { state.quickLinkGroups = result.quickLinkGroups; persistQuickLinkGroups(); }
  if (Array.isArray(result.automationRules)) window.operationsTools?.setRules?.(result.automationRules);
  if (result.shortcuts && typeof result.shortcuts === 'object') window.productivityTools?.setShortcuts?.(result.shortcuts);
  if (Array.isArray(result.dashboardHidden)) { state.dashboardHidden = result.dashboardHidden; try { localStorage.setItem('dashboard-hidden', JSON.stringify(state.dashboardHidden)); } catch {} }
  if (result.layoutPresets && typeof result.layoutPresets === 'object') { try { localStorage.setItem('layout-presets', JSON.stringify(result.layoutPresets)); } catch {} }
  if (result.layout) state.viewLayout = result.layout;
  state.secureStorageAvailable = true; state.vaultCanWrite = true; state.vaultState = 'loaded'; state.vaultWriteWarned = false;
  try { localStorage.removeItem('approved-response-library'); } catch {}
  state.selectedAccountId = state.accounts[0]?.id || ''; if (ensureWelcomeResponse()) void persistResponses();
}
function renderSessionNav() {
  const nav = $('#session-nav');
  if (!nav) return;
  const modeLabels = { desktop: 'Computador', columns: 'Lado a lado', mobile: 'Celular' };
  const modeStatus = $('#sidebar-layout-status');
  if (modeStatus) { modeStatus.textContent = `Modo: ${modeLabels[state.viewLayout.mode] || 'Computador'}`; modeStatus.hidden = state.page !== 'workspace'; }
  appShell.dataset.layoutMode = state.viewLayout.mode || 'desktop';
  nav.innerHTML = state.accounts.map((account, index) => {
    const status = accountStatus(account);
    const unread = state.unreadCounts[account.id] || 0;
    const tags = Array.isArray(account.tags) ? account.tags : [];
    const tagsMarkup = tags.length ? `<span class="session-nav-tags">${tags.map((tag) => `<span class="session-nav-tag">${esc(tag)}</span>`).join('')}</span>` : '';
    const profileMarkup = `<span class="session-nav-copy"><span class="session-nav-name" title="${esc(account.label)}">${esc(account.label)}</span>${tagsMarkup}</span>`;
    if (account.hiddenInSidebar) return `<div class="session-nav-row is-hidden" data-session-row data-account-id="${esc(account.id)}" title="${esc(account.label)} está oculto na barra lateral"><button type="button" class="session-nav-open" data-open-session="${esc(account.id)}" aria-label="Abrir ${esc(account.label)}"><i class="session-dot ${status.key}"></i>${profileMarkup}</button><button type="button" class="session-visibility" data-action="toggle-account-sidebar" data-id="${esc(account.id)}" title="Mostrar na barra lateral" aria-label="Mostrar ${esc(account.label)} na barra lateral">◉</button></div>`;
    return `<div class="session-nav-row ${state.visibleAccountIds.includes(account.id) ? 'visible-session' : ''}" data-session-row data-account-id="${esc(account.id)}" draggable="true" title="${esc(account.label)}"><label class="session-select" title="Exibir este WhatsApp"><input type="checkbox" data-toggle-session="${esc(account.id)}" ${state.visibleAccountIds.includes(account.id) ? 'checked' : ''}><span></span></label><button type="button" class="session-nav-open ${account.id === state.selectedAccountId ? 'active' : ''}" data-open-session="${esc(account.id)}" aria-label="Abrir ${esc(account.label)} · ${esc(status.label)}"><span class="session-drag-grip" aria-hidden="true">⠿</span><i class="session-dot ${status.key}"></i>${profileMarkup}${unread ? `<b class="unread-badge">${unread > 99 ? '99+' : unread}</b>` : ''}</button><button type="button" class="session-visibility" data-action="toggle-account-sidebar" data-id="${esc(account.id)}" title="Ocultar ${esc(account.label)} na barra lateral" aria-label="Ocultar ${esc(account.label)} na barra lateral">◌</button><span class="session-order-controls"><button type="button" data-action="move-account-up" data-id="${esc(account.id)}" aria-label="Mover ${esc(account.label)} para cima" title="Mover para cima" ${index === 0 ? 'disabled' : ''}>↑</button><button type="button" data-action="move-account-down" data-id="${esc(account.id)}" aria-label="Mover ${esc(account.label)} para baixo" title="Mover para baixo" ${index === state.accounts.length - 1 ? 'disabled' : ''}>↓</button></span></div>`;
  }).join('');
  const quick = $('#quick-session-switch');
  if (quick) {
    quick.innerHTML = `<option value="">Trocar WhatsApp…</option>${state.accounts.map((account) => `<option value="${esc(account.id)}">${esc(account.label)}${state.unreadCounts[account.id] ? ` · ${state.unreadCounts[account.id]} não lidas` : ''} · ${esc(accountStatus(account).label)}</option>`).join('')}`;
    quick.value = state.selectedAccountId || '';
    quick.disabled = state.accounts.length === 0;
  }
}
async function saveAccountOrder(orderedAccounts) {
  const result = await window.panelApi.accounts.reorder(orderedAccounts.map((account) => account.id));
  if (!result?.ok) { showToast('Não foi possível salvar a nova ordem dos perfis.', 'error'); return false; }
  state.accounts = Array.isArray(result.accounts) ? result.accounts : orderedAccounts;
  renderSessionNav();
  if (['overview', 'accounts'].includes(state.page)) render();
  return true;
}
async function moveAccountBy(accountId, delta) {
  const from = state.accounts.findIndex((account) => account.id === accountId), to = from + delta;
  if (from < 0 || to < 0 || to >= state.accounts.length) return;
  const next = state.accounts.slice(), [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  if (await saveAccountOrder(next)) showToast(`“${moved.label}” movido para a posição ${to + 1}.`);
}
const sessionNavElement = $('#session-nav');
let draggedSessionAccountId = '';
if (sessionNavElement) {
  sessionNavElement.addEventListener('dragstart', (event) => {
    const row = event.target.closest('[data-session-row]');
    if (!row) return;
    draggedSessionAccountId = row.dataset.accountId || '';
    event.dataTransfer?.setData('text/plain', draggedSessionAccountId);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    row.classList.add('dragging');
  });
  sessionNavElement.addEventListener('dragover', (event) => {
    const row = event.target.closest('[data-session-row]');
    if (!draggedSessionAccountId || !row) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    row.classList.add('drag-over');
  });
  sessionNavElement.addEventListener('dragleave', (event) => event.target.closest('[data-session-row]')?.classList.remove('drag-over'));
  sessionNavElement.addEventListener('dragend', () => {
    sessionNavElement.querySelectorAll('.dragging,.drag-over').forEach((row) => row.classList.remove('dragging', 'drag-over'));
    draggedSessionAccountId = '';
  });
  sessionNavElement.addEventListener('drop', async (event) => {
    const row = event.target.closest('[data-session-row]');
    if (!draggedSessionAccountId || !row) return;
    event.preventDefault();
    const sourceId = draggedSessionAccountId, targetId = row.dataset.accountId || '';
    sessionNavElement.querySelectorAll('.dragging,.drag-over').forEach((item) => item.classList.remove('dragging', 'drag-over'));
    draggedSessionAccountId = '';
    if (sourceId === targetId) return;
    const from = state.accounts.findIndex((account) => account.id === sourceId), to = state.accounts.findIndex((account) => account.id === targetId);
    if (from < 0 || to < 0) return;
    const next = state.accounts.slice(), [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    if (await saveAccountOrder(next)) showToast(`Ordem salva; “${moved.label}” agora está na posição ${to + 1}.`);
  });
}
function renderWorkspaceTools() {
  const tools = $('#workspace-tools');
  if (!tools) return;
  const workspaceActive = state.page === 'workspace';
  const topbar = $('.topbar');
  topbar?.classList.toggle('workspace-active', workspaceActive);
  topbar?.classList.toggle('workspace-controls-collapsed', workspaceActive && (state.workspaceToolsCollapsed || state.workspaceCollapsed));
  appShell.dataset.layoutMode = state.viewLayout.mode || 'desktop';
  const modeStatus = $('#sidebar-layout-status');
  if (modeStatus) { modeStatus.textContent = `Modo: ${{ desktop: 'Computador', columns: 'Lado a lado', mobile: 'Celular' }[state.viewLayout.mode] || 'Computador'}`; modeStatus.hidden = !workspaceActive; }
  appShell.classList.toggle('topbar-collapsed', state.topbarCollapsed && !workspaceActive);
  tools.hidden = state.page !== 'workspace';
  tools.classList.toggle('collapsed', state.workspaceCollapsed);
  tools.classList.toggle('toolbar-collapsed', state.workspaceToolsCollapsed);
  $('#workspace-collapse').textContent = state.workspaceCollapsed ? 'Expandir WhatsApp' : 'Recolher WhatsApp';
  const toolsToggle = $('#workspace-tools-toggle');
  toolsToggle.textContent = state.workspaceToolsCollapsed ? '⌄ Mostrar controles' : '⌃ Recolher controles';
  toolsToggle.setAttribute('aria-expanded', String(!state.workspaceToolsCollapsed));
  document.querySelectorAll('[data-layout]').forEach((button) => { button.classList.toggle('active', button.dataset.layout === state.viewLayout.mode); button.disabled = state.workspaceCollapsed || state.workspaceToolsCollapsed; });
  const width = $('#view-width'), height = $('#view-height'), pad = $('#position-pad'), marker = $('#position-marker');
  if (width && height && marker) {
    width.max = String(Math.max(320, window.innerWidth - (state.sidebarCollapsed ? 68 : 250)));
    const toolbarHeight = topbar?.getBoundingClientRect().height || (state.workspaceToolsCollapsed || state.workspaceCollapsed ? 48 : 78);
    height.max = String(Math.max(360, window.innerHeight - toolbarHeight));
    width.value = String(Math.min(state.viewLayout.width, Number(width.max)));
    height.value = String(Math.min(state.viewLayout.height, Number(height.max)));
    $('#width-value').textContent = `${width.value} px`; $('#height-value').textContent = `${height.value} px`;
    const zoom = $('#view-zoom');
    const accountZoom = Number(state.viewLayout.zoomByAccount?.[state.selectedAccountId]) || 1;
    if (zoom) { zoom.value = String(Math.round(accountZoom * 100)); $('#zoom-value').textContent = `${zoom.value}%`; zoom.disabled = state.workspaceCollapsed || state.workspaceToolsCollapsed; }
    width.disabled = height.disabled = state.workspaceCollapsed || state.workspaceToolsCollapsed || state.viewLayout.mode === 'desktop';
    pad?.classList.toggle('disabled', state.workspaceCollapsed || state.workspaceToolsCollapsed || state.viewLayout.mode === 'desktop');
    marker.style.left = `${state.viewLayout.x * 100}%`; marker.style.top = `${state.viewLayout.y * 100}%`;
  }
  const columns = $('#workspace-columns');
  if (columns) columns.textContent = `${state.visibleAccountIds.length || (state.selectedAccountId ? 1 : 0)} WhatsApp(s) visível(is)`;
  const select = $('#workspace-extension');
  const extensions = state.accounts.find((item) => item.id === state.selectedAccountId)?.extensions || [];
  if (select) {
    select.innerHTML = extensions.length ? extensions.map((extension) => `<option value="${esc(extension.id)}">${esc(extension.name)}</option>`).join('') : '<option value="">Sem extensões</option>';
    select.disabled = state.workspaceCollapsed || state.workspaceToolsCollapsed || extensions.length === 0;
    $('[data-action="launch-extension"]')?.toggleAttribute('disabled', state.workspaceCollapsed || state.workspaceToolsCollapsed || extensions.length === 0);
  }
}
window.addEventListener('resize', () => { if (state.page === 'workspace') renderWorkspaceTools(); });
// Busca global (0.22.33): procura nos chats carregados de todas as
// sessões abertas de uma vez; clicar abre na sessão certa.
async function runChatSearch() {
  state.chatSearchLoading = true; render();
  try {
    state.chatSearchFilters = readInboxFilters('search');
    const result = await window.panelApi.chats.search(state.chatSearchQuery, state.chatSearchFilters);
    state.chatSearchResults = result?.results || [];
    state.chatSearchMeta = { searched: result?.searchedSessions || [], skipped: result?.skippedSessions || [] };
  } catch {
    state.chatSearchResults = [];
    state.chatSearchMeta = { searched: [], skipped: [] };
    showToast('Não foi possível buscar nas sessões agora.', 'error');
  } finally { state.chatSearchLoading = false; render(); }
}
function renderGlobalSearch() {
  const meta = state.chatSearchMeta;
  const results = state.chatSearchResults;
  const rows = (results || []).map((item, index) => inboxItemRow(item, index, 'search')).join('');
  const metaLine = meta ? `<p class="field-help">Sessões buscadas: ${esc(meta.searched.join(', ') || 'nenhuma aberta')}.${meta.skipped.length ? ` Não buscadas (não abertas/suspensas): ${esc(meta.skipped.join(', '))}. Abra a sessão para ela entrar na busca.` : ''} A lista do WhatsApp Web é virtualizada: conversa fora da tela pode não estar carregada.</p>` : '';
  return `${heading('TODAS AS SESSÕES', 'Busca global de conversas', 'Procure por nome, telefone, cidade, campanha, status, etiqueta ou trecho da última mensagem em todos os WhatsApps abertos. Atalho: Ctrl+Shift+F.', '<button class="btn btn-small" data-action="quick-replies">Respostas rápidas</button>')}
    <div class="quick-links-toolbar"><label class="quick-link-search"><span>Buscar conversa</span><input id="chat-search-input" type="search" maxlength="120" value="${esc(state.chatSearchQuery)}" placeholder="Ex.: Marilene, 94675, Campinas, SM1, negociação"></label><button class="btn btn-primary" data-action="run-chat-search" ${state.chatSearchLoading ? 'disabled' : ''}>${state.chatSearchLoading ? 'Buscando…' : 'Buscar em todas'}</button></div>
    ${inboxFiltersHtml('search', state.chatSearchFilters)}
    ${metaLine}
    ${results === null ? '<div class="card empty-state"><strong>Digite e busque, ou busque vazio para listar os chats carregados.</strong></div>' : (rows ? `<div class="chat-search-list">${rows}</div>` : '<div class="card empty-state"><strong>Nenhuma conversa encontrada nos chats carregados.</strong><p>Confira se a sessão está aberta e se a conversa aparece na lista dela.</p></div>')}`;
}
// Aba CRM (0.22.34): busca nome/telefone, ficha resumida editável (status,
// nota/histórico, próxima ação/tarefa), cadastro rápido de lead e casamento
// da conversa/mensagem nova com a ficha quando o telefone é legível.
// O segredo nunca passa por aqui: window.panelApi.crm chama o main, que
// valida (crm-panel.js), busca com x-painel-secret e devolve só o sanitizado.
function crmPanelReady() {
  return Boolean(state.crmStatus?.hasSecret && state.crmStatus?.enabled);
}
function captureCrmDrafts() {
  const panel = state.crmPanel;
  const fields = {
    '#crm-search-input': 'query', '#crm-ficha-status': 'status', '#crm-ficha-motivo': 'motivo',
    '#crm-ficha-nota': 'nota', '#crm-tarefa-titulo': 'tarefaTitulo', '#crm-tarefa-data': 'tarefaData',
    '#crm-cad-nome': 'cadNome', '#crm-cad-telefone': 'cadTelefone',
    '#crm-cad-cidade': 'cadCidade', '#crm-cad-campanha': 'cadCampanha',
    '#crm-audio-transcript': 'transcript'
  };
  for (const [selector, key] of Object.entries(fields)) {
    const element = $(selector);
    if (!element) continue;
    if (key === 'query') panel.query = element.value;
    else panel.drafts[key] = element.value;
  }
}
function setSelectedCrmFicha(ficha) {
  const panel = state.crmPanel;
  const same = ficha && panel.ficha && panel.ficha.id === ficha.id && panel.ficha.tipo === ficha.tipo;
  panel.ficha = ficha || null;
  if (ficha && !same) {
    panel.drafts.status = ficha.status || '';
    panel.drafts.motivo = ''; panel.drafts.nota = '';
    panel.drafts.tarefaTitulo = ''; panel.drafts.tarefaData = '';
  } else if (ficha) panel.drafts.status = ficha.status || panel.drafts.status;
  if (ficha && panel.context?.ficha && panel.context.ficha.id === ficha.id) panel.context.ficha = ficha;
}
async function refreshCrmStatus() {
  try { state.crmStatus = await window.panelApi.crm.status(); } catch {}
}
async function loadBatchGuard() {
  try {
    const result = await window.panelApi.batch.guard();
    if (result?.ok) {
      state.batch.spacingSeconds = result.spacingSeconds || 90;
      state.batch.doNotContactText = (result.doNotContact || []).join('\n');
    }
  } catch {}
}
function crmFailToast(result) {
  showToast(window.crmPanel.errorMessage(result?.reason), 'error');
  if (['secret_missing', 'integration_disabled', 'unauthorized'].includes(result?.reason)) {
    void refreshCrmStatus().then(() => { if (state.page === 'crm') render(); });
  }
}
async function runCrmSearch(queryOverride) {
  captureCrmDrafts();
  if (typeof queryOverride === 'string') state.crmPanel.query = queryOverride;
  const built = window.crmPanel.buildBuscarPayload({ q: state.crmPanel.query });
  if (!built.ok) { showToast(window.crmPanel.errorMessage(built.reason), 'warn'); return; }
  state.crmPanel.searching = true; render();
  const result = await window.panelApi.crm.buscar(built.payload.q).catch(() => null);
  state.crmPanel.searching = false;
  if (result?.ok) state.crmPanel.results = result.resultados || [];
  else { state.crmPanel.results = []; crmFailToast(result); }
  render();
  const input = $('#crm-search-input');
  if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
}
async function loadCrmFicha(input, options = {}) {
  captureCrmDrafts();
  state.crmPanel.fichaLoading = true;
  if (state.page === 'crm') render();
  const result = await window.panelApi.crm.ficha(input).catch(() => null);
  state.crmPanel.fichaLoading = false;
  if (result?.ok) {
    setSelectedCrmFicha(result.ficha);
    if (result.ficha) void refreshFichaDocuments(result.ficha).then(() => { if (state.page === 'crm') render(); });
    if (!result.ficha && options.announceMissing) showToast('Ficha não encontrada no CRM.', 'warn');
  } else crmFailToast(result);
  if (state.page === 'crm') { captureCrmDrafts(); render(); }
  return result;
}
// Casamento conversa/mensagem nova <-> CRM. Telefone legível busca a ficha;
// contato salvo (só nome) vira estado explícito de busca manual — o painel
// nunca inventa número. Mensagem nova não troca a ficha em edição; abrir a
// conversa mostra a ficha casada na aba CRM e avisa em toast.
async function matchCrmContext(payload = {}, options = {}) {
  if (appLocked || !window.crmPanel) return;
  const match = window.crmPanel.matchPhoneContext(payload);
  const panel = state.crmPanel;
  const previous = panel.context;
  if (!match.legivel) {
    const link = payload.link || null;
    panel.context = { ...match, source: payload.source || '', accountId: payload.accountId || '', ficha: null, link, loading: false, at: Date.now() };
    if (link && crmPanelReady()) {
      panel.context.loading = true;
      if (state.page === 'crm') { captureCrmDrafts(); render(); }
      const linked = await window.panelApi.crm.ficha({ id: link.fichaId, tipo: link.tipo }).catch(() => null);
      panel.context.loading = false;
      if (linked?.ok && linked.ficha) {
        panel.context.ficha = linked.ficha;
        if (payload.source !== 'message_new') setSelectedCrmFicha(linked.ficha);
        showToast(`CRM: conversa vinculada a ${linked.ficha.nome || 'ficha'} · ${linked.ficha.status || 'sem status'}.`);
      }
    }
    if (state.page === 'crm') { captureCrmDrafts(); render(); }
    return;
  }
  if (payload.source === 'message_new' && previous?.legivel && previous.phone === match.phone
    && previous.ficha && Date.now() - previous.at < 60000) return;
  const context = { ...match, source: payload.source || '', accountId: payload.accountId || '', ficha: null, loading: false, at: Date.now() };
  panel.context = context;
  if (!crmPanelReady()) {
    context.unavailable = true;
    if (state.page === 'crm') { captureCrmDrafts(); render(); }
    return;
  }
  context.loading = true;
  if (state.page === 'crm') { captureCrmDrafts(); render(); }
  const result = await window.panelApi.crm.ficha({ phone: match.phone }).catch(() => null);
  context.loading = false;
  if (result?.ok) {
    context.ficha = result.ficha;
    if (result.ficha) {
      if (payload.source !== 'message_new') setSelectedCrmFicha(result.ficha);
      showToast(`CRM: ${result.ficha.nome || formatPhoneBR(match.phone)} · ${result.ficha.status || 'sem status'} — ficha na aba CRM.`);
    } else if (options.announceMissing) {
      showToast(`CRM: ${formatPhoneBR(match.phone)} não encontrado. Se for lead novo, cadastre na aba CRM.`, 'warn');
    }
  }
  if (state.page === 'crm') { captureCrmDrafts(); render(); }
}
function renderCrmContextCard() {
  const context = state.crmPanel.context;
  if (!context) {
    return `<section class="card setting-card"><h2>Conversa atual</h2><p>Ao abrir uma conversa ou chegar mensagem nova com telefone legível (contato não salvo), a ficha do CRM aparece aqui automaticamente.</p></section>`;
  }
  const origem = context.source === 'message_new' ? 'Mensagem nova' : 'Conversa aberta';
  if (!context.legivel) {
    if (context.loading) return `<section class="card setting-card"><h2>${origem}: ${esc(context.nome || '')}</h2><p>Buscando a ficha vinculada no CRM…</p></section>`;
    if (context.link && context.ficha) {
      const ficha = context.ficha;
      return `<section class="card setting-card"><h2>${origem}: ${esc(context.nome || '')}</h2>
        <p>Conversa vinculada manualmente à ficha de <strong>${esc(ficha.nome || 'lead')}</strong> · ${esc(ficha.status || 'sem status')}${ficha.codigo ? ` · ${esc(ficha.codigo)}` : ''}${window.crmPanel.cidadeUf(ficha) ? ` · ${esc(window.crmPanel.cidadeUf(ficha))}` : ''}</p>
        <div class="toolbar setting-toolbar"><button class="btn btn-primary btn-small" data-action="crm-context-ficha">Ver ficha</button>
        <button class="btn btn-danger btn-small" data-action="crm-context-unlink">Desfazer vínculo</button></div></section>`;
    }
    if (context.link) {
      return `<section class="card setting-card"><h2>${origem}: ${esc(context.nome || '')}</h2>
        <p>Conversa vinculada a ${esc(context.link.nome || 'uma ficha do CRM')}, mas a ficha não carregou agora (integração desligada/sem segredo ou ficha removida).</p>
        <div class="toolbar setting-toolbar"><button class="btn btn-danger btn-small" data-action="crm-context-unlink">Desfazer vínculo</button></div></section>`;
    }
    return `<section class="card setting-card"><h2>${origem}${context.nome ? `: ${esc(context.nome)}` : ''}</h2>
      <div class="notice warn"><span class="notice-icon">!</span><div><strong>Sem telefone legível</strong>Contato salvo mostra só o nome no WhatsApp Web, então não dá para casar com o CRM automaticamente. Busque a ficha manualmente e vincule esta conversa a ela: da próxima vez o painel lembra, sem inventar número.</div></div>
      <div class="toolbar setting-toolbar">${context.nome ? '<button class="btn btn-small" data-action="crm-context-buscar-nome">Buscar esse nome no CRM</button>' : ''}
      ${state.crmPanel.ficha ? `<button class="btn btn-primary btn-small" data-action="crm-context-link">Vincular à ficha aberta (${esc(state.crmPanel.ficha.nome || 'ficha')})</button>` : ''}</div></section>`;
  }
  if (context.loading) return `<section class="card setting-card"><h2>${origem}: ${esc(formatPhoneBR(context.phone))}</h2><p>Buscando a ficha no CRM…</p></section>`;
  if (context.unavailable) return `<section class="card setting-card"><h2>${origem}: ${esc(formatPhoneBR(context.phone))}</h2><p>Telefone legível, mas a integração CRM está sem segredo ou desligada — configure em Configurações → Integração CRM para casar com a ficha.</p></section>`;
  if (context.ficha) {
    const ficha = context.ficha;
    return `<section class="card setting-card"><h2>${origem}: ${esc(ficha.nome || formatPhoneBR(context.phone))}</h2>
      <p>${esc(formatPhoneBR(context.phone))} · ${esc(ficha.status || 'sem status')}${ficha.codigo ? ` · ${esc(ficha.codigo)}` : ''}${window.crmPanel.cidadeUf(ficha) ? ` · ${esc(window.crmPanel.cidadeUf(ficha))}` : ''}</p>
      <div class="toolbar setting-toolbar"><button class="btn btn-primary btn-small" data-action="crm-context-ficha">Ver ficha</button></div></section>`;
  }
  return `<section class="card setting-card"><h2>${origem}: ${esc(formatPhoneBR(context.phone))}</h2>
    <p>Telefone legível, mas não encontrado no CRM.</p>
    <div class="toolbar setting-toolbar"><button class="btn btn-small" data-action="crm-context-cadastrar">Cadastrar como lead</button></div></section>`;
}
function renderCrmFichaCard() {
  const panel = state.crmPanel;
  const ficha = panel.ficha;
  if (panel.fichaLoading) return '<section class="card setting-card"><h2>Ficha do CRM</h2><p>Carregando ficha…</p></section>';
  if (!ficha) return '<section class="card setting-card"><h2>Ficha do CRM</h2><p>Busque por nome/telefone e clique num resultado, ou abra uma conversa com telefone legível.</p></section>';
  const drafts = panel.drafts;
  const resumo = window.crmPanel.fichaResumo(ficha)
    .map((row) => `<div class="crm-ficha-row"><span>${esc(row.label)}</span><strong>${esc(row.value)}</strong></div>`).join('');
  const statusAtual = drafts.status || ficha.status || '';
  const statusOptions = [...window.crmPanel.STATUSES];
  if (statusAtual && !statusOptions.includes(statusAtual)) statusOptions.unshift(statusAtual);
  const historico = (ficha.historico || []).length
    ? `<div class="crm-history">${ficha.historico.map((item) => `<div class="crm-history-item"><small>${esc(window.crmPanel.formatData(item.em))}${item.tipo ? ` · ${esc(item.tipo)}` : ''}</small><p>${esc(item.texto)}</p></div>`).join('')}</div>`
    : '<p class="field-help">Sem histórico registrado nesta ficha.</p>';
  const phone = window.crmSync?.normalizeBrazilPhone(ficha.telefone || '');
  return `<section class="card setting-card"><h2>${esc(ficha.nome || 'Ficha do CRM')} <span class="tag">${ficha.tipo === 'cliente' ? 'Cliente' : 'Lead'}</span>${ficha.status ? ` <span class="tag good">${esc(ficha.status)}</span>` : ''}</h2>
    <div class="crm-ficha-resumo">${resumo || '<p class="field-help">Ficha sem detalhes além do cadastro.</p>'}</div>
    <div class="toolbar setting-toolbar"><button class="btn btn-primary btn-small" data-action="crm-open-conversation" ${phone ? '' : 'disabled'}>Abrir conversa (escolher WhatsApp)</button></div>
    <h3 class="crm-subtitle">Status</h3>
    <div class="field-row"><div class="field"><label for="crm-ficha-status">Novo status</label><select id="crm-ficha-status">${statusOptions.map((status) => `<option value="${esc(status)}" ${status === statusAtual ? 'selected' : ''}>${esc(status)}</option>`).join('')}</select></div>
    <div class="field"><label for="crm-ficha-motivo">Motivo</label><input id="crm-ficha-motivo" maxlength="300" value="${esc(drafts.motivo)}" placeholder="Obrigatório p/ Perfil Inválido (ex.: Sem interesse)"></div></div>
    <div class="toolbar setting-toolbar"><button class="btn btn-small" data-action="crm-save-status" ${panel.busy ? 'disabled' : ''}>Salvar status</button></div>
    <h3 class="crm-subtitle">Nota / histórico</h3>
    ${historico}
    <div class="field"><label for="crm-ficha-nota">Nova nota</label><textarea id="crm-ficha-nota" maxlength="2000" placeholder="Ex.: pediu retorno amanhã, aguardando cidade e idades">${esc(drafts.nota)}</textarea></div>
    <div class="toolbar setting-toolbar"><button class="btn btn-small" data-action="crm-add-nota" ${panel.busy ? 'disabled' : ''}>Adicionar nota</button></div>
    <h3 class="crm-subtitle">Próxima ação / tarefa</h3>
    <div class="field-row"><div class="field"><label for="crm-tarefa-titulo">Título</label><input id="crm-tarefa-titulo" maxlength="160" value="${esc(drafts.tarefaTitulo)}" placeholder="Ex.: Retornar com proposta Smart Up"></div>
    <div class="field"><label for="crm-tarefa-data">Data e horário</label><input id="crm-tarefa-data" type="datetime-local" value="${esc(drafts.tarefaData)}"></div></div>
    <div class="toolbar setting-toolbar"><button class="btn btn-small" data-action="crm-add-tarefa" ${panel.busy ? 'disabled' : ''}>Criar tarefa</button></div>
    ${renderCrmAudioDocs(ficha)}
  </section>`;
}
function renderCrmPanel() {
  const panel = state.crmPanel;
  const status = state.crmStatus || {};
  const head = heading('CRM CENTRAL', 'CRM', 'Busque o lead/cliente, veja e atualize a ficha sem sair do painel. Nada aqui envia mensagem ao cliente; abrir conversa só prepara a tela na sessão escolhida.');
  if (!status.hasSecret || !status.enabled) {
    const titulo = !status.hasSecret ? 'Segredo do CRM não configurado' : 'Integração CRM desligada';
    const texto = !status.hasSecret
      ? 'Para usar a aba CRM, configure o segredo em Configurações → Integração CRM: cole o segredo do CRM, marque “Ativar sincronização com o CRM”, salve e teste a conexão. O segredo fica cifrado pelo cofre do sistema e nunca aparece nesta tela.'
      : 'O segredo já está salvo, mas a integração está desligada. Ative em Configurações → Integração CRM e salve para usar a aba CRM.';
    return `${head}<div class="notice warn"><span class="notice-icon">!</span><div><strong>${titulo}</strong>${texto}</div></div>
      <div class="toolbar"><button class="btn btn-primary" data-page="settings">Abrir Configurações → Integração CRM</button></div>
      ${panel.context ? `<div class="crm-panel-single">${renderCrmContextCard()}</div>` : ''}`;
  }
  const results = panel.results;
  const rows = (results || []).map((item) => `<button type="button" class="chat-search-row card" data-action="crm-open-ficha" data-id="${esc(item.id)}" data-tipo="${esc(item.tipo)}"><span class="chat-search-copy"><strong>${esc(item.nome || formatPhoneBR(item.telefone) || 'Sem nome')}</strong><small>${esc(window.crmPanel.resultadoLinha(item))}</small></span><span class="tag ${item.status === 'Convertido' ? 'good' : ''}">${esc(item.status || (item.tipo === 'cliente' ? 'Cliente' : 'Lead'))}</span></button>`).join('');
  const drafts = panel.drafts;
  return `${head}
  <div class="crm-panel-grid">
    <div class="crm-panel-col">
      ${renderCrmContextCard()}
      <section class="card setting-card"><h2>Buscar no CRM</h2>
        <div class="quick-links-toolbar"><label class="quick-link-search"><span>Nome ou telefone</span><input id="crm-search-input" type="search" maxlength="120" value="${esc(panel.query)}" placeholder="Ex.: Marilene ou 96477-8885"></label><button class="btn btn-primary" data-action="crm-search" ${panel.searching ? 'disabled' : ''}>${panel.searching ? 'Buscando…' : 'Buscar'}</button></div>
        ${results === null ? '<p class="field-help">Digite nome ou telefone e busque. Enter também busca.</p>'
          : (rows ? `<div class="chat-search-list crm-results">${rows}</div>` : '<div class="empty-inline">Nenhum lead/cliente encontrado para essa busca.</div>')}
      </section>
      <section class="card setting-card"><h2>Cadastro rápido de lead</h2>
        <div class="field"><label for="crm-cad-nome">Nome</label><input id="crm-cad-nome" maxlength="120" value="${esc(drafts.cadNome)}" placeholder="Nome do lead"></div>
        <div class="field-row"><div class="field"><label for="crm-cad-telefone">Telefone (DDD + número)</label><input id="crm-cad-telefone" inputmode="tel" maxlength="20" value="${esc(drafts.cadTelefone)}" placeholder="(11) 91234-5678"></div>
        <div class="field"><label for="crm-cad-cidade">Cidade</label><input id="crm-cad-cidade" maxlength="80" value="${esc(drafts.cadCidade)}" placeholder="Ex.: São Paulo"></div></div>
        <div class="field"><label for="crm-cad-campanha">Campanha (opcional)</label><select id="crm-cad-campanha"><option value="" ${!drafts.cadCampanha ? 'selected' : ''}>Sem campanha</option>${window.crmPanel.CAMPAIGNS.map((campaign) => `<option value="${campaign}" ${drafts.cadCampanha === campaign ? 'selected' : ''}>${campaign}</option>`).join('')}</select></div>
        <div class="toolbar setting-toolbar"><button class="btn btn-primary btn-small" data-action="crm-create-lead" ${panel.busy ? 'disabled' : ''}>Cadastrar lead</button></div>
        <p class="field-help">Se o telefone já existir no CRM, nada é duplicado: a ficha existente abre com aviso.</p>
      </section>
    </div>
    <div class="crm-panel-col">${renderCrmFichaCard()}</div>
  </div>`;
}
// Respostas rápidas (0.22.33): templates do CRM com atalho 1-4; inserir
// preenche o campo da conversa aberta da sessão escolhida, sem enviar.
function quickRepliesDialog(accountId = '') {
  const connected = window.crmSync ? window.crmSync.connectedAccounts(state.accounts, state.sessionStatuses) : state.accounts;
  const options = (connected.length ? connected : state.accounts);
  const selected = options.find((account) => account.id === (accountId || state.selectedAccountId)) || options[0];
  const templates = window.chatTools ? window.chatTools.listTemplates() : [];
  openDialog(`<h2>Respostas rápidas</h2><p>Templates do CRM por etapa. Inserir preenche o campo da conversa aberta, <strong>sem enviar</strong> — revise os [preencher …] antes de mandar. Atalho: Ctrl+Shift+R, depois 1–4.</p>
    <div class="field"><label for="quick-reply-account">WhatsApp (sessão com a conversa aberta)</label><select id="quick-reply-account">${options.map((account) => `<option value="${esc(account.id)}" ${selected?.id === account.id ? 'selected' : ''}>${esc(account.label)}</option>`).join('')}</select></div>
    <div class="field"><label for="quick-reply-name">Nome do cliente (opcional, para a saudação)</label><input id="quick-reply-name" maxlength="60" placeholder="Ex.: Marilene"></div>
    <div class="quick-reply-list">${templates.map((item) => `<button type="button" class="btn quick-reply-item" data-action="insert-quick-reply" data-template="${esc(item.id)}"><strong>${esc(item.atalho)} · ${esc(item.titulo)}</strong><span>${esc(item.texto.split('\n')[0])}</span></button>`).join('')}</div>
    <div class="dialog-actions"><button class="btn" data-action="close-dialog">Fechar</button></div>`);
}
async function insertQuickReply(templateId) {
  const accountId = $('#quick-reply-account')?.value || state.selectedAccountId;
  const name = $('#quick-reply-name')?.value || '';
  const text = window.chatTools ? window.chatTools.templateText(templateId, { name }) : '';
  if (!accountId || !text) { showToast('Escolha a sessão e o template.', 'warn'); return; }
  const result = await window.panelApi.chats.insertReply(accountId, text);
  if (!result?.ok) {
    showToast(result?.reason === 'composer_not_found' ? 'Abra a conversa nessa sessão primeiro; nada foi digitado.' : 'Não foi possível inserir o texto nessa sessão.', 'error');
    return;
  }
  closeDialog();
  state.selectedAccountId = accountId; state.workspaceCollapsed = false;
  go('workspace');
  showToast('Texto inserido na conversa, sem enviar. Revise e mande quando estiver pronto.');
}
// ===== Pacote 0.22.35: caixa única, disparo protegido, vínculo,
// áudio transcrito e documentos da ficha. Nada envia mensagem ao
// cliente: abrir conversa só prepara a tela; disparo abre uma conversa
// por vez com espaçamento e o envio continua manual.
function inboxItemRow(item, index, source) {
  const tags = [
    item.priorityLabel ? `<span class="tag good">${esc(item.priorityLabel)}</span>` : '',
    item.status ? `<span class="tag">${esc(item.status)}</span>` : '',
    item.codigo ? `<span class="tag">${esc(item.codigo)}</span>` : '',
    item.cidade ? `<span class="tag">${esc(item.cidade)}</span>` : '',
    item.linked ? '<span class="tag">vinculado ao CRM</span>' : '',
    ...(item.labels || []).filter((label) => label !== item.status && label !== item.codigo).slice(0, 4).map((label) => `<span class="tag">${esc(label)}</span>`)
  ].join('');
  return `<button type="button" class="chat-search-row card" data-action="open-inbox-item" data-source="${source}" data-index="${index}">
    <span class="chat-search-copy"><strong>${esc(item.crmNome || item.name)}${item.unread ? ' <span class="unread-badge">nova</span>' : ''}</strong>
    <small>${esc(item.preview || 'Sem prévia')}${item.matchedBy && item.matchedBy !== 'listagem' ? ` · achado por ${esc(item.matchedBy)}` : ''}</small>
    ${tags ? `<span class="account-tags">${tags}</span>` : ''}</span>
    <span class="tag">${esc(item.accountLabel)}</span></button>`;
}
function inboxFiltersHtml(prefix, filters) {
  const statuses = ['', 'Em Atendimento', 'Em Negociação', 'Perfil Inválido', 'Convertido'];
  return `<div class="quick-links-toolbar">
    <label class="quick-link-search"><span>Sessão</span><select id="${prefix}-account"><option value="">Todas as sessões</option>${state.accounts.map((a) => `<option value="${esc(a.id)}" ${filters.accountId === a.id ? 'selected' : ''}>${esc(a.label)}</option>`).join('')}</select></label>
    <label class="quick-link-search"><span>Status</span><select id="${prefix}-status">${statuses.map((s) => `<option value="${esc(s)}" ${filters.status === s ? 'selected' : ''}>${s || 'Todos os status'}</option>`).join('')}</select></label>
    <label class="checkbox-line"><input id="${prefix}-unread" type="checkbox" ${filters.onlyUnread ? 'checked' : ''}> Só não lidas</label>
  </div>`;
}
function readInboxFilters(prefix) {
  return {
    accountId: $(`#${prefix}-account`)?.value || '',
    status: $(`#${prefix}-status`)?.value || '',
    onlyUnread: Boolean($(`#${prefix}-unread`)?.checked)
  };
}
async function runUnifiedInbox() {
  state.inboxFilters = readInboxFilters('inbox');
  state.inboxLoading = true; render();
  try {
    const result = await window.panelApi.chats.inbox(state.inboxFilters);
    state.inboxItems = result?.items || [];
    state.inboxMeta = { searched: result?.searchedSessions || [], skipped: result?.skippedSessions || [] };
  } catch {
    state.inboxItems = []; state.inboxMeta = { searched: [], skipped: [] };
    showToast('Não foi possível montar a caixa única agora.', 'error');
  } finally { state.inboxLoading = false; render(); }
}
function renderUnifiedInbox() {
  const items = state.inboxItems;
  const meta = state.inboxMeta;
  const rows = (items || []).map((item, index) => inboxItemRow(item, index, 'inbox')).join('');
  const metaLine = meta ? `<p class="field-help">Sessões lidas: ${esc(meta.searched.join(', ') || 'nenhuma aberta')}.${meta.skipped.length ? ` Não lidas (não abertas/suspensas): ${esc(meta.skipped.join(', '))}.` : ''} A lista do WhatsApp Web é virtualizada: conversa fora da tela pode não estar carregada.</p>` : '';
  return `${heading('TODAS AS SESSÕES', 'Caixa única', 'Não lidas de todos os WhatsApps abertos, com negociação e lead novo primeiro. Clicar abre a conversa na sessão certa, sem enviar nada.')}
    ${inboxFiltersHtml('inbox', state.inboxFilters)}
    <div class="toolbar"><button class="btn btn-primary" data-action="run-inbox" ${state.inboxLoading ? 'disabled' : ''}>${state.inboxLoading ? 'Lendo sessões…' : 'Atualizar caixa única'}</button></div>
    ${metaLine}
    ${items === null ? '<div class="card empty-state"><strong>Clique em “Atualizar caixa única” para ler as sessões abertas.</strong></div>'
      : (rows ? `<div class="chat-search-list">${rows}</div>` : '<div class="card empty-state"><strong>Nenhuma conversa nesses filtros.</strong><p>Abra as sessões e atualize; confira sessão/status acima.</p></div>')}`;
}
async function openInboxItem(item) {
  if (!item) return;
  const result = await window.panelApi.chats.open(item.accountId, item.name, item.phone || item.name);
  if (!result?.ok) { showToast('Não consegui abrir essa conversa na sessão; confira se ela continua na lista carregada.', 'error'); return; }
  state.selectedAccountId = item.accountId; state.workspaceCollapsed = false; go('workspace');
  showToast(`Conversa aberta em “${item.accountLabel}”. Nenhuma mensagem foi enviada.`);
  void matchCrmContext({ source: 'open', accountId: item.accountId, name: item.name || '', link: item.linked ? { fichaId: item.fichaId, tipo: item.tipo, nome: item.crmNome, status: item.status, codigo: item.codigo, cidade: item.cidade } : null }, { announceMissing: true });
}

// ----- Disparo protegido (item 10) -----
function batchAccountOptions() {
  return state.accounts.map((account) => {
    const phone = window.crmSync?.accountPhone(account) || '';
    const role = window.panelPlus ? window.panelPlus.classifyNumberRole(phone) : { label: '', bulkAllowed: false };
    const kind = window.crmSync ? window.crmSync.classifySessionStatus(state.sessionStatuses[account.id], account) : { label: '' };
    return { account, phone, role, kind };
  });
}
function renderBatch() {
  const batch = state.batch;
  const options = batchAccountOptions();
  const selected = options.find((item) => item.account.id === batch.accountId) || options[0];
  if (selected) batch.accountId = selected.account.id;
  const evaluation = batch.evaluation;
  const blocks = evaluation?.blocks?.length
    ? `<div class="notice warn"><span class="notice-icon">!</span><div><strong>Lote bloqueado</strong>${evaluation.blocks.map((b) => esc(b.message)).join('<br>')}</div></div>` : '';
  const summary = evaluation ? `<section class="card setting-card"><h2>Conferência do lote</h2>
    <p>${evaluation.allowed.length} destinatário(s) liberado(s) · ${evaluation.excluded.length} excluído(s) · espaçamento de ${evaluation.spacingSeconds}s entre aberturas · tempo estimado ${evaluation.estimatedMinutes} min.</p>
    ${evaluation.excluded.length ? `<p class="field-help">Excluídos: ${evaluation.excluded.map((e) => `${esc(e.name || e.phone)} (${esc(window.panelPlus.BATCH_EXCLUSION_LABELS[e.reason] || e.reason)})`).join('; ')}</p>` : ''}
    ${evaluation.invalid?.length ? `<p class="field-help">Linhas inválidas ignoradas: ${evaluation.invalid.map(esc).join('; ')}</p>` : ''}
    ${blocks}
    <div class="toolbar setting-toolbar"><button class="btn btn-primary btn-small" data-action="batch-start" ${evaluation.ok && !batch.running ? '' : 'disabled'}>Começar fila (abre 1 por vez, sem enviar)</button>
    ${batch.running ? '<button class="btn btn-danger btn-small" data-action="batch-stop">Parar fila</button>' : ''}</div>
    ${batch.running ? `<p class="field-help">Fila rodando: ${batch.position}/${batch.queue.length} — abrindo conversa e preparando o texto. O envio é manual, no WhatsApp.</p>` : ''}
  </section>` : '';
  return `${heading('OPERAÇÃO PROTEGIDA', 'Disparo protegido', 'Lote com travas: 2666 principal, banido, restringido e pessoal bloqueados; espaçamento mínimo de 60s; lista de não contatar; confirmação antes de começar. O painel abre uma conversa por vez e prepara o texto — quem envia é você.')}
  <section class="card setting-card"><h2>1. Número de envio</h2>
    <div class="field"><label for="batch-account">Sessão</label><select id="batch-account">${options.map((item) => `<option value="${esc(item.account.id)}" ${selected?.account.id === item.account.id ? 'selected' : ''}>${esc(item.account.label)} — ${esc(item.role.label)} · ${esc(item.kind.label)}</option>`).join('')}</select></div>
    ${selected && !selected.role.bulkAllowed ? `<div class="notice warn"><span class="notice-icon">!</span><div><strong>Disparo bloqueado neste número</strong>${esc(selected.role.reason)}</div></div>` : ''}
    <div class="field-row"><div class="field"><label for="batch-spacing">Espaçamento entre aberturas (segundos, mínimo 60)</label><input id="batch-spacing" type="number" min="60" max="3600" step="10" value="${esc(batch.spacingSeconds)}"></div></div>
  </section>
  <section class="card setting-card"><h2>2. Destinatários e mensagem</h2>
    <div class="field"><label for="batch-recipients">Um por linha: nome e telefone</label><textarea id="batch-recipients" rows="6" placeholder="Ana (11) 91234-5678&#10;Beto (11) 99876-5432">${esc(batch.recipientsText)}</textarea></div>
    <div class="field"><label for="batch-message">Mensagem preparada (não é enviada automaticamente)</label><textarea id="batch-message" rows="4" maxlength="2000" placeholder="Texto que será inserido na conversa para você revisar e enviar">${esc(batch.message)}</textarea></div>
    <div class="field"><label for="batch-do-not-contact">Não contatar (um telefone por linha, fica salvo)</label><textarea id="batch-do-not-contact" rows="3" placeholder="(11) 90000-0000">${esc(batch.doNotContactText)}</textarea></div>
    <label class="checkbox-line"><input id="batch-confirmed" type="checkbox" ${batch.confirmed ? 'checked' : ''}> Conferi a lista, o número de envio e o espaçamento</label>
    <div class="toolbar setting-toolbar"><button class="btn btn-primary btn-small" data-action="batch-evaluate">Conferir lote</button>
    <button class="btn btn-small" data-action="batch-save-guard">Salvar não-contatar e espaçamento</button></div>
  </section>
  ${summary}`;
}
function captureBatchDrafts() {
  const batch = state.batch;
  batch.accountId = $('#batch-account')?.value || batch.accountId;
  batch.spacingSeconds = Number($('#batch-spacing')?.value || batch.spacingSeconds) || 90;
  batch.recipientsText = $('#batch-recipients')?.value ?? batch.recipientsText;
  batch.message = $('#batch-message')?.value ?? batch.message;
  batch.doNotContactText = $('#batch-do-not-contact')?.value ?? batch.doNotContactText;
  batch.confirmed = Boolean($('#batch-confirmed')?.checked);
}
async function evaluateBatch() {
  captureBatchDrafts();
  const batch = state.batch;
  await window.panelApi.batch.updateGuard({
    doNotContact: batch.doNotContactText.split(/[\n;,]+/).map((line) => line.trim()).filter(Boolean),
    spacingSeconds: batch.spacingSeconds
  }).catch(() => null);
  const result = await window.panelApi.batch.plan({
    accountId: batch.accountId, recipientsText: batch.recipientsText,
    spacingSeconds: batch.spacingSeconds, confirmed: batch.confirmed
  }).catch(() => null);
  if (!result) { showToast('Não foi possível conferir o lote agora.', 'error'); return; }
  if (result.ok === false && result.reason === 'account_not_found') { showToast('Sessão não encontrada.', 'error'); return; }
  batch.evaluation = result;
  render();
  showToast(result.ok ? 'Lote liberado para a fila protegida.' : 'Lote bloqueado: veja os motivos na tela.', result.ok ? '' : 'warn');
}
async function runBatchQueue() {
  const batch = state.batch;
  const evaluation = batch.evaluation;
  if (!evaluation?.ok || batch.running) return;
  batch.queue = window.panelPlus.planBatchSchedule(evaluation.allowed, evaluation.spacingSeconds, Date.now());
  batch.position = 0;
  batch.running = true;
  render();
  for (const item of batch.queue) {
    if (!batch.running) break;
    const waitMs = item.openAt - Date.now();
    if (waitMs > 0) await new Promise((resolve) => { batch.timer = setTimeout(resolve, waitMs); });
    if (!batch.running) break;
    batch.position = item.position;
    const opened = await window.panelApi.accounts.openPhone(batch.accountId, item.phone, batch.message.trim() || undefined).catch(() => null);
    if (!opened?.ok) { showToast(`Não abri a conversa de ${item.name || item.phone}; fila pausada.`, 'error'); break; }
    state.selectedAccountId = batch.accountId; state.workspaceCollapsed = false;
    go('workspace');
    showToast(`Fila ${item.position}/${batch.queue.length}: conversa de ${item.name || item.phone} preparada. Revise e envie manualmente.`);
    if (state.page === 'batch') render();
  }
  batch.running = false;
  if (state.page === 'batch') render();
}
function stopBatchQueue() {
  state.batch.running = false;
  if (state.batch.timer) clearTimeout(state.batch.timer);
  showToast('Fila de disparo parada. Nenhuma mensagem foi enviada pelo painel.', 'warn');
  render();
}

// ----- Vínculo, áudio e documentos na ficha (itens 8, 2 e 3) -----
async function linkContextToFicha() {
  const panel = state.crmPanel;
  const context = panel.context;
  const ficha = panel.ficha;
  if (!context?.nome || !context.accountId || !ficha) { showToast('Abra a conversa salva e a ficha do CRM antes de vincular.', 'warn'); return; }
  const result = await window.panelApi.crm.links.upsert({
    accountId: context.accountId, chatName: context.nome,
    fichaId: ficha.id, tipo: ficha.tipo, nome: ficha.nome || '',
    status: ficha.status || '', codigo: ficha.codigo || '',
    cidade: window.crmPanel.cidadeUf(ficha)
  }).catch(() => null);
  if (!result?.ok) { showToast('Não foi possível salvar o vínculo.', 'error'); return; }
  context.link = result.link;
  context.ficha = ficha;
  showToast(`Conversa “${context.nome}” vinculada à ficha de ${ficha.nome || 'lead'}. Da próxima vez o painel lembra.`);
  render();
}
async function unlinkContext() {
  const context = state.crmPanel.context;
  if (!context?.nome || !context.accountId) return;
  const result = await window.panelApi.crm.links.remove({ accountId: context.accountId, chatName: context.nome }).catch(() => null);
  if (!result?.ok) { showToast('Não foi possível desfazer o vínculo.', 'error'); return; }
  context.link = null;
  context.ficha = null;
  showToast('Vínculo desfeito.');
  render();
}
function renderCrmAudioDocs(ficha) {
  const panel = state.crmPanel;
  const provider = window.panelPlus.transcriptionProviderState({});
  const kind = panel.docKind || 'pf';
  const checklist = window.panelPlus.documentChecklist(kind, panel.docReceived || []);
  const docs = (panel.documents || []).filter((doc) => doc.fichaId === ficha.id);
  return `<h3 class="crm-subtitle">Áudio do cliente</h3>
    <p class="field-help"><strong>${esc(provider.title)}.</strong> ${esc(provider.guidance[1] || '')}</p>
    <div class="field"><label for="crm-audio-transcript">Transcrição do áudio (colar/importar)</label>
    <textarea id="crm-audio-transcript" maxlength="8000" rows="4" placeholder="Cole aqui a transcrição do áudio do cliente">${esc(panel.drafts.transcript || '')}</textarea></div>
    <label class="checkbox-line"><input id="crm-audio-confirmed" type="checkbox" ${panel.drafts.transcriptConfirmed ? 'checked' : ''}> Conferi a transcrição ouvindo o áudio</label>
    <div class="toolbar setting-toolbar"><button class="btn btn-small" data-action="crm-audio-save" ${panel.busy ? 'disabled' : ''}>Resumir e salvar no histórico</button></div>
    ${panel.audioSummary ? `<p class="field-help"><strong>Ponto principal:</strong> ${esc(panel.audioSummary)}</p>` : ''}
    <h3 class="crm-subtitle">Documentos</h3>
    <div class="field"><label for="crm-doc-kind">Tipo de contratação</label>
    <select id="crm-doc-kind"><option value="pf" ${kind === 'pf' ? 'selected' : ''}>Pessoa física</option><option value="pj" ${kind === 'pj' ? 'selected' : ''}>Empresarial / MEI / CAEPF</option></select></div>
    <div class="crm-doc-checklist">${checklist.items.map((item) => `<label class="checkbox-line"><input type="checkbox" data-crm-doc-check="${esc(item.id)}" ${item.received ? 'checked' : ''}> ${esc(item.label)}${item.required ? ' *' : ''}</label>`).join('')}</div>
    <p class="field-help">${checklist.receivedCount}/${checklist.total} recebidos.${checklist.missingRequired.length ? ` Falta obrigatório: ${esc(checklist.missingRequired.join('; '))}.` : ' Checklist obrigatório completo.'}</p>
    <div class="field"><label for="crm-doc-file">Arquivo do documento (JPG, PNG, WebP ou PDF, até 10 MB)</label>
    <input id="crm-doc-file" type="file" accept=".jpg,.jpeg,.png,.webp,.pdf"></div>
    <div class="toolbar setting-toolbar"><button class="btn btn-small" data-action="crm-doc-save" ${panel.busy ? 'disabled' : ''}>Guardar arquivo na ficha e registrar</button></div>
    ${docs.length ? `<div class="crm-history">${docs.map((doc) => `<div class="crm-history-item"><small>${esc(window.crmPanel.formatData(doc.savedAt))}</small><p>${esc(doc.fileName)}${doc.legibility ? ` · ${esc(doc.legibility.label)} (${doc.legibility.score}/100)` : ''}</p></div>`).join('')}</div>` : '<p class="field-help">Nenhum documento guardado nesta ficha ainda. O arquivo fica neste computador; a nota no CRM registra checklist e legibilidade estimada.</p>'}`;
}
async function saveAudioNote() {
  const panel = state.crmPanel;
  const ficha = panel.ficha;
  if (!ficha) { showToast('Abra uma ficha antes de salvar o áudio.', 'warn'); return; }
  panel.drafts.transcript = $('#crm-audio-transcript')?.value || '';
  panel.drafts.transcriptConfirmed = Boolean($('#crm-audio-confirmed')?.checked);
  const built = window.panelPlus.buildTranscriptionNote({
    transcript: panel.drafts.transcript, confirmed: panel.drafts.transcriptConfirmed
  });
  if (!built.ok) { showToast('Cole a transcrição do áudio antes de salvar.', 'warn'); return; }
  panel.audioSummary = built.summary;
  panel.busy = true; render();
  const result = await window.panelApi.crm.adicionarNota({ id: ficha.id, tipo: ficha.tipo, texto: built.texto }).catch(() => null);
  panel.busy = false;
  if (!result?.ok) { crmFailToast(result); render(); return; }
  panel.drafts.transcript = '';
  panel.drafts.transcriptConfirmed = false;
  showToast(built.confirmed ? 'Áudio resumido e salvo no histórico.' : 'Áudio salvo no histórico como NÃO conferido.', built.confirmed ? '' : 'warn');
  await loadCrmFicha({ id: ficha.id, tipo: ficha.tipo });
  render();
}
function sampleImageLegibility(file) {
  return new Promise((resolve) => {
    if (!file || !/^image\//.test(file.type || '')) { resolve(null); return; }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 320 / Math.max(image.naturalWidth, image.naturalHeight, 1));
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let total = 0; let count = 0; const values = [];
        for (let i = 0; i < data.length; i += 16) {
          const brightness = (data[i] + data[i + 1] + data[i + 2]) / 3;
          values.push(brightness); total += brightness; count++;
        }
        const mean = count ? total / count : 0;
        const variance = count ? values.reduce((sum, v) => sum + ((v - mean) ** 2), 0) / count : 0;
        resolve({
          width: image.naturalWidth, height: image.naturalHeight,
          sizeBytes: file.size, meanBrightness: Math.round(mean),
          contrast: Math.round(Math.sqrt(variance))
        });
      } catch { resolve({ width: image.naturalWidth, height: image.naturalHeight, sizeBytes: file.size }); }
      URL.revokeObjectURL(url);
    };
    image.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    image.src = url;
  });
}
async function saveDocument() {
  const panel = state.crmPanel;
  const ficha = panel.ficha;
  if (!ficha) { showToast('Abra uma ficha antes de guardar documento.', 'warn'); return; }
  panel.docKind = $('#crm-doc-kind')?.value || panel.docKind || 'pf';
  panel.docReceived = [...document.querySelectorAll('[data-crm-doc-check]:checked')].map((node) => node.dataset.crmDocCheck);
  const file = $('#crm-doc-file')?.files?.[0];
  if (!file) { showToast('Escolha o arquivo do documento.', 'warn'); return; }
  const validated = window.panelPlus.validateDocumentFile({ name: file.name, sizeBytes: file.size });
  if (!validated.ok) {
    showToast(validated.reason === 'document_too_large' ? 'Arquivo acima de 10 MB.' : 'Formato não aceito: use JPG, PNG, WebP ou PDF.', 'error');
    return;
  }
  panel.busy = true; render();
  try {
    const legibilityInput = await sampleImageLegibility(file);
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    const saved = await window.panelApi.docs.save({
      fichaId: ficha.id, tipo: ficha.tipo, name: file.name,
      base64: btoa(binary), legibility: legibilityInput
    });
    if (!saved?.ok) { showToast('Não foi possível guardar o documento.', 'error'); return; }
    panel.documents = saved.documents || panel.documents;
    const note = window.panelPlus.buildDocumentNote({
      kind: panel.docKind, receivedIds: panel.docReceived,
      fileName: file.name, legibility: saved.document?.legibility
    });
    const noted = await window.panelApi.crm.adicionarNota({ id: ficha.id, tipo: ficha.tipo, texto: note.texto }).catch(() => null);
    if (!noted?.ok) {
      showToast('Arquivo guardado na ficha, mas a nota no CRM falhou. Confira a integração.', 'warn');
    } else {
      showToast(saved.document?.legibility?.verdict === 'ilegivel'
        ? 'Documento guardado, mas parece ilegível: peça reenvio ao cliente.'
        : 'Documento guardado na ficha e registrado no CRM.',
        saved.document?.legibility?.verdict === 'legivel' ? '' : 'warn');
    }
    await loadCrmFicha({ id: ficha.id, tipo: ficha.tipo });
  } finally {
    panel.busy = false;
    render();
  }
}
async function refreshFichaDocuments(ficha) {
  if (!ficha) return;
  const result = await window.panelApi.docs.list(ficha.id).catch(() => null);
  if (result?.ok) state.crmPanel.documents = result.documents || [];
}

function render() {
  if (appLocked) return;
  const renderers = { overview: renderOverview, health: renderHealth, accounts: renderAccounts, workspace: renderWorkspace, reminders: renderReminders, settings: renderSettings, 'quick-links': renderQuickLinks, 'global-search': renderGlobalSearch, 'unified-inbox': renderUnifiedInbox, batch: renderBatch, recordings: () => window.callRecorder.renderPage(state), crm: renderCrmPanel, 'proposal-calc': () => window.proposalCalc.renderPage(state) };
  const operationsPage = window.operationsTools?.render?.(state.page, state);
  const extraPage = window.salesTools?.render?.(state.page, state);
  const productivityPage = window.productivityTools?.render?.(state.page, state);
  content.innerHTML = operationsPage ?? extraPage ?? productivityPage ?? (renderers[state.page] || renderOverview)();
  window.panelRender = render;
  $('#nav-account-count').textContent = String(state.accounts.length); const unreadNotifications = state.notifications.filter((n) => !n.read && !n.archived).length; if ($('#nav-notification-count')) $('#nav-notification-count').textContent = String(unreadNotifications);
  renderSessionNav(); renderWorkspaceTools(); updateStorageStatus();
}
async function openEmbeddedSession(accountId) {
  state.selectedAccountId = accountId; if (!state.visibleAccountIds.includes(accountId)) state.visibleAccountIds = [accountId]; state.workspaceCollapsed = false;
  try { localStorage.setItem('workspace-collapsed', 'false'); } catch {}
  go('workspace');
  const result = await window.panelApi.accounts.open(accountId);
  if (!result.ok) {
    const reason = String(result.reason || 'erro desconhecido').slice(0, 180);
    showToast(`Não foi possível carregar o WhatsApp Web (${reason}). Confira a conexão e tente abrir novamente.`, 'error');
  }
  renderSessionNav(); return result;
}
function openDialog(markup) { dialogContent.innerHTML = markup; dialog.showModal(); }
function closeDialog() { if (pendingConfirmation) { const resolve = pendingConfirmation; pendingConfirmation = null; resolve(false); } if (dialog.open) dialog.close(); dialogContent.replaceChildren(); }
function showFirstUseDisclaimer() {
  if (readUiPreference('legal-disclaimer-accepted', 'false') === 'true') return;
  openDialog(`<h2>Aviso importante</h2><p>Este painel usa o WhatsApp Web em sessões isoladas e não é um produto oficial do WhatsApp ou da Meta. O uso deve respeitar os Termos de Serviço, a legislação aplicável e as políticas da sua organização.</p><p>O desenvolvedor não garante disponibilidade da plataforma nem se responsabiliza por bloqueios, perdas de acesso ou mudanças no WhatsApp Web decorrentes do uso indevido, automação proibida ou violação de políticas.</p><label class="checkbox-line"><input id="legal-disclaimer-check" type="checkbox"> Li e entendi o aviso</label><div class="dialog-actions"><button class="btn btn-primary" data-action="accept-disclaimer" disabled>Continuar</button></div>`);
  $('#legal-disclaimer-check')?.addEventListener('change', (event) => { $('[data-action="accept-disclaimer"]')?.toggleAttribute('disabled', !event.target.checked); });
}
function confirmDanger(title, message, label = 'Confirmar ação') { return new Promise((resolve) => { pendingConfirmation = resolve; openDialog(`<h2>${esc(title)}</h2><p>${esc(message)}</p><div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancelar</button><button class="btn btn-danger" data-action="danger-confirm">${esc(label)}</button></div>`); }); }
function addAccountDialog() {
  openDialog(`<h2>Adicionar perfil WhatsApp</h2><p>Dê um nome interno para identificar a sessão e, se quiser, organize com etiquetas.</p><div class="field"><label for="new-account-label">Nome do perfil</label><input id="new-account-label" maxlength="60" placeholder="Ex.: Vendas 1" autofocus></div><div class="field"><label for="new-account-tags">Etiquetas</label><input id="new-account-tags" maxlength="300" placeholder="Ex.: Equipe, Leads, Manhã"><div class="field-help">Separe as etiquetas por vírgula.</div></div><div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancelar</button><button class="btn btn-primary" data-action="save-account">Adicionar perfil e abrir QR</button></div>`);
  $('#new-account-label').focus();
}
function editAccountDialog(account) {
  const tags = Array.isArray(account.tags) ? account.tags.join(', ') : '';
  openDialog(`<h2>Editar perfil</h2><p>O nome e as etiquetas aparecem na barra lateral, nos atalhos e nos cartões do painel.</p><div class="field"><label for="edit-account-label">Nome do perfil</label><input id="edit-account-label" maxlength="60" value="${esc(account.label)}" autofocus></div><div class="field"><label for="edit-account-tags">Etiquetas</label><input id="edit-account-tags" maxlength="300" value="${esc(tags)}" placeholder="Ex.: Equipe, Leads, Manhã"><div class="field-help">Separe as etiquetas por vírgula.</div></div><div class="field"><label for="edit-account-proxy">Proxy exclusivo (opcional)</label><input id="edit-account-proxy" maxlength="200" value="${esc(account.proxy?.url || '')}" placeholder="socks5://127.0.0.1:1080" autocomplete="off"><div class="field-help">Aceita http, https, socks4 ou socks5. Não inclua usuário e senha; a configuração vale somente para esta sessão.</div></div><div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancelar</button><button class="btn btn-primary" data-action="save-account-profile" data-id="${esc(account.id)}">Salvar perfil</button></div>`);
  $('#edit-account-label').focus();
}
function browserExtensionsDialog(accountId, extensions) {
  state.discoveredExtensions = extensions;
  openDialog(`<h2>Extensões encontradas</h2><p>Selecione a cópia instalada que deseja importar para “${esc(accountName(accountId))}”. O app copia os arquivos para sua pasta local; essa cópia não recebe atualizações automáticas do navegador.</p>
    <div class="field"><label for="browser-extension-choice">Extensão · navegador · perfil</label><select id="browser-extension-choice">${extensions.map((item) => `<option value="${esc(item.token)}">${esc(item.name)} — ${esc(item.browser)} / ${esc(item.profile)} · v${esc(item.version)}</option>`).join('')}</select></div>
    <div class="field-help">A próxima etapa exibirá as permissões e pedirá confirmação antes de carregar a extensão nesta sessão WhatsApp.</div>
    <div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancelar</button><button class="btn btn-primary" data-action="import-browser-extension" data-id="${esc(accountId)}">Importar selecionada</button></div>`);
}
function extensionFailure(reason) {
  const messages = {
    manifest_not_found: 'Não encontrei manifest.json no ZIP ou diretório selecionado.',
    manifest_version_unsupported: 'Esta versão aceita somente extensões Manifest V3.',
    archive_too_large: 'O arquivo ZIP excede o limite de 50 MB.',
    extension_too_large: 'A extensão excede o limite local de 150 MB.',
    archive_invalid: 'Não foi possível extrair esse ZIP.',
    archive_path_traversal: 'O ZIP contém um caminho inseguro e foi bloqueado.',
    archive_symlink_not_allowed: 'O ZIP contém link simbólico e foi bloqueado por segurança.',
    archive_path_invalid: 'O ZIP contém um caminho de arquivo inválido.',
    candidate_expired: 'A lista de extensões expirou. Busque novamente no navegador.',
    source_changed: 'A pasta da extensão mudou ou foi removida. Busque novamente.',
    too_many_extension_files: 'A extensão tem arquivos demais para a importação local (limite de 25 mil).',
    extension_directory_too_deep: 'A estrutura de pastas da extensão excede o limite de segurança.'
  };
  return messages[reason] || 'Não foi possível carregar a extensão. Confira compatibilidade e permissões.';
}
async function finishExtensionImport(result, accountId) {
  if (result.ok) {
    state.accounts = await window.panelApi.accounts.list();
    addActivity('Extensão carregada na sessão', `${result.extension.name} · ${accountName(accountId)}`);
    closeDialog(); render(); showToast(`Extensão “${result.extension.name}” carregada.`);
  } else if (result.reason !== 'cancelled') showToast(extensionFailure(result.reason), 'error');
}

document.addEventListener('change', (event) => {
  const field=event.target.closest('[data-task-filter="reminders"]');
  if(!field)return;
  reminderFilters[field.dataset.filterKey]=field.value;
  render();
});
document.addEventListener('input', (event) => { window.operationsTools?.onInput?.(event, state); });
document.addEventListener('change', (event) => { window.operationsTools?.onChange?.(event, state); });
document.addEventListener('input', (event) => {
  if (event.target.id === 'accent-color' || event.target.id === 'accent-intensity') applyAccent($('#accent-color')?.value, $('#accent-intensity')?.value, false);
});
document.addEventListener('change', (event) => {
  if (event.target.id === 'accent-color' || event.target.id === 'accent-intensity') applyAccent($('#accent-color')?.value, $('#accent-intensity')?.value, true);
});
document.addEventListener('input', (event) => {
  const field=event.target.closest('[data-task-search="reminders"]');
  if(!field)return;
  const cursor=field.selectionStart;
  reminderFilters.search=field.value;
  scheduleRender(150);
  const next=document.querySelector('[data-task-search="reminders"]');
  if(next){next.focus();try{next.setSelectionRange(cursor,cursor);}catch{}}
});
document.addEventListener('input', (event) => {
  const field = event.target.closest('[data-quick-link-search]');
  if (!field) return;
  state.quickLinkSearch = field.value;
  render();
  const next = document.querySelector('[data-quick-link-search]');
  if (next) { next.focus(); next.setSelectionRange(state.quickLinkSearch.length, state.quickLinkSearch.length); }
});
document.addEventListener('change', (event) => {
  const category = event.target.closest('[data-quick-link-category]');
  const sort = event.target.closest('[data-quick-link-sort]');
  const group = event.target.closest('[data-quick-link-group-filter]');
  if (category) { state.quickLinkCategory = category.value; render(); }
  if (group) { state.quickLinkGroup = group.value; render(); }
  if (sort) { state.quickLinkSort = sort.value; render(); }
});
let draggedQuickLinkId = '';
document.addEventListener('dragstart', (event) => { const card = event.target.closest('[data-quick-link-id]'); if (card) { draggedQuickLinkId = card.dataset.quickLinkId; card.classList.add('dragging'); } });
document.addEventListener('dragover', (event) => { const card = event.target.closest('[data-quick-link-id]'); if (draggedQuickLinkId && card) { event.preventDefault(); card.classList.add('drag-over'); } });
document.addEventListener('drop', (event) => { const card = event.target.closest('[data-quick-link-id]'); if (!draggedQuickLinkId || !card) return; event.preventDefault(); const targetId = card.dataset.quickLinkId; const from = state.quickLinks.findIndex((item) => item.id === draggedQuickLinkId), to = state.quickLinks.findIndex((item) => item.id === targetId); if (from >= 0 && to >= 0 && from !== to) { const [moved] = state.quickLinks.splice(from, 1); state.quickLinks.splice(to, 0, moved); persistQuickLinks(); render(); showToast('Ordem dos links salva.'); } draggedQuickLinkId = ''; });
// Fallback do favicon do Link Rápido sem onerror inline (a CSP bloqueia
// handlers inline): o evento error não borbulha, por isso a fase de captura.
document.addEventListener('error', (event) => {
  const img = event.target?.closest?.('.quick-link-icon img');
  if (!img) return;
  img.hidden = true;
  const fallback = img.nextElementSibling;
  if (fallback) fallback.hidden = false;
}, true);
document.addEventListener('dragend', () => { draggedQuickLinkId = ''; document.querySelectorAll('.dragging,.drag-over').forEach((item) => item.classList.remove('dragging', 'drag-over')); });
$('#dialog-close').addEventListener('click', closeDialog);
dialog.addEventListener('click', (event) => { if (event.target === dialog) closeDialog(); });
document.addEventListener('click', async (event) => {
  const layout = event.target.closest('[data-layout]');
  if (layout) {
    const result = await window.panelApi.layout.setMode(layout.dataset.layout);
    state.viewLayout = result.layout; render(); return;
  }
  const sessionNav = event.target.closest('[data-open-session]');
  const toggleSession = event.target.closest('[data-toggle-session]');
  if (toggleSession) {
    event.stopPropagation(); const id = toggleSession.dataset.toggleSession;
    if (toggleSession.checked) { if (!state.visibleAccountIds.includes(id)) { if (state.visibleAccountIds.length >= 8) { toggleSession.checked = false; showToast('Para preservar desempenho, abra no máximo 8 sessões ao mesmo tempo. Os demais perfis continuam cadastrados e podem ser alternados.', 'warn'); return; } state.visibleAccountIds.push(id); } state.selectedAccountId = id; }
    else state.visibleAccountIds = state.visibleAccountIds.filter((item) => item !== id);
    if (!state.visibleAccountIds.length) state.visibleAccountIds = [state.selectedAccountId || id];
    if (!state.visibleAccountIds.includes(state.selectedAccountId)) state.selectedAccountId = state.visibleAccountIds[0];
    state.workspaceCollapsed = false; state.viewLayout = { ...state.viewLayout, mode: state.visibleAccountIds.length > 1 ? 'columns' : state.viewLayout.mode };
    await window.panelApi.layout.setVisible(state.visibleAccountIds); await window.panelApi.layout.setLayout(state.viewLayout); go('workspace'); return;
  }
  if (sessionNav) { await openEmbeddedSession(sessionNav.dataset.openSession); return; }
  const nav = event.target.closest('[data-page]');
  if (nav) {
    if (nav.dataset.page === 'workspace' && state.selectedAccountId && !state.workspaceCollapsed) await openEmbeddedSession(state.selectedAccountId);
    else go(nav.dataset.page);
    return;
  }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (await window.salesTools?.handleAction?.(action, button, state)) return;
  if (await window.productivityTools?.handleAction?.(action, button, state)) return;
  if (await window.operationsTools?.handleAction?.(action, button, state)) return;
  if (await window.callRecorder?.handleAction?.(action, button, state)) return;
  if (await window.proposalCalc?.handleAction?.(action, button, state)) return;
  if (action === 'copy-official-cnpj') {
    const cnpj = ($('#official-cnpj')?.value || '').replace(/\D/g, '');
    if (cnpj.length !== 14) { showToast('Informe os 14 dígitos do CNPJ para copiá-lo.', 'warn'); return; }
    const result = await window.panelApi.clipboard.writeText(cnpj);
    showToast(result.ok ? 'CNPJ copiado. Ele não foi salvo pelo painel.' : 'Não foi possível copiar o CNPJ.', result.ok ? '' : 'error');
    return;
  }
  if (action === 'open-official-site') {
    const result = await window.panelApi.tools.openOfficialSite(button.dataset.site || '');
    showToast(result?.ok ? 'Portal aberto no navegador padrão. O login e a consulta ficam fora do painel.' : 'Não foi possível abrir esse portal. Confira se há um navegador padrão configurado.', result?.ok ? '' : 'error');
    return;
  }
  if (action === 'move-account-up') { await moveAccountBy(button.dataset.id, -1); return; }
  if (action === 'move-account-down') { await moveAccountBy(button.dataset.id, 1); return; }
  if (!state.vaultCanWrite && ['add-response', 'save-response', 'delete-response', 'add-reminder', 'save-reminder', 'complete-reminder', 'toggle-reminder-pause', 'delete-reminder'].includes(action)) {
    showToast('O cofre local está bloqueado; restaure um backup ou disponibilize o storage seguro antes de alterar esses dados.', 'error'); return;
  }
  if (action === 'danger-confirm') { const resolve = pendingConfirmation; pendingConfirmation = null; closeDialog(); resolve?.(true); return; }
  if (action === 'close-dialog') { closeDialog(); return; }
  if (action === 'dismiss-onboarding') { onboardingDismissed = true; try { localStorage.setItem('onboarding-dismissed', 'true'); } catch {} render(); return; }
  if (action === 'accept-disclaimer') { try { localStorage.setItem('legal-disclaimer-accepted', 'true'); } catch {} closeDialog(); showToast('Aviso registrado neste computador.'); return; }
  if (action === 'go-reminders') { go('reminders'); return; }
  if (action === 'customize-dashboard') { const ids = [['profiles','Perfis'],['received','Recebidas'],['sent','Enviadas'],['memory','Memória'],['extensions','Extensões'],['activity','Atividade']]; openDialog(`<h2>Personalizar dashboard</h2><p>Escolha quais indicadores aparecem na Visão geral.</p>${ids.map(([id,label]) => `<label class="checkbox-line"><input type="checkbox" data-dashboard-widget="${id}" ${!state.dashboardHidden.includes(id) ? 'checked' : ''}> ${label}</label>`).join('')}<div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancelar</button><button class="btn btn-primary" data-action="save-dashboard">Salvar painel</button></div>`); return; }
  if (action === 'save-dashboard') { state.dashboardHidden = [...document.querySelectorAll('[data-dashboard-widget]:not(:checked)')].map((el) => el.dataset.dashboardWidget); try { localStorage.setItem('dashboard-hidden', JSON.stringify(state.dashboardHidden)); } catch {} closeDialog(); render(); showToast('Dashboard personalizado.'); return; }
  if (action === 'toggle-theme') { applyTheme(state.theme === 'dark' ? 'light' : 'dark'); return; }
  if (action === 'toggle-sidebar' || action === 'toggle-topbar') { return; }
  if (action === 'toggle-workspace-tools') {
    state.workspaceToolsCollapsed = !state.workspaceToolsCollapsed;
    applyShellLayout(); renderWorkspaceTools();
    return;
  }
  if (action === 'toggle-workspace-collapse') {
    state.workspaceCollapsed = !state.workspaceCollapsed;
    try { localStorage.setItem('workspace-collapsed', String(state.workspaceCollapsed)); } catch {}
    if (state.workspaceCollapsed) await window.panelApi.accounts.hideAll();
    else if (state.selectedAccountId) await window.panelApi.accounts.open(state.selectedAccountId);
    render(); return;
  }
  if (action === 'expand-workspace') {
    state.workspaceCollapsed = false;
    try { localStorage.setItem('workspace-collapsed', 'false'); } catch {}
    if (state.selectedAccountId) await window.panelApi.accounts.open(state.selectedAccountId);
    render(); return;
  }
  if (action === 'import-browser-bookmarks') { await importBrowserBookmarks(); return; }
  if (action === 'add-quick-link-group') { quickLinkGroupDialog(); return; }
  if (action === 'save-quick-link-group') { const name = ($('#quick-link-group-name')?.value || '').trim().slice(0, 50); if (!name) { showToast('Informe um nome para o grupo.', 'error'); return; } if (quickLinkGroups().some((group) => group.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'))) { showToast('Já existe um grupo com esse nome.', 'error'); return; } state.quickLinkGroups.push(name); persistQuickLinkGroups(); closeDialog(); state.quickLinkGroup = name; render(); showToast('Grupo criado.'); return; }
  if (action === 'delete-quick-link-group') { const name = button.dataset.group || ''; if (!name || !(await confirmDanger('Excluir grupo', `Os links do grupo “${name}” não serão apagados; voltarão para “Sem grupo”.`, 'Excluir grupo'))) return; state.quickLinkGroups = state.quickLinkGroups.filter((group) => group !== name); state.quickLinks.forEach((item) => { if (item.group === name) item.group = ''; }); persistQuickLinkGroups(); persistQuickLinks(); if (state.quickLinkGroup === name) state.quickLinkGroup = 'all'; render(); showToast('Grupo excluído; os links foram preservados.'); return; }
  if (action === 'add-quick-link') { quickLinkDialog(); return; }
  if (action === 'open-quick-link') { const item = state.quickLinks.find((link) => link.id === button.dataset.id); if (!item) return; const result = await window.panelApi.tools.openUrl(item.url); if (!result?.ok) showToast('Não foi possível abrir este link.', 'error'); return; }
  if (action === 'edit-quick-link') { const item = state.quickLinks.find((link) => link.id === button.dataset.id); if (item) quickLinkDialog(item); return; }
  if (action === 'toggle-quick-link-pin') { const item = state.quickLinks.find((link) => link.id === button.dataset.id); if (!item) return; item.pinned = !item.pinned; persistQuickLinks(); render(); showToast(item.pinned ? 'Link destacado.' : 'Destaque removido.'); return; }
  if (action === 'delete-quick-link') { const item = state.quickLinks.find((link) => link.id === button.dataset.id); if (!item || !(await confirmDanger('Excluir link rápido', `O link “${item.name}” será removido deste computador.`, 'Excluir'))) return; state.quickLinks = state.quickLinks.filter((link) => link.id !== item.id); persistQuickLinks(); render(); showToast('Link excluído.'); return; }
  if (action === 'save-quick-link') {
    const name = ($('#quick-link-name')?.value || '').trim(), rawUrl = ($('#quick-link-url')?.value || '').trim(), group = ($('#quick-link-group')?.value || '').trim().slice(0, 50), category = ($('#quick-link-category')?.value || '').trim().slice(0, 40), id = button.dataset.id || uid();
    let url;
    try { const parsed = new URL(rawUrl); if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(); url = parsed.toString(); } catch { showToast('Informe uma URL HTTP ou HTTPS válida.', 'error'); return; }
    if (!name) { showToast('Informe um nome para o atalho.', 'error'); return; }
    const item = { id, name: name.slice(0, 80), url: url.slice(0, 500), group, category, pinned: Boolean($('#quick-link-pinned')?.checked), order: state.quickLinks.find((link) => link.id === id)?.order ?? state.quickLinks.length, createdAt: state.quickLinks.find((link) => link.id === id)?.createdAt || new Date().toISOString() };
    const index = state.quickLinks.findIndex((link) => link.id === id); if (index >= 0) state.quickLinks[index] = item; else state.quickLinks.push(item); persistQuickLinks(); closeDialog(); render(); showToast(index >= 0 ? 'Link atualizado.' : 'Link rápido salvo.'); return;
  }
  if (action === 'add-account') { addAccountDialog(); return; }
  if (action === 'edit-account') { const account = state.accounts.find((item) => item.id === button.dataset.id); if (account) editAccountDialog(account); return; }
  if (action === 'toggle-account-sidebar') { const account = state.accounts.find((item) => item.id === button.dataset.id); if (!account) return; const result = await window.panelApi.accounts.updateProfile(account.id, { label: account.label, tags: account.tags || [], hiddenInSidebar: !account.hiddenInSidebar }); if (result.ok) { state.accounts = result.accounts; render(); showToast(account.hiddenInSidebar ? `“${account.label}” voltou para a barra lateral.` : `“${account.label}” oculto da barra lateral.`); } return; }
  if (action === 'choose-conversation-account') {
    await openConversationInAccount(button.dataset.id, pendingConversationChoice || {});
    return;
  }
  if (action === 'run-chat-search') { state.chatSearchQuery = $('#chat-search-input')?.value || ''; await runChatSearch(); return; }
  if (action === 'run-inbox') { await runUnifiedInbox(); return; }
  if (action === 'open-inbox-item') {
    const source = button.dataset.source === 'search' ? state.chatSearchResults : state.inboxItems;
    await openInboxItem((source || [])[Number(button.dataset.index)]);
    return;
  }
  if (action === 'batch-evaluate') { await evaluateBatch(); return; }
  if (action === 'batch-save-guard') {
    captureBatchDrafts();
    const result = await window.panelApi.batch.updateGuard({
      doNotContact: state.batch.doNotContactText.split(/[\n;,]+/).map((line) => line.trim()).filter(Boolean),
      spacingSeconds: state.batch.spacingSeconds
    }).catch(() => null);
    showToast(result?.ok ? 'Não-contatar e espaçamento salvos.' : 'Não foi possível salvar a guarda de disparo.', result?.ok ? '' : 'error');
    return;
  }
  if (action === 'batch-start') { void runBatchQueue(); return; }
  if (action === 'batch-stop') { stopBatchQueue(); return; }
  if (action === 'crm-context-link') { captureCrmDrafts(); await linkContextToFicha(); return; }
  if (action === 'crm-context-unlink') { captureCrmDrafts(); await unlinkContext(); return; }
  if (action === 'crm-audio-save') { captureCrmDrafts(); await saveAudioNote(); return; }
  if (action === 'crm-doc-save') { captureCrmDrafts(); await saveDocument(); return; }
  if (action === 'open-chat-result') {
    const item = (state.chatSearchResults || [])[Number(button.dataset.index)];
    if (!item) return;
    const result = await window.panelApi.chats.open(item.accountId, item.name, item.name);
    if (!result?.ok) { showToast('Não consegui abrir essa conversa na sessão; confira se ela continua na lista carregada.', 'error'); return; }
    state.selectedAccountId = item.accountId; state.workspaceCollapsed = false; go('workspace');
    showToast(`Conversa aberta em “${item.accountLabel}”. Nenhuma mensagem foi enviada.`);
    // Nome = número (não salvo) casa com a ficha; contato salvo marca
    // "sem telefone legível" na aba CRM, sem inventar número.
    void matchCrmContext({ source: 'open', accountId: item.accountId, name: item.name || '' }, { announceMissing: true });
    return;
  }
  if (action === 'quick-replies') { quickRepliesDialog(button.dataset.id || ''); return; }
  if (action === 'insert-quick-reply') { await insertQuickReply(button.dataset.template); return; }
  if (action === 'open-phone-dialog') { openPhoneDialog(button.dataset.id); return; }
  if (action === 'open-phone') {
    const accountId = $('#phone-account')?.value, phone = $('#direct-phone')?.value;
    const result = await window.panelApi.accounts.openPhone(accountId, phone);
    if (!result.ok) { showToast(result.reason === 'invalid_phone' ? 'Informe um DDD e telefone válidos (10 ou 11 dígitos).' : 'Não foi possível abrir a conversa nesse perfil.', 'error'); return; }
    state.selectedAccountId = accountId; state.workspaceCollapsed = false; closeDialog(); go('workspace');
    showToast('Conversa aberta no WhatsApp Web. Nenhuma mensagem foi enviada.');
    void matchCrmContext({ source: 'open', accountId, phone: phone || '' }, { announceMissing: true });
    return;
  }
  if (action === 'recover-session') { const result = await window.panelApi.accounts.recover(button.dataset.id); if (result.ok) showToast('Recuperação guiada iniciada; acompanhe o QR ou o login na Central WhatsApp.'); else showToast('Não foi possível recuperar esta sessão.', 'error'); return; }
  if (action === 'suspend-account') {
    const account = state.accounts.find((item) => item.id === button.dataset.id);
    await window.panelApi.accounts.suspend(button.dataset.id);
    if (state.selectedAccountId === button.dataset.id) { state.workspaceCollapsed = true; go('overview'); }
    showToast(`${account?.label || 'Sessão'} suspensa; os dados locais foram preservados.`); return;
  }
  if (action === 'open-agenda') { state.page = 'agenda'; document.querySelectorAll('.nav-item[data-page]').forEach((b) => b.classList.toggle('active', b.dataset.page === 'reminders')); $('#page-title').textContent = 'Lembretes e Agenda'; render(); return; }
  if (action === 'open-reminders') { state.page = 'reminders'; document.querySelectorAll('.nav-item[data-page]').forEach((b) => b.classList.toggle('active', b.dataset.page === 'reminders')); $('#page-title').textContent = 'Lembretes e Agenda'; render(); return; }
  if (action === 'unified-view') { unifiedView=['list','calendar','dashboard'].includes(button.dataset.view)?button.dataset.view:'list'; render(); return; }
  if (action === 'unified-calendar-month') { unifiedCalendarMonth=new Date(unifiedCalendarMonth.getFullYear(),unifiedCalendarMonth.getMonth()+Number(button.dataset.delta||0),1,12); unifiedSelectedDate=window.taskViews.dateKey(unifiedCalendarMonth); render(); return; }
  if (action === 'unified-calendar-select') { unifiedSelectedDate=button.dataset.date||window.taskViews.dateKey(new Date()); render(); return; }
  if (action === 'unified-calendar-today') { unifiedCalendarMonth=new Date(new Date().getFullYear(),new Date().getMonth(),1,12); unifiedSelectedDate=window.taskViews.dateKey(new Date()); render(); return; }
  if (action === 'reminder-view') { reminderView=['list','calendar','dashboard'].includes(button.dataset.view)?button.dataset.view:'list'; render(); return; }
  if (action === 'reminder-calendar-month') { reminderCalendarMonth=new Date(reminderCalendarMonth.getFullYear(),reminderCalendarMonth.getMonth()+Number(button.dataset.delta||0),1,12); reminderSelectedDate=window.taskViews.dateKey(reminderCalendarMonth); render(); return; }
  if (action === 'reminder-calendar-select') { reminderSelectedDate=button.dataset.date||window.taskViews.dateKey(new Date()); render(); return; }
  if (action === 'reminder-calendar-today') { reminderCalendarMonth=new Date(new Date().getFullYear(),new Date().getMonth(),1,12); reminderSelectedDate=window.taskViews.dateKey(new Date()); render(); return; }
  if (action === 'reminder-clear-filters') { reminderFilters={status:'pending',sort:'due',search:''}; render(); return; }
  if (action === 'show-reminder-popup') { const result = await window.panelApi.reminders.show(); showToast(result?.total ? 'Pop-up de lembretes exibido novamente.' : 'Não há lembretes ativos para exibir.', result?.total ? '' : 'warn'); return; }
  if (action === 'add-reminder') { reminderDialog(); return; }
  if (action === 'edit-reminder') { const reminder = state.reminders.find((item) => item.id === button.dataset.id); if (reminder) reminderDialog(reminder); return; }
  if (action === 'save-reminder') {
    const title = $('#reminder-title')?.value.trim(), atLocal = $('#reminder-at')?.value;
    if (!title || !atLocal || !Number.isFinite(Date.parse(atLocal))) { showToast('Informe um título e um horário válidos.', 'error'); return; }
    const id = button.dataset.id || uid(), previous = state.reminders.find((item) => item.id === id);
    const at = new Date(atLocal).toISOString();
    const remainingMs = previous?.paused ? (previous.at === at && Number.isFinite(previous.remainingMs) ? Math.max(0, previous.remainingMs) : Math.max(0, Date.parse(at) - Date.now())) : null;
    const item = { id, title: title.slice(0, 120), type: $('#reminder-type')?.value || previous?.type || 'retorno', priority: $('#reminder-priority')?.value || previous?.priority || 'normal', note: ($('#reminder-note')?.value || '').trim().slice(0, 500), at, accountId: $('#reminder-account')?.value || '', completed: previous?.completed || false, completedAt: previous?.completedAt || null, paused: Boolean(previous?.paused), remainingMs, notifiedAt: previous?.at === at ? (previous?.notifiedAt || null) : null };
    const index = state.reminders.findIndex((reminder) => reminder.id === id);
    if (index >= 0) state.reminders[index] = item; else state.reminders.unshift(item);
    await syncGoogleItem(item, 'reminder'); const saved = await persistActivity(); closeDialog(); render();
    if (saved?.ok !== false) showToast('Lembrete salvo; janela flutuante do Windows atualizada.');
    return;
  }
  if (action === 'toggle-reminder-pause') {
    const item = state.reminders.find((reminder) => reminder.id === button.dataset.id);
    if (!item || item.completed) return;
    if (item.paused) {
      const remaining = Number.isFinite(item.remainingMs) ? Math.max(0, item.remainingMs) : Math.max(0, Date.parse(item.at) - Date.now());
      item.at = new Date(Date.now() + remaining).toISOString(); item.paused = false; item.remainingMs = null;
    } else {
      item.remainingMs = Math.max(0, Date.parse(item.at) - Date.now()); item.paused = true;
    }
    const saved = await persistActivity(); render();
    if (saved?.ok !== false) showToast(item.paused ? 'Lembrete pausado; o tempo restante foi congelado.' : 'Lembrete retomado.');
    return;
  }
  if (action === 'complete-reminder') {
    const item = state.reminders.find((reminder) => reminder.id === button.dataset.id); if (!item) return;
    item.completed = true; item.completedAt = new Date().toISOString(); item.paused = false; item.remainingMs = null; await syncGoogleItem(item, 'reminder'); await persistActivity(); render(); showToast('Lembrete concluído.'); return;
  }
  if (action === 'delete-reminder') {
    const item = state.reminders.find((reminder) => reminder.id === button.dataset.id); if (!item || !(await confirmDanger('Remover lembrete', `A ação apagará o lembrete “${item.title}”.`, 'Remover'))) return;
    await syncGoogleItem(item, 'reminder', 'delete'); await syncGoogleItem(item, 'reminder', 'delete'); state.reminders = state.reminders.filter((reminder) => reminder.id !== item.id); await persistActivity(); render(); return;
  }
  if (action === 'add-response') { responseDialog(); return; }
  if (action === 'save-response') {
    const title = $('#response-title')?.value.trim();
    const category = $('#response-category')?.value.trim() || 'Geral';
    const body = $('#response-body')?.value.trim();
    if (!title || !body) { showToast('Preencha o título e o texto da resposta.', 'error'); return; }
    const id = button.dataset.id || uid();
    const response = { id, title: title.slice(0, 100), category: category.slice(0, 40), body: body.slice(0, 4000), approved: Boolean($('#response-approved')?.checked), accountId: $('#response-account')?.value || '', updatedAt: new Date().toISOString() };
    const index = state.responses.findIndex((item) => item.id === id);
    if (index >= 0) state.responses[index] = response; else state.responses.unshift(response);
    if (state.responses.length > 200) state.responses.length = 200;
    const persisted = await persistResponses(); closeDialog(); render();
    if (persisted) showToast(response.approved ? 'Resposta salva e marcada como aprovada por você.' : 'Resposta salva como pendente; a cópia fica bloqueada até marcar a aprovação.');
    return;
  }
  if (action === 'copy-response') {
    const response = state.responses.find((item) => item.id === button.dataset.id);
    if (!response) return;
    if (!response.approved) { showToast('Esta resposta ainda está pendente de aprovação interna.', 'warn'); return; }
    const result = await window.panelApi.clipboard.writeText(response.body);
    showToast(result.ok ? `“${response.title}” copiada. Revise antes de colar na conversa.` : 'Não foi possível copiar essa resposta.', result.ok ? '' : 'error');
    return;
  }
  if (action === 'edit-response') {
    const response = state.responses.find((item) => item.id === button.dataset.id);
    if (response) responseDialog(response);
    return;
  }
  if (action === 'delete-response') {
    const response = state.responses.find((item) => item.id === button.dataset.id);
    if (!response || !(await confirmDanger('Remover resposta aprovada', `A resposta “${response.title}” será apagada deste computador.`, 'Remover'))) return;
    state.responses = state.responses.filter((item) => item.id !== response.id); const persisted = await persistResponses(); render();
    if (persisted) showToast('Resposta removida da biblioteca local.'); return;
  }
  if (action === 'save-account') {
    const result = await window.panelApi.accounts.add($('#new-account-label')?.value);
    if (!result.ok) { showToast(result.reason === 'account_limit' ? `Limite local de ${state.maxAccounts} perfis atingido.` : 'Informe um nome para o perfil.', 'error'); return; }
    const newTags = ($('#new-account-tags')?.value || '').split(',').map((tag) => tag.trim()).filter(Boolean);
    if (newTags.length) await window.panelApi.accounts.updateProfile(result.account.id, { label: result.account.label, tags: newTags, hiddenInSidebar: false });
    state.accounts = await window.panelApi.accounts.list();
    state.selectedAccountId = result.account.id;
    addActivity('Perfil adicionado', result.account.label);
    closeDialog();
    await openEmbeddedSession(result.account.id);
    return;
  }
  if (action === 'save-account-profile') {
    const id = button.dataset.id, account = state.accounts.find((item) => item.id === id);
    if (!account) return;
    const label = $('#edit-account-label')?.value.trim();
    const tags = ($('#edit-account-tags')?.value || '').split(',').map((tag) => tag.trim()).filter(Boolean);
    const proxyUrl = $('#edit-account-proxy')?.value.trim() || '';
    const result = await window.panelApi.accounts.updateProfile(id, { label, tags, proxyUrl, hiddenInSidebar: Boolean(account.hiddenInSidebar) });
    if (!result.ok) { showToast(result.reason === 'label_required' ? 'Informe um nome para o perfil.' : result.reason === 'invalid_proxy' ? 'Proxy inválido. Use http(s), socks4 ou socks5 sem credenciais.' : 'Não foi possível salvar o perfil.', 'error'); return; }
    state.accounts = result.accounts; closeDialog(); render(); showToast('Perfil atualizado com sucesso.'); return;
  }
  if (action === 'open-account') { await openEmbeddedSession(button.dataset.id); return; }
  if (action === 'workspace-open-selected') { if (state.selectedAccountId) await openEmbeddedSession(state.selectedAccountId); return; }
  if (action === 'back-to-whatsapp') { const accountId = state.selectedAccountId || state.accounts[0]?.id; await window.panelApi.extensions.closeActivePopup?.(); if (accountId) { await window.panelApi.accounts.open(accountId); showToast('Voltamos para o WhatsApp.'); } else showToast('Adicione um perfil WhatsApp para abrir a sessão.', 'warn'); return; }
  if (action === 'launch-extension') {
    const extensionId = $('#workspace-extension')?.value;
    if (!state.selectedAccountId || !extensionId) { showToast('Selecione uma extensão carregada.', 'error'); return; }
    const result = await window.panelApi.extensions.openPopup(state.selectedAccountId, extensionId);
    if (result.ok) showToast(`Painel da extensão “${result.extensionName}” aberto nesta área.`);
    else showToast(result.reason === 'popup_not_found' ? 'Esta extensão não possui popup para abrir.' : 'Não foi possível abrir o painel da extensão.', 'error');
    return;
  }
  if (action === 'open-extension') {
    state.selectedAccountId = button.dataset.id; state.workspaceCollapsed = false;
    try { localStorage.setItem('workspace-collapsed', 'false'); } catch {}
    go('workspace');
    const result = await window.panelApi.extensions.openPopup(button.dataset.id, button.dataset.extension);
    if (result.ok) showToast(`Painel da extensão “${result.extensionName}” aberto nesta área.`);
    else showToast(result.reason === 'popup_not_found' ? 'Esta extensão não possui popup para abrir.' : 'Não foi possível abrir o painel da extensão.', 'error');
    return;
  }
  if (action === 'install-extension') {
    const result = await window.panelApi.extensions.install(button.dataset.id);
    await finishExtensionImport(result, button.dataset.id); return;
  }
  if (action === 'discover-browser-extensions') {
    const result = await window.panelApi.extensions.discover(button.dataset.id);
    if (!result.ok) { showToast('Não foi possível verificar os perfis dos navegadores.', 'error'); return; }
    if (!result.extensions.length) { showToast('Nenhuma extensão compatível foi localizada nos perfis conhecidos. Confirme se o navegador está fechado e, se necessário, importe um ZIP ou pasta com manifest.json.', 'warn'); return; }
    browserExtensionsDialog(button.dataset.id, result.extensions); return;
  }
  if (action === 'import-browser-extension') {
    const token = $('#browser-extension-choice')?.value;
    const result = await window.panelApi.extensions.importDiscovered(button.dataset.id, token);
    await finishExtensionImport(result, button.dataset.id); return;
  }
  if (action === 'remove-extension') {
    if (!(await confirmDanger('Remover extensão', 'A extensão será removida desta sessão local.', 'Remover extensão'))) return;
    const result = await window.panelApi.extensions.remove(button.dataset.id, button.dataset.extension);
    if (result.ok) { state.accounts = await window.panelApi.accounts.list(); render(); showToast('Extensão removida dessa sessão.'); }
    return;
  }
  if (action === 'save-media-settings') {
    const account = state.accounts.find((item) => item.id === button.dataset.id);
    const card = button.closest('[data-media-profile]');
    if (!account || !card) return;
    const settings = Object.fromEntries(['microphone', 'camera', 'allowSpeakerSelection', 'audioOutputEnabled'].map((key) => [key, Boolean(card.querySelector(`[data-media-setting="${key}"]`)?.checked)]));
    const previous = accountMediaSettings(account);
    const permissionChanged = ['microphone', 'camera', 'allowSpeakerSelection'].some((key) => previous[key] !== settings[key]);
    if (permissionChanged && !confirm(`Salvar as permissões de mídia de “${account.label}” poderá recarregar o WhatsApp se essa sessão estiver aberta. Uma chamada em andamento e rascunhos não enviados podem ser interrompidos. Continuar?`)) return;
    button.disabled = true;
    let result;
    try { result = await window.panelApi.accounts.updateMediaSettings(account.id, settings); }
    catch { button.disabled = false; showToast('Não foi possível salvar as permissões de mídia. Tente novamente.', 'error'); return; }
    if (!result?.ok) { button.disabled = false; showToast(result?.reason === 'account_not_found' ? 'O perfil não foi encontrado; atualize a lista.' : 'Não foi possível salvar as permissões de mídia.', 'error'); return; }
    state.accounts = result.accounts;
    render();
    showToast(result.reloadFailed ? 'Permissões salvas, mas não foi possível recarregar a sessão. Feche e abra esse perfil para aplicar.' : result.reloaded ? 'Permissões salvas; a sessão WhatsApp foi recarregada.' : 'Configurações de áudio e vídeo salvas para esse perfil.');
    return;
  }
  if (action === 'manual-google-calendar') { const kind = button.dataset.kind || 'reminder'; const source = kind === 'agenda' ? (window.productivityTools?.getAgenda?.() || []).find(x => x.id === button.dataset.id) : state.reminders.find(x => x.id === button.dataset.id); if (!source) { showToast('Item não encontrado.', 'error'); return; } const result = await window.panelApi.tools.openUrl(googleCalendarTemplateUrl(source)); if (result?.ok) showToast('Google Agenda aberto com o evento preenchido. Confirme o salvamento no navegador.'); else showToast('Não foi possível abrir o Google Agenda.', 'error'); return; }
  if (action === 'unlock-app') { const result = await window.panelApi.lock.verify($('#unlock-password')?.value || ''); if (!result.ok) { if (result.reason === 'locked_out') showToast(`Muitas tentativas incorretas. Aguarde ${Math.ceil((result.retryAfterMs || 0) / 1000)} s e tente novamente.`, 'error'); else if (result.reason === 'app_locked') showToast('O painel está bloqueado.', 'error'); else showToast(`Senha incorreta.${result.attemptsLeft != null ? ` Restam ${result.attemptsLeft} tentativa(s).` : ''}`, 'error'); return; } closeDialog(); resetLockTimer(); showToast('Painel desbloqueado.'); await completeUnlock(); return; }
  if (action === 'save-app-lock') { const result = await window.panelApi.lock.configure($('#app-lock-password')?.value || ''); if (!result.ok) { showToast(result.reason === 'password_too_short' ? 'Use pelo menos 8 caracteres.' : 'Não foi possível configurar o bloqueio.', 'error'); return; } appLockStatus = await window.panelApi.lock.status(); render(); showToast(appLockStatus.configured ? 'Bloqueio por senha ativado.' : 'Bloqueio por senha desativado.'); return; }
  if (action === 'use-system-theme') { try { localStorage.removeItem('panel-theme'); } catch {} state.theme = state.systemTheme || 'light'; applyTheme(state.theme, false); window.panelApi.theme?.set('system'); showToast('Tema automático do Windows ativado.'); return; }
  if (action === 'save-crm') {
    const secret = $('#crm-secret')?.value || '';
    const result = await window.panelApi.crm.configure({ enabled: Boolean($('#crm-enabled')?.checked), url: $('#crm-url')?.value || '', ...(secret ? { secret } : {}) });
    if (!result.ok) { showToast(result.reason === 'secure_storage_unavailable' ? 'Cofre do sistema indisponível: segredo não salvo.' : 'Não foi possível salvar a integração (confira a URL HTTPS).', 'error'); return; }
    state.crmStatus = result.status; render(); showToast('Integração CRM salva.'); return;
  }
  if (action === 'test-crm') {
    const result = await window.panelApi.crm.test();
    state.crmStatus = result.status || state.crmStatus; render();
    showToast(result.ok ? 'Conexão com o CRM ok.' : `CRM não respondeu ok (${result.reason || result.status || 'erro'}). Confira URL e segredo.`, result.ok ? '' : 'error'); return;
  }
  if (action === 'clear-crm-secret') {
    const result = await window.panelApi.crm.configure({ secret: null, enabled: false });
    if (result.ok) { state.crmStatus = result.status; render(); showToast('Segredo removido e integração desligada.'); } return;
  }
  if (action === 'crm-search') { await runCrmSearch(); return; }
  if (action === 'crm-open-ficha') { await loadCrmFicha({ id: button.dataset.id, tipo: button.dataset.tipo }, { announceMissing: true }); return; }
  if (action === 'crm-context-ficha') {
    captureCrmDrafts();
    if (state.crmPanel.context?.ficha) { setSelectedCrmFicha(state.crmPanel.context.ficha); render(); }
    return;
  }
  if (action === 'crm-context-buscar-nome') { await runCrmSearch(state.crmPanel.context?.nome || ''); return; }
  if (action === 'crm-context-cadastrar') {
    captureCrmDrafts();
    const context = state.crmPanel.context;
    if (context?.phone) state.crmPanel.drafts.cadTelefone = formatPhoneBR(context.phone);
    if (context?.nome && !window.crmSync?.extractPhoneFromText(context.nome)) state.crmPanel.drafts.cadNome = context.nome;
    render(); $('#crm-cad-nome')?.focus(); return;
  }
  if (action === 'crm-open-conversation') {
    const ficha = state.crmPanel.ficha;
    const phone = window.crmSync?.normalizeBrazilPhone(ficha?.telefone || '');
    if (!phone) { showToast('Esta ficha não tem telefone válido para abrir conversa.', 'warn'); return; }
    captureCrmDrafts();
    openConversationSelector({ phone, name: ficha.nome || '' });
    return;
  }
  if (['crm-save-status', 'crm-add-nota', 'crm-add-tarefa', 'crm-create-lead'].includes(action)) {
    captureCrmDrafts();
    const panel = state.crmPanel;
    if (panel.busy) return;
    const ficha = panel.ficha;
    let built; let call; let successMessage; let clearDrafts = [];
    if (action === 'crm-create-lead') {
      built = window.crmPanel.buildCriarPayload({
        nome: panel.drafts.cadNome, telefone: panel.drafts.cadTelefone,
        cidade: panel.drafts.cadCidade, campanha: panel.drafts.cadCampanha
      });
      call = () => window.panelApi.crm.criarLead(built.payload);
    } else {
      if (!ficha) { showToast('Abra uma ficha antes de alterar.', 'warn'); return; }
      const base = { id: ficha.id, tipo: ficha.tipo };
      if (action === 'crm-save-status') {
        built = window.crmPanel.buildStatusPayload({ ...base, status: panel.drafts.status, motivo: panel.drafts.motivo });
        call = () => window.panelApi.crm.atualizarStatus(built.payload);
        successMessage = 'Status atualizado no CRM.';
        clearDrafts = ['motivo'];
      } else if (action === 'crm-add-nota') {
        built = window.crmPanel.buildNotaPayload({ ...base, texto: panel.drafts.nota });
        call = () => window.panelApi.crm.adicionarNota(built.payload);
        successMessage = 'Nota adicionada ao histórico.';
        clearDrafts = ['nota'];
      } else {
        built = window.crmPanel.buildTarefaPayload({ ...base, titulo: panel.drafts.tarefaTitulo, data: panel.drafts.tarefaData });
        call = () => window.panelApi.crm.criarTarefa(built.payload);
        successMessage = 'Tarefa criada no CRM.';
        clearDrafts = ['tarefaTitulo', 'tarefaData'];
      }
    }
    if (!built.ok) { showToast(window.crmPanel.errorMessage(built.reason), 'warn'); render(); return; }
    panel.busy = true; render();
    const result = await call().catch(() => null);
    panel.busy = false;
    if (!result?.ok) { crmFailToast(result); render(); return; }
    for (const key of clearDrafts) panel.drafts[key] = '';
    if (action === 'crm-create-lead') {
      showToast(result.created ? 'Lead cadastrado no CRM.' : 'Esse telefone já existia no CRM — nada foi duplicado; ficha aberta.', result.created ? '' : 'warn');
      panel.drafts.cadNome = ''; panel.drafts.cadTelefone = ''; panel.drafts.cadCidade = ''; panel.drafts.cadCampanha = '';
      await loadCrmFicha({ phone: built.payload.telefone }, { announceMissing: true });
    } else {
      showToast(successMessage);
      await loadCrmFicha({ id: ficha.id, tipo: ficha.tipo });
    }
    render();
    return;
  }
  if (action === 'google-configure') { const result = await window.panelApi.google.configure($('#google-client-id')?.value, $('#google-client-secret')?.value); showToast(result.ok ? 'Credenciais Google protegidas e salvas.' : 'Informe o Client ID e o Client Secret.', result.ok ? '' : 'error'); if (result.ok) { state.googleStatus = await window.panelApi.google.status(); render(); } return; }
  if (action === 'google-connect') { const result = await window.panelApi.google.connect(); if (result.ok) showToast('A janela do Google foi aberta. Conclua a autorização para voltar ao painel.'); else showToast(result.reason === 'missing_credentials' ? 'Salve primeiro as credenciais OAuth do Google.' : 'Não foi possível iniciar o login Google.', 'error'); return; }
  if (action === 'google-calendar') { try { const calendars = await window.panelApi.google.calendars(); const text = calendars.map((c, i) => `${i + 1}. ${c.name}`).join('\n'); const answer = prompt(`Escolha o número do calendário:\n${text}`, '1'); const c = calendars[Number(answer) - 1]; if (c) { await window.panelApi.google.selectCalendar(c.id, c.name); state.googleStatus = await window.panelApi.google.status(); render(); showToast(`Calendário “${c.name}” selecionado.`); } } catch { showToast('Não foi possível carregar os calendários Google.', 'error'); } return; }
  if (action === 'google-disconnect') { if (!confirm('Desconectar o Google Agenda deste computador?')) return; await window.panelApi.google.disconnect(); state.googleStatus = await window.panelApi.google.status(); render(); showToast('Google Agenda desconectado.'); return; }
  if (action === 'save-preferences') {
    const result = await window.panelApi.preferences.update({
      closeToTray: $('#pref-close-tray')?.checked, startWithWindows: $('#pref-startup')?.checked,
      preventSleep: $('#pref-prevent-sleep')?.checked, autoSuspendInactive: $('#pref-auto-suspend')?.checked,
      autoSuspendAfterMinutes: Number($('#pref-idle-suspend-minutes')?.value || 0), restoreSessionsOnLaunch: $('#pref-restore-sessions')?.checked, memoryLimitMb: Number($('#pref-memory-guard')?.value || 0), lockAfterMinutes: Number($('#pref-lock-minutes')?.value || 0)
    });
    if (!result.ok) { showToast(result.reason === 'startup_requires_installed_windows_app' ? 'A inicialização com o Windows só pode ser ativada na versão instalada.' : result.reason === 'invalid_idle_suspend_timeout' ? 'O tempo de suspensão deve estar entre 0 e 1440 minutos.' : 'Não foi possível salvar as preferências.', 'error'); return; }
    state.preferences = { ...state.preferences, ...result.preferences }; render(); showToast('Preferências salvas.'); return;
  }
  if (action === 'save-security-preferences') { try { localStorage.setItem('security-auto-backup', String(Boolean($('#security-auto-backup')?.checked))); localStorage.setItem('security-integrity-check', String(Boolean($('#security-integrity-check')?.checked))); } catch {} showToast('Preferências de segurança salvas neste computador.'); return; }
  if (action === 'verify-storage') { const result = await window.panelApi.status(); showToast(result.secureStorageAvailable && state.vaultCanWrite ? 'Cofre local disponível e gravável.' : 'O cofre local não está disponível para gravação.', result.secureStorageAvailable && state.vaultCanWrite ? '' : 'error'); return; }
  if (action === 'save-layout-preset') { const name = prompt('Nome do layout (ex.: Vendas):'); if (!name?.trim()) return; try { const presets = JSON.parse(localStorage.getItem('layout-presets') || '{}'); presets[name.trim().slice(0,40)] = { ...state.viewLayout, visibleAccountIds: [...state.visibleAccountIds] }; localStorage.setItem('layout-presets', JSON.stringify(presets)); showToast('Layout salvo.'); } catch { showToast('Não foi possível salvar o layout.', 'error'); } return; }
  if (action === 'load-layout-preset') { let name; try { const presets = JSON.parse(localStorage.getItem('layout-presets') || '{}'); name = prompt(`Nome do layout (${Object.keys(presets).join(', ') || 'nenhum salvo'}):`); if (!name || !presets[name]) { if (name) showToast('Layout não encontrado.', 'warn'); return; } const preset = presets[name]; state.viewLayout = { ...state.viewLayout, ...preset }; state.visibleAccountIds = Array.isArray(preset.visibleAccountIds) ? preset.visibleAccountIds : state.visibleAccountIds; await window.panelApi.layout.setVisible(state.visibleAccountIds); await window.panelApi.layout.setLayout(state.viewLayout); render(); showToast('Layout carregado.'); } catch { showToast('Não foi possível carregar o layout.', 'error'); } return; }
  if (action === 'save-update-feed') {
    const result = await window.panelApi.preferences.update({ updateFeed: $('#update-feed')?.value || '' });
    if (!result.ok) { showToast('Informe uma URL HTTPS válida, sem credenciais, query ou fragmento.', 'error'); return; }
    state.preferences = { ...state.preferences, ...result.preferences }; state.updateInfo = { state: 'idle' }; render(); showToast('Feed HTTPS salvo. A assinatura do pacote ainda precisa ser configurada pelo publicador.'); return;
  }
  if (action === 'measure-memory') {
    state.memory = await window.panelApi.memory(); render(); return;
  }
  if (action === 'backup-export') { backupExportDialog(); return; }
  if (action === 'backup-export-confirm') {
    const password = $('#backup-passphrase')?.value || '', confirmation = $('#backup-passphrase-confirm')?.value || '';
    if (password.length < 12 || password.length > 128) { showToast('A frase secreta precisa ter entre 12 e 128 caracteres.', 'error'); return; }
    if (password !== confirmation) { showToast('As frases secretas não coincidem.', 'error'); return; }
    const result = await window.panelApi.backup.export(backupPayload(), password);
    $('#backup-passphrase').value = ''; $('#backup-passphrase-confirm').value = '';
    if (result.ok) { try { localStorage.setItem('last-backup-at', new Date().toISOString()); } catch {} closeDialog(); showToast('Backup cifrado exportado. Guarde a frase secreta separadamente.'); }
    else if (result.reason !== 'cancelled') showToast('Não foi possível exportar o backup.', 'error');
    return;
  }
  if (action === 'backup-restore') { backupRestoreDialog(); return; }
  if (action === 'backup-restore-confirm') {
    const password = $('#restore-passphrase')?.value || '';
    if (password.length < 12 || password.length > 128) { showToast('Informe a frase secreta usada no backup (mínimo 12 caracteres).', 'error'); return; }
    const result = await window.panelApi.backup.restore(password, backupPayload());
    if ($('#restore-passphrase')) $('#restore-passphrase').value = '';
    if (result.ok) {
      applyBackupResult(result); closeDialog(); render();
      showToast(result.cookiesRejected ? `Backup restaurado. ${result.cookiesRejected} cookie(s) fora de *.whatsapp.com foram ignorados. Para voltar, use "Desfazer última restauração" em Configurações.` : 'Backup restaurado. Se alguma sessão não recuperar o login, pareie novamente com QR Code. Para voltar, use "Desfazer última restauração" em Configurações.');
    } else if (result.reason === 'account_limit_conflict') showToast(`A restauração excederia o limite de ${state.maxAccounts} perfis. Remova um perfil e tente novamente.`, 'error');
    else if (result.reason === 'wrong_passphrase') showToast('Frase secreta incorreta ou arquivo alterado. Os dados não foram restaurados.', 'error');
    else if (result.reason === 'snapshot_failed') showToast('Não foi possível salvar o snapshot de segurança; a restauração foi abortada e nada foi alterado.', 'error');
    else if (result.reason !== 'cancelled') showToast('Arquivo de backup inválido ou não pôde ser lido.', 'error');
    return;
  }
  if (action === 'backup-undo') {
    const status = await window.panelApi.backup.snapshotStatus();
    if (!status?.hasSnapshot) { showToast('Nenhuma restauração para desfazer.', 'warn'); return; }
    openDialog(`<h2>Desfazer última restauração</h2><p>Volta o painel ao estado anterior à última restauração (snapshot de ${when(status.createdAt)}). Digite a mesma frase secreta usada na restauração.</p>
      <div class="field"><label for="undo-passphrase">Frase secreta</label><input id="undo-passphrase" type="password" minlength="12" maxlength="128" autocomplete="current-password"></div>
      <div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancelar</button><button class="btn btn-primary" data-action="backup-undo-confirm">Desfazer restauração</button></div>`);
    $('#undo-passphrase').focus();
    return;
  }
  if (action === 'backup-undo-confirm') {
    const password = $('#undo-passphrase')?.value || '';
    if (password.length < 12 || password.length > 128) { showToast('Informe a frase secreta usada na restauração (mínimo 12 caracteres).', 'error'); return; }
    const result = await window.panelApi.backup.undoRestore(password);
    if ($('#undo-passphrase')) $('#undo-passphrase').value = '';
    if (result.ok) { applyBackupResult(result); closeDialog(); render(); showToast('Restauração desfeita. O painel voltou ao estado anterior.'); }
    else if (result.reason === 'no_snapshot') showToast('Nenhuma restauração para desfazer.', 'error');
    else if (result.reason === 'wrong_passphrase') showToast('Frase secreta incorreta ou snapshot alterado.', 'error');
    else showToast('Não foi possível desfazer a restauração.', 'error');
    return;
  }
  if (action === 'check-updates') {
    state.updateInfo = { state: 'checking' }; render();
    const result = await window.panelApi.updates.check();
    if (!result.ok) { state.updateInfo = { state: 'error', message: result.reason }; render(); }
    return;
  }
  if (action === 'download-update') { const result = await window.panelApi.updates.download(); if (!result.ok) showToast(`Não foi possível baixar a atualização: ${result.reason}`, 'error'); return; }
  if (action === 'install-update') { await window.panelApi.updates.install(); return; }
  if (action === 'toggle-connected') {
    const account = state.accounts.find((item) => item.id === button.dataset.id); if (!account) return;
    await window.panelApi.accounts.markConnected(account.id, !account.connected);
    state.accounts = await window.panelApi.accounts.list(); addActivity(account.connected ? 'Confirmação manual de login removida' : 'Login confirmado manualmente', account.label); render(); showToast(account.connected ? 'Confirmação manual removida.' : 'Login marcado como confirmado por você.'); return;
  }
  if (action === 'remove-account') {
    const account = state.accounts.find((item) => item.id === button.dataset.id);
    if (!account || !(await confirmDanger('Remover perfil e sessão', `“${account.label}” e todos os dados locais da sessão serão apagados. Esta ação não pode ser desfeita.`, 'Apagar perfil'))) return;
    button.disabled = true;
    let removal;
    try { removal = await window.panelApi.accounts.remove(account.id); }
    catch { button.disabled = false; showToast('O painel não conseguiu concluir a remoção. Feche e reabra o app e tente novamente.', 'error'); return; }
    if (!removal?.ok) {
      button.disabled = false;
      if (removal?.reason === 'account_not_found') {
        state.accounts = await window.panelApi.accounts.list(); render();
        showToast('Esse perfil já não existe; a lista foi atualizada.', 'warn');
      } else {
        const message = removal?.reason === 'cleanup_failed'
          ? 'Não foi possível apagar os dados locais da sessão. O perfil foi mantido para você tentar novamente.'
          : removal?.reason === 'removal_in_progress'
            ? 'A remoção desse perfil já está em andamento. Aguarde alguns segundos e atualize a tela.'
            : 'Não foi possível atualizar o cadastro do perfil. Reinicie o app e tente novamente.';
        showToast(message, 'error');
      }
      return;
    }
    state.accounts = Array.isArray(removal.accounts) ? removal.accounts : await window.panelApi.accounts.list();
    delete state.sessionStatuses[account.id]; delete state.unreadCounts[account.id];
    const selectedRemoved = state.selectedAccountId === account.id;
    if (selectedRemoved) state.selectedAccountId = state.accounts[0]?.id || '';
    addActivity('Perfil removido e sessão local apagada', account.label);
    if (selectedRemoved && state.page === 'workspace') go('accounts'); else render();
    showToast('Perfil e dados locais removidos.'); return;
  }
});

$('#quick-session-switch').addEventListener('change', async (event) => {
  if (event.target.value) await openEmbeddedSession(event.target.value);
});
document.addEventListener('input', (event) => {
  if (event.target.id !== 'response-search') return;
  state.responseSearch = event.target.value;
  renderResponseItems();
});
document.addEventListener('change', (event) => {
  if (event.target.id !== 'response-profile-filter') return;
  state.responseProfileFilter = event.target.value || 'all';
  renderResponseItems();
});
document.addEventListener('keydown', (event) => {
  if (event.target?.id === 'chat-search-input' && event.key === 'Enter') {
    event.preventDefault();
    state.chatSearchQuery = event.target.value || '';
    void runChatSearch();
    return;
  }
  if (event.target?.id === 'crm-search-input' && event.key === 'Enter') {
    event.preventDefault();
    void runCrmSearch(event.target.value || '');
    return;
  }
  // Dentro do diálogo de respostas rápidas, 1-4 insere o template.
  if (/^[1-8]$/.test(event.key) && document.querySelector('.quick-reply-list') && !(event.target instanceof Element && event.target.closest('input, textarea, select'))) {
    const item = window.chatTools?.listTemplates().find((template) => template.atalho === event.key);
    if (item) { event.preventDefault(); void insertQuickReply(item.id); }
  }
});
window.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && ['f', 'r'].includes(event.key.toLowerCase())) {
    event.preventDefault();
    if (event.key.toLowerCase() === 'f') { go('global-search'); $('#chat-search-input')?.focus(); }
    else quickRepliesDialog();
    return;
  }
  if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || !/^[1-8]$/.test(event.key)) return;
  if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
  const account = state.accounts[Number(event.key) - 1];
  if (!account) return;
  event.preventDefault();
  void openEmbeddedSession(account.id);
});
window.panelApi.onPanelShortcut?.(({ key, accountId } = {}) => {
  if (key === 'f') { go('global-search'); $('#chat-search-input')?.focus(); }
  else if (key === 'r') quickRepliesDialog(accountId || '');
});
window.panelApi.onGlobalShortcut?.(({ key } = {}) => {
  if (key === 'k') { go('global-search'); return; }
  if (!/^[1-8]$/.test(String(key))) return;
  const account = state.accounts[Number(key) - 1];
  if (account) void openEmbeddedSession(account.id);
});

async function applyLayoutFromControls() {
  const width = Number($('#view-width').value), height = Number($('#view-height').value);
  state.viewLayout = { ...state.viewLayout, width, height };
  const result = await window.panelApi.layout.setLayout(state.viewLayout);
  if (result?.layout) state.viewLayout = result.layout;
  renderWorkspaceTools();
}
$('#view-width').addEventListener('input', applyLayoutFromControls);
$('#view-height').addEventListener('input', applyLayoutFromControls);
$('#view-width').addEventListener('change', () => window.panelApi.layout.save());
$('#view-height').addEventListener('change', () => window.panelApi.layout.save());
$('#view-zoom').addEventListener('input', async (event) => {
  if (!state.selectedAccountId) return;
  const result = await window.panelApi.layout.setZoom(state.selectedAccountId, Number(event.target.value) / 100);
  if (result?.layout) state.viewLayout = result.layout;
  $('#zoom-value').textContent = `${event.target.value}%`;
});
$('#view-zoom').addEventListener('change', () => window.panelApi.layout.save());
const positionPad = $('#position-pad');
let draggingPosition = false;
function moveViewportMarker(event) {
  const rect = positionPad.getBoundingClientRect();
  state.viewLayout.x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  state.viewLayout.y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
  $('#position-marker').style.left = `${state.viewLayout.x * 100}%`; $('#position-marker').style.top = `${state.viewLayout.y * 100}%`;
  window.panelApi.layout.setLayout(state.viewLayout).then((result) => { if (result?.layout) state.viewLayout = result.layout; });
}
positionPad.addEventListener('pointerdown', (event) => {
  if (state.viewLayout.mode === 'desktop' || !event.target.closest('#position-marker')) return;
  draggingPosition = true; positionPad.setPointerCapture(event.pointerId); moveViewportMarker(event);
});
positionPad.addEventListener('pointermove', (event) => { if (draggingPosition) moveViewportMarker(event); });
positionPad.addEventListener('pointerup', async () => { if (!draggingPosition) return; draggingPosition = false; await window.panelApi.layout.save(); });

async function syncGoogleItem(item, kind, operation = 'upsert') {
  if (!item || !state.googleStatus?.connected) return item;
  try {
    const result = await window.panelApi.google.sync(item, kind, operation);
    if (result?.googleEventId && item.googleEventId !== result.googleEventId) item.googleEventId = result.googleEventId;
    if (result?.reason === 'google_unauthorized') { state.googleStatus = await window.panelApi.google.status(); showToast('Google Agenda: sua conta foi desconectada. Reconecte nas Configurações.', 'error'); }
    else if (result?.ok === false && !result?.queued) showToast('Não foi possível sincronizar com o Google Agenda.', 'warn');
  } catch { showToast('Google Agenda indisponível; o item foi salvo localmente.', 'warn'); }
  return item;
}

async function pullGoogleChanges() {
  if (!state.googleStatus?.connected || !window.panelApi.google.pull) return;
  try {
    const changes = await window.panelApi.google.pull();
    // pull() devolve erro estruturado {ok:false, reason} em vez de lançar:
    // 401 pede reautenticação, rate limit/5xx pedem nova tentativa depois.
    if (!Array.isArray(changes)) {
      if (changes?.reason === 'google_unauthorized') { state.googleStatus = await window.panelApi.google.status(); showToast('Google Agenda: sua conta foi desconectada. Reconecte nas Configurações.', 'error'); }
      else if (changes?.reason) showToast('Não foi possível atualizar o Google Agenda agora; tento de novo no próximo ciclo.', 'warn');
      return;
    }
    let changed = false;
    for (const item of changes || []) {
      const list = item.kind === 'agenda' ? (window.productivityTools?.getAgenda?.() || []) : state.reminders;
      const local = list.find(x => x.id === item.id); if (!local) continue;
      local.googleEventId = item.googleEventId;
      if (item.status === 'cancelled') { local.status = item.kind === 'agenda' ? 'cancelled' : local.status; local.completed = item.kind === 'reminder' ? true : local.completed; changed = true; continue; }
      if (item.title && local.title !== item.title) { local.title = item.title; changed = true; }
      const remoteAt = item.at ? new Date(item.at).toISOString() : local.at;
      if (remoteAt && local.at !== remoteAt) { local.at = remoteAt; changed = true; }
      for (const key of ['priority', 'type', 'leadId', 'accountId', 'note']) if (item[key] && local[key] !== item[key]) { local[key] = item[key]; changed = true; }
      if (item.description && local.description !== item.description && item.kind === 'agenda') { local.description = item.description; changed = true; }
    }
    await window.panelApi.google.flush?.();
    if (changed) { await window.panelApi.vault.save({ activity: state.activity, responses: state.responses, reminders: state.reminders, agenda: window.productivityTools?.getAgenda?.() || state.agenda, notifications: state.notifications, diagnostics: state.diagnostics }); if (state.page === 'reminders') render(); }
    state.googleStatus = await window.panelApi.google.status();
  } catch {}
}
function clearSensitiveState() {
  // Fase 3 (A-02): ao engajar o bloqueio, nenhum dado sensível fica em memória
  // nem no DOM. O desbloqueio recarrega tudo via loadSensitiveData().
  state.accounts = []; state.responses = []; state.reminders = []; state.agenda = [];
  state.notifications = []; state.diagnostics = []; state.activity = [];
  state.sessionStatuses = {}; state.messageStats = {}; state.unreadCounts = {};
  state.selectedAccountId = ''; state.visibleAccountIds = [];
  // Aba CRM: ficha/busca/contexto são dado de cliente — saem junto no bloqueio.
  state.crmPanel = { query: '', searching: false, results: null, ficha: null, fichaLoading: false, busy: false, context: null, drafts: { status: '', motivo: '', nota: '', tarefaTitulo: '', tarefaData: '', cadNome: '', cadTelefone: '', cadCidade: '', cadCampanha: '' } };
  content.innerHTML = '';
  renderSessionNav();
}
function showAppLock() {
  appLocked = true;
  clearSensitiveState();
  void window.panelApi.lock.engage?.();
  // Backdrop opaco (Fase 3, A-02): nada do conteúdo atrás do diálogo fica visível.
  dialog.classList.add('app-lock-dialog');
  if (dialog.open) closeDialog();
  openDialog(`<h2>Painel bloqueado</h2><p>Informe a senha para continuar.</p><div class="field"><label for="unlock-password">Senha</label><input id="unlock-password" type="password" autocomplete="current-password"></div><div class="dialog-actions"><button class="btn btn-primary" data-action="unlock-app">Desbloquear</button></div>`);
  $('#unlock-password')?.focus();
}
function resetLockTimer() { if (!appLockStatus.configured || !state.preferences.lockAfterMinutes) return; clearTimeout(lockIdleTimer); lockIdleTimer = setTimeout(() => { if (!appLocked) showAppLock(); }, state.preferences.lockAfterMinutes * 60000); }
async function completeUnlock() {
  // Chamado após verify() com sucesso: o main já liberou o gate IPC.
  appLocked = false;
  dialog.classList.remove('app-lock-dialog');
  await loadSensitiveData();
}
async function checkDueReminders() {
  const now = Date.now();
  const due = state.reminders.filter((item) => !item.completed && !item.paused && !item.notifiedAt && Date.parse(item.at) <= now);
  if (!due.length) return;
  for (const item of due) {
    item.notifiedAt = new Date().toISOString();
    await window.panelApi.reminders.notify(item.id);
    state.activity.unshift({ id: uid(), title: 'Lembrete alertado', detail: item.title, at: new Date().toISOString() });
  }
  state.activity = state.activity.slice(0, 300);
  await persistActivity();
  if (state.page === 'reminders') render();
}
async function loadSensitiveData() {
  // Fase 3 (A-02): só roda com o painel desbloqueado. É recarregável: o
  // bloqueio por senha ou por ociosidade limpa o estado e o desbloqueio volta aqui.
  const [accounts, statuses, vault, appStatus, preferences, unreadCounts, messageStats, mediaSystemStatus, googleStatus, crmStatus] = await Promise.all([
    window.panelApi.accounts.list(), window.panelApi.accounts.statuses(), window.panelApi.vault.load(), window.panelApi.status(),
    window.panelApi.preferences.load(), window.panelApi.accounts.unread(), window.panelApi.accounts.metrics(), window.panelApi.media.systemStatus(), window.panelApi.google.status(), window.panelApi.crm.status().catch(() => null)
  ]);
  appLockStatus = await window.panelApi.lock.status(); state.googleStatus = googleStatus || state.googleStatus; if (crmStatus) state.crmStatus = crmStatus; void loadBatchGuard(); state.accounts = accounts; state.selectedAccountId = accounts[0]?.id || ''; state.visibleAccountIds = state.selectedAccountId ? [state.selectedAccountId] : [];
  state.sessionStatuses = statuses || {}; state.unreadCounts = unreadCounts || {}; state.messageStats = messageStats || {};
  state.mediaSystemStatus = mediaSystemStatus || state.mediaSystemStatus;
  state.maxAccounts = Number(appStatus.maxAccounts) || 32;
  const savedResponses = Array.isArray(vault.value?.responses) ? vault.value.responses : [];
  const legacyResponses = loadResponses();
  state.responses = savedResponses.length || !legacyResponses.length ? savedResponses : legacyResponses;
  const seededWelcome = ensureWelcomeResponse();
  state.reminders = Array.isArray(vault.value?.reminders) ? vault.value.reminders : []; state.agenda = Array.isArray(vault.value?.agenda) ? vault.value.agenda : []; state.notifications = Array.isArray(vault.value?.notifications) ? vault.value.notifications : []; state.diagnostics = Array.isArray(vault.value?.diagnostics) ? vault.value.diagnostics : [];
  state.preferences = { ...state.preferences, ...preferences };
  const versionLabel = document.getElementById('app-version');
  if (versionLabel && appStatus.version) versionLabel.textContent = `Painel local · ${appStatus.version}`;
  const hasManualTheme = Boolean(readUiPreference('panel-theme', ''));
  if (!hasManualTheme) state.theme = appStatus.systemTheme === 'dark' ? 'dark' : 'light';
  applyTheme(state.theme, false); if (!hasManualTheme) window.panelApi.theme?.set('system');
  state.viewLayout = appStatus.viewLayout || state.viewLayout; state.viewLayout.zoomByAccount = state.viewLayout.zoomByAccount || {}; state.visibleAccountIds = state.selectedAccountId ? [state.selectedAccountId] : [];
  state.activity = Array.isArray(vault.value?.activity) ? vault.value.activity : [];
  state.systemTheme = appStatus.systemTheme || 'light';
  if (!toolsInitialized) { window.callRecorder?.init?.({ state, esc, showToast, openDialog, closeDialog, confirmDanger, heading, render }); window.proposalCalc?.init?.({ state, esc, showToast, heading, render }); window.salesTools?.init?.(state, vault.value || {}); window.productivityTools?.init?.(state, vault.value || {}); toolsInitialized = true; }
  else { window.salesTools?.replaceData?.(vault.value?.leads, vault.value?.notes); window.productivityTools?.replaceData?.({ agenda: state.agenda, notifications: state.notifications, diagnostics: state.diagnostics }); }
  state.secureStorageAvailable = Boolean(vault.secureStorageAvailable && appStatus.secureStorageAvailable);
  state.vaultCanWrite = Boolean(vault.canWrite && state.secureStorageAvailable);
  state.vaultState = vault.state || 'unavailable';
  if (savedResponses.length || !legacyResponses.length) { try { localStorage.removeItem('approved-response-library'); } catch {} }
  else if (state.vaultCanWrite) void persistResponses().then((saved) => { if (saved) { try { localStorage.removeItem('approved-response-library'); } catch {} } });
  if (seededWelcome && state.vaultCanWrite) void persistResponses();
  applyShellLayout();
  if (state.vaultState === 'corrupt') showToast('Não consegui descriptografar o cofre; gravações bloqueadas para preservar os dados existentes.', 'error');
  else if (!state.secureStorageAvailable) showToast('Cofre cifrado indisponível: respostas, lembretes e histórico não poderão ser salvos.', 'warn');
  render();
  showFirstUseDisclaimer();
  rendererReady = true;
  pendingReminderOpens.splice(0).forEach(receiveReminderOpen);
  pendingConversationRequests.splice(0).forEach(receiveConversationRequest);
  pendingReminderCommands.splice(0).forEach(receiveReminderCommand);
  resetLockTimer();
  void window.panelApi.accounts.restoreSaved().then(async () => {
    if (appLocked) return;
    state.unreadCounts = await window.panelApi.accounts.unread();
    renderSessionNav();
    if (['accounts', 'overview'].includes(state.page)) scheduleRender(150);
  }).catch(() => showToast('Não foi possível restaurar algumas sessões em segundo plano.', 'warn'));
  void checkDueReminders();
  if (!googlePollTimer) { googlePollTimer = setInterval(() => { if (!document.hidden && !appLocked) void pullGoogleChanges(); }, 30000); googlePollTimer.unref?.(); }
  if (!reminderPollTimer) { reminderPollTimer = setInterval(() => { if (!document.hidden && !appLocked) void checkDueReminders(); }, 20000); reminderPollTimer.unref?.(); }
}
async function init() {
  const hasManualTheme = Boolean(readUiPreference('panel-theme', ''));
  state.theme = readUiPreference('panel-theme', '') || 'light';
  state.accentColor = normalizeAccentColor(readUiPreference('panel-accent-color', '#1c8278'));
  state.accentIntensity = Math.max(50, Math.min(140, Number(readUiPreference('panel-accent-intensity', '100')) || 100));
  state.workspaceCollapsed = readUiPreference('workspace-collapsed', 'false') === 'true';
  state.workspaceToolsCollapsed = readUiPreference('workspace-tools-collapsed', 'false') === 'true';
  state.sidebarCollapsed = false;
  state.topbarCollapsed = false;
  try { state.dashboardHidden = JSON.parse(localStorage.getItem('dashboard-hidden') || '[]'); } catch { state.dashboardHidden = []; }
  try { onboardingDismissed = localStorage.getItem('onboarding-dismissed') === 'true'; } catch {}
  state.quickLinks = loadQuickLinks();
  state.quickLinkGroups = loadQuickLinkGroups();
  applyTheme(state.theme, hasManualTheme); applyAccent(state.accentColor, state.accentIntensity, false); if (!hasManualTheme) window.panelApi.theme?.set('system'); applyShellLayout();
  // Assinaturas de eventos (uma única vez): enquanto bloqueado, nenhum evento
  // do main popula o estado do renderer (Fase 3, A-02).
  window.panelApi.onExtensionLoadError((payload) => { if (appLocked) return; showToast(`A extensão “${payload.name}” não carregou nesta sessão.`, 'warn'); });
  window.panelApi.onSessionMetrics((payload) => { if (appLocked || !payload?.accountId) return; state.messageStats[payload.accountId] = payload.messageStats || {}; if (['overview','accounts','health','commercial-dashboard'].includes(state.page)) scheduleRender(150); });
  window.panelApi.onSessionStatus((payload) => {
    if (appLocked) return;
    const previousState = state.sessionStatuses[payload.accountId]?.state;
    state.sessionStatuses[payload.accountId] = payload;
    renderSessionNav();
    if (previousState !== payload.state && ['accounts', 'overview'].includes(state.page)) scheduleRender(150);
    if (payload.alert) {
      const detail = `${accountName(payload.accountId)}: ${payload.detail}`;
      showToast(detail, payload.state === 'error' ? 'error' : 'warn');
      addActivity(payload.state === 'qr' ? 'QR disponível para conectar' : 'Alerta de sessão', detail);
    }
  });
  window.panelApi.onSessionAlertOpen((accountId) => { if (appLocked) return; if (state.accounts.some((account) => account.id === accountId)) void openEmbeddedSession(accountId); });
  window.panelApi.onUnreadCount((payload) => {
    if (appLocked) return;
    state.unreadCounts[payload.accountId] = payload.count;
    renderSessionNav();
    if (['accounts', 'overview'].includes(state.page)) scheduleRender(150);
  });
  window.panelApi.onUnreadOpen((accountId) => { if (appLocked) return; if (state.accounts.some((account) => account.id === accountId)) void openEmbeddedSession(accountId); });
  window.panelApi.onWhatsAppNotification((payload) => { if (appLocked) return; window.productivityTools?.addWhatsAppNotification?.(payload); });
  // Aba CRM: conversa aberta/mensagem nova observada pelo main (somente
  // leitura) casa o telefone legível com a ficha; bloqueado, nada popula.
  window.panelApi.onCrmConversationContext?.((payload) => { if (appLocked) return; void matchCrmContext(payload || {}); });
  document.addEventListener('change', (event) => {
    if (event.target?.id === 'crm-doc-kind') {
      captureCrmDrafts();
      state.crmPanel.docKind = event.target.value || 'pf';
      state.crmPanel.docReceived = [];
      render();
    }
    if (event.target?.dataset?.crmDocCheck) {
      state.crmPanel.docReceived = [...document.querySelectorAll('[data-crm-doc-check]:checked')].map((node) => node.dataset.crmDocCheck);
    }
  });
  window.panelApi.onSessionError((payload) => { if (appLocked) return; const account = accountName(payload?.accountId); state.diagnostics.unshift({ id: uid(), type: 'session-error', accountId: payload?.accountId || '', title: 'Erro de sessão WhatsApp', detail: payload?.exhausted ? 'Recuperação automática esgotada' : 'Recuperação automática iniciada', at: new Date().toISOString() }); state.diagnostics = state.diagnostics.slice(0, 50); void window.panelApi.vault.save({ diagnostics: state.diagnostics }); showToast(payload.exhausted ? `${account}: recuperação automática esgotada.` : `${account}: recuperação automática iniciada.`, 'warn'); });
  window.panelApi.onUpdateEvent((payload) => { if (appLocked) return; state.updateInfo = { ...payload }; if (state.page === 'settings') render(); });
  window.panelApi.onLayoutUpdated?.((payload) => { if (appLocked || !payload?.layout) return; state.viewLayout = { ...state.viewLayout, ...payload.layout }; renderSessionNav(); renderWorkspaceTools(); });
  window.panelApi.onMemoryGuard?.((payload) => { if (appLocked) return; showToast(`Memória acima do limite (${payload.limitMb} MB); ${payload.suspended} sessão(ões) inativa(s) foram suspensa(s).`, 'warn'); });
  window.panelApi.onSystemTheme?.((theme) => { state.systemTheme = theme; if (!readUiPreference('panel-theme', '')) { state.theme = theme; applyTheme(theme, false); } });
  ['pointerdown', 'keydown', 'mousemove'].forEach(type => document.addEventListener(type, resetLockTimer, { passive: true }));
  // Fase 3 (A-02): o bloqueio é checado ANTES de qualquer carga sensível.
  appLockStatus = await window.panelApi.lock.status();
  if (appLockStatus.configured) {
    appLocked = true;
    await window.panelApi.lock.engage?.();
    showAppLock();
    return;
  }
  await loadSensitiveData();
}
function receiveReminderOpen(payload){
  if(appLocked)return;
  if(!rendererReady){pendingReminderOpens.push(payload);return;}
  if(payload?.mode==='edit'&&payload?.id){go('reminders');const item=state.reminders.find(reminder=>reminder.id===payload.id);if(item)reminderDialog(item);return;}
  if(payload?.accountId&&state.accounts.some(account=>account.id===payload.accountId))void openEmbeddedSession(payload.accountId);
  else go('reminders');
}
function receiveReminderCommand(payload){
  if(appLocked)return;
  if(!rendererReady){pendingReminderCommands.push(payload);return;}
  if(!payload?.id||!payload?.action)return;
  if(payload.action==='edit-reminder'){go('reminders');const item=state.reminders.find(reminder=>reminder.id===payload.id);if(item)reminderDialog(item);return;}
  const button=document.createElement('button');button.dataset.id=payload.id;
  void handleAction(payload.action,button);
}
window.panelApi.onReminderOpen(receiveReminderOpen);
window.panelApi.onOpenConversationRequest?.(receiveConversationRequest);
window.panelApi.onReminderCommand(receiveReminderCommand);

init().catch(() => showToast('Falha ao inicializar o painel local.', 'error'));
