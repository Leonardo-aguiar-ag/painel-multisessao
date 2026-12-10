'use strict';
// Formato v2 de backup (Fase 4: A-04, A-05, M-02, M-03).
//
// Módulo PURO (sem Electron): pode ser exigido pelos testes sem o app.
// Contém todas as funções de limpeza/validação do backup, incluindo as que
// antes viviam em `src/main.js` (cleanBackup* / cleanProductivityItems),
// para que a restauração possa validar TUDO antes de escrever qualquer
// coisa (atomicidade) e para que o formato seja testável sem o Electron.
//
// Resumo do formato v2 (envelope continua AES-256-GCM + scrypt, ver
// `src/backup-worker.js`; o envelope v2 cifra o dado v2, e a leitura
// aceita envelopes v1 e dados v1):
// - `version: 2`, `format: 'painel-multisessao-backup-data'`.
// - Contas com o registro completo (tags, hiddenInSidebar, mediaSettings,
//   messageStats e extensões como metadados id+nome — SEM o caminho do
//   arquivo, que é local da máquina; os arquivos de extensão NÃO entram
//   no backup e, numa máquina diferente, não são recarregados).
// - `contacts`/`campaigns`/`webhookUrl` (antes órfãos no cofre) passam a
//   ser exportados e restaurados.
// - Links Rápidos/grupos, regras de automação, atalhos, `dashboardHidden`,
//   presets de layout, preferências (`preferences.json`) e layout
//   (`layout.json`) passam a fazer parte do backup.
// - `sessionStorage[].indexedDb` passa a conter o CONTEÚDO real (stores e
//   registros, com limites) em vez de só `{name, version}`; a restauração
//   aplica os registros nos stores que já existem (best-effort, com
//   contagem de aplicados/ignorados).
// - Cookies só são restaurados para domínios `whatsapp.com` /
//   `*.whatsapp.com` (allowlist, M-03); os demais são rejeitados e
//   contados, nunca gravados.
// - Seções ausentes no arquivo decifrado significam "preservar o estado
//   atual" (null), nunca "apagar". Só `accounts` é obrigatório.
const crypto = require('node:crypto');

const BACKUP_DATA_FORMAT = 'painel-multisessao-backup-data';
const BACKUP_ENVELOPE_FORMAT = 'painel-multisessao-backup-encrypted';
const BACKUP_VERSION = 2;
const BACKUP_MIN_READABLE_VERSION = 1;
const BACKUP_MAX_ENCRYPTED_BYTES = 5 * 1024 * 1024;
const BACKUP_SNAPSHOT_FILE = 'restore-snapshot.json';
const UUID_RE = /^[a-f0-9-]{36}$/i;

const INDEXEDDB_LIMITS = {
  maxDatabases: 20,
  maxStores: 50,
  maxRecordsPerStore: 500,
  maxRecordBytes: 100 * 1024,
  maxBytesPerAccount: 1024 * 1024
};

// ---------------------------------------------------------------------------
// Limpadores do cofre (movidos de `src/main.js`, sem alteração de regra).
// ---------------------------------------------------------------------------
function cleanBackupResponses(input) {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 200).filter((item) => item && typeof item === 'object').map((item) => ({
    id: String(item.id || crypto.randomUUID()).slice(0, 80), title: String(item.title || '').slice(0, 100),
    category: String(item.category || 'Geral').slice(0, 40), body: String(item.body || '').slice(0, 4000),
    approved: Boolean(item.approved), accountId: typeof item.accountId === 'string' ? item.accountId.slice(0, 80) : '', updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt.slice(0, 40) : new Date().toISOString()
  })).filter((item) => item.title && item.body);
}
function cleanBackupReminders(input) {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 500).filter((item) => item && typeof item === 'object').map((item) => ({
    id: String(item.id || crypto.randomUUID()).slice(0, 80), title: String(item.title || '').slice(0, 120),
    type: ['follow-up', 'ligacao', 'retorno', 'cotacao', 'proposta', 'documentacao', 'tarefa'].includes(item.type) ? item.type : 'retorno',
    priority: ['baixa', 'normal', 'alta', 'urgente'].includes(item.priority) ? item.priority : 'normal',
    note: String(item.note || '').slice(0, 500), at: String(item.at || '').slice(0, 40),
    accountId: typeof item.accountId === 'string' ? item.accountId.slice(0, 80) : '',
    completed: Boolean(item.completed), completedAt: typeof item.completedAt === 'string' ? item.completedAt.slice(0, 40) : null, paused: Boolean(item.paused),
    remainingMs: Number.isFinite(item.remainingMs) ? Math.max(0, Math.min(item.remainingMs, 3155760000000)) : null,
    notifiedAt: typeof item.notifiedAt === 'string' ? item.notifiedAt.slice(0, 40) : null
  })).filter((item) => item.title && Number.isFinite(Date.parse(item.at)));
}
function cleanBackupActivity(input) {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 500).filter((item) => item && typeof item === 'object').map((item) => ({
    id: String(item.id || crypto.randomUUID()).slice(0, 80), title: String(item.title || '').slice(0, 120),
    detail: String(item.detail || '').slice(0, 500), at: String(item.at || '').slice(0, 40)
  })).filter((item) => item.title);
}
function cleanBackupLeads(input) {
  if (!Array.isArray(input)) return [];
  const checklistKeys = ['rg', 'cpf', 'addressProof', 'cnpjMei', 'dependents', 'healthProcess'];
  return input.slice(0, 500).filter((item) => item && typeof item === 'object').map((item) => ({
    id: String(item.id || crypto.randomUUID()).slice(0, 80), name: String(item.name || '').trim().slice(0, 120),
    phone: String(item.phone || '').trim().slice(0, 40), email: String(item.email || '').trim().slice(0, 160),
    cpf: String(item.cpf || '').trim().slice(0, 20), cnpj: String(item.cnpj || '').trim().slice(0, 20),
    company: String(item.company || '').trim().slice(0, 140), cep: String(item.cep || '').trim().slice(0, 12),
    street: String(item.street || '').trim().slice(0, 180), number: String(item.number || '').trim().slice(0, 30),
    complement: String(item.complement || '').trim().slice(0, 100), neighborhood: String(item.neighborhood || '').trim().slice(0, 100),
    city: String(item.city || '').trim().slice(0, 100), state: String(item.state || '').trim().slice(0, 2).toUpperCase(),
    stage: ['Novo', 'Em contato', 'Em negociação', 'Aguardando documentos', 'Concluído', 'Sem interesse'].includes(item.stage) ? item.stage : 'Novo',
    notes: String(item.notes || '').trim().slice(0, 1500),
    checklist: Object.fromEntries(checklistKeys.map((key) => [key, Boolean(item.checklist?.[key])])),
    calls: Array.isArray(item.calls) ? item.calls.slice(-100).map((call) => ({
      id: String(call.id || crypto.randomUUID()).slice(0, 80), at: String(call.at || '').slice(0, 40),
      durationMinutes: Math.max(0, Math.min(1440, Number(call.durationMinutes) || 0)),
      result: String(call.result || '').slice(0, 60), nextAction: String(call.nextAction || '').slice(0, 300), note: String(call.note || '').slice(0, 500)
    })) : [],
    createdAt: String(item.createdAt || new Date().toISOString()).slice(0, 40), updatedAt: String(item.updatedAt || new Date().toISOString()).slice(0, 40)
  })).filter((item) => item.name);
}
function cleanProductivityItems(input, limit = 500) {
  if (!Array.isArray(input)) return [];
  return input.slice(0, limit).filter((item) => item && typeof item === 'object').map((item) => {
    const out = {};
    for (const [key, value] of Object.entries(item).slice(0, 24)) {
      if (typeof value === 'string') out[key] = value.slice(0, 600);
      else if (typeof value === 'number' || typeof value === 'boolean' || value === null) out[key] = value;
    }
    return out;
  });
}
function cleanBackupNotes(input) {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 100).filter((item) => item && typeof item === 'object').map((item) => ({
    id: String(item.id || crypto.randomUUID()).slice(0, 80), title: String(item.title || '').trim().slice(0, 120),
    body: String(item.body || '').slice(0, 10000), color: ['yellow', 'pink', 'blue', 'green'].includes(item.color) ? item.color : 'yellow',
    updatedAt: String(item.updatedAt || new Date().toISOString()).slice(0, 40)
  })).filter((item) => item.title);
}

// ---------------------------------------------------------------------------
// Limpadores genéricos do formato v2.
// ---------------------------------------------------------------------------
function cleanStringList(input, maxItems, maxLength) {
  if (!Array.isArray(input)) return [];
  return [...new Set(input.map((item) => String(item || '').trim().slice(0, maxLength)).filter(Boolean))].slice(0, maxItems);
}
function cleanMediaSettings(value = {}) {
  value = value && typeof value === 'object' ? value : {};
  return {
    microphone: value.microphone === true,
    camera: value.camera === true,
    allowSpeakerSelection: value.allowSpeakerSelection === true,
    audioOutputEnabled: value.audioOutputEnabled !== false
  };
}
function cleanMessageStats(value) {
  if (!value || typeof value !== 'object') return { received: 0, sent: 0, observedAt: null, source: 'DOM do WhatsApp Web observado' };
  return {
    received: Math.max(0, Math.min(10000000, Math.floor(Number(value.received) || 0))),
    sent: Math.max(0, Math.min(10000000, Math.floor(Number(value.sent) || 0))),
    observedAt: typeof value.observedAt === 'string' ? value.observedAt.slice(0, 40) : null,
    source: typeof value.source === 'string' ? value.source.slice(0, 120) : 'DOM do WhatsApp Web observado'
  };
}
function cleanProxy(value) {
  const raw = typeof value === 'string' ? value.trim() : typeof value?.url === 'string' ? value.url.trim() : '';
  if (!raw) return { url: '' };
  try {
    const parsed = new URL(raw);
    if (!['http:', 'https:', 'socks4:', 'socks5:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) return { url: '' };
    return { url: `${parsed.protocol}//${parsed.host}` };
  } catch { return { url: '' }; }
}

// ---------------------------------------------------------------------------
// Cookies (M-03): allowlist de domínios.
// ---------------------------------------------------------------------------
// Só domínios do WhatsApp Web podem receber cookies restaurados. Um backup
// adulterado (com a frase conhecida) não pode plantar cookies de domínios
// arbitrários na partição da conta. A checagem é por sufixo exato após
// remover o ponto inicial: `whatsapp.com.evil.com` NÃO casa.
function isAllowedBackupCookieDomain(domain) {
  if (typeof domain !== 'string') return false;
  const host = domain.replace(/^\./, '').toLowerCase();
  return host === 'whatsapp.com' || host.endsWith('.whatsapp.com');
}
function cleanCookieGroups(entries) {
  const groups = [];
  let rejected = 0;
  if (!Array.isArray(entries)) return { groups, rejected };
  for (const group of entries.slice(0, 32)) {
    if (!group || typeof group !== 'object' || !UUID_RE.test(String(group.accountId || '')) || !Array.isArray(group.cookies)) continue;
    const cookies = [];
    for (const cookie of group.cookies.slice(0, 80)) {
      if (!cookie || typeof cookie !== 'object') { rejected++; continue; }
      const name = String(cookie.name || '').slice(0, 180);
      if (!name || typeof cookie.value !== 'string' || !isAllowedBackupCookieDomain(cookie.domain)) { rejected++; continue; }
      cookies.push({
        name,
        value: cookie.value.slice(0, 4096),
        domain: String(cookie.domain).slice(0, 253),
        path: typeof cookie.path === 'string' ? cookie.path.slice(0, 200) || '/' : '/',
 secure: cookie.secure !== false,
        httpOnly: Boolean(cookie.httpOnly),
        expirationDate: Number.isFinite(cookie.expirationDate) ? cookie.expirationDate : undefined,
        sameSite: ['unspecified', 'no_restriction', 'lax', 'strict'].includes(cookie.sameSite) ? cookie.sameSite : 'lax'
      });
    }
    groups.push({ accountId: String(group.accountId).toLowerCase(), cookies });
  }
  return { groups, rejected };
}

// ---------------------------------------------------------------------------
// Contas (M-02: contas novas perdiam extensions/mediaSettings/tags).
// ---------------------------------------------------------------------------
// `connected` é sempre false aqui: o estado de sessão é ao vivo e nunca
// deve ser restaurado do backup. O merge (`mergeBackupAccounts`) preserva
// o `connected` atual das contas existentes. Extensões entram só como
// metadados `{id, name}` — o caminho local do arquivo NÃO é exportado.
function cleanBackupAccount(record) {
  if (!record || typeof record !== 'object' || !UUID_RE.test(String(record.id || ''))) return null;
  const label = typeof record.label === 'string' ? record.label.trim().slice(0, 60) : '';
  if (!label) return null;
  return {
    id: String(record.id).toLowerCase(),
    label,
    createdAt: typeof record.createdAt === 'string' ? record.createdAt.slice(0, 40) : new Date().toISOString(),
    connected: false,
    tags: cleanStringList(record.tags, 12, 24),
    hiddenInSidebar: Boolean(record.hiddenInSidebar),
    proxy: cleanProxy(record.proxy),
    mediaSettings: cleanMediaSettings(record.mediaSettings),
    extensions: Array.isArray(record.extensions)
      ? record.extensions.slice(0, 32).filter((item) => item && typeof item === 'object' && typeof item.id === 'string' && item.id.trim()).map((item) => ({ id: String(item.id).slice(0, 200), name: String(item.name || '').slice(0, 120) }))
      : [],
    messageStats: cleanMessageStats(record.messageStats)
  };
}
// Mescla as contas do backup com as atuais, sem escrever nada: ou o plano
// inteiro é válido (e cabe no limite) ou nada é aplicado. Lança
// `account_limit_conflict` quando a mescla excederia o limite.
function mergeBackupAccounts(existing, imported, maxAccounts) {
  const merged = (Array.isArray(existing) ? existing : []).map((account) => ({ ...(account && typeof account === 'object' ? account : {}) }));
  let added = 0, updated = 0;
  for (const item of Array.isArray(imported) ? imported : []) {
    const clean = cleanBackupAccount(item);
    if (!clean) continue;
    const match = merged.find((account) => account.id === clean.id);
    if (match) {
      match.label = clean.label;
      match.tags = clean.tags;
      match.hiddenInSidebar = clean.hiddenInSidebar;
      match.proxy = clean.proxy;
      match.mediaSettings = clean.mediaSettings;
      match.extensions = clean.extensions;
      match.messageStats = clean.messageStats;
      match.updatedAt = new Date().toISOString();
      updated++;
    } else {
      merged.push({ ...clean, updatedAt: new Date().toISOString() });
      added++;
    }
  }
  if (merged.length > maxAccounts) throw new Error('account_limit_conflict');
  return { accounts: merged, added, updated };
}

// ---------------------------------------------------------------------------
// Dados que viviam fora do backup (M-02).
// ---------------------------------------------------------------------------
function cleanQuickLinks(input) {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 200).filter((item) => item && typeof item === 'object').map((item, index) => ({
    id: String(item.id || `backup-${index}`).slice(0, 80),
    name: String(item.name || '').trim().slice(0, 80),
    url: String(item.url || '').slice(0, 500),
    group: String(item.group || '').slice(0, 50),
    category: String(item.category || '').slice(0, 50),
    pinned: Boolean(item.pinned),
    order: Number.isFinite(item.order) ? Math.floor(item.order) : index,
    createdAt: typeof item.createdAt === 'string' ? item.createdAt.slice(0, 40) : new Date().toISOString()
  })).filter((item) => item.name && item.url);
}
function cleanQuickLinkGroups(input) {
  return cleanStringList(input, 100, 50);
}
function cleanAutomationRules(input) {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 50).filter((item) => item && typeof item === 'object').map((item) => ({
    id: String(item.id || crypto.randomUUID()).slice(0, 80),
    keyword: String(item.keyword || '').trim().slice(0, 80),
    tags: cleanStringList(item.tags, 12, 24),
    createTask: Boolean(item.createTask)
  })).filter((item) => item.keyword);
}
const SHORTCUT_KEYS = ['openAgenda', 'openNotifications', 'openDiagnostics', 'openShortcuts', 'newTask', 'toggleFocus', 'undo'];
function cleanShortcuts(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out = {};
  for (const key of SHORTCUT_KEYS) {
    if (typeof input[key] === 'string' && input[key].trim()) out[key] = input[key].trim().slice(0, 30);
  }
  return out;
}
function cleanViewLayout(input, fallback = {}) {
  const base = fallback && typeof fallback === 'object' ? fallback : {};
  const value = input && typeof input === 'object' ? input : {};
  const num = (raw, fallbackValue, min, max) => Number.isFinite(Number(raw)) ? Math.max(min, Math.min(max, Number(raw))) : fallbackValue;
  const zoomByAccount = {};
  const zoomSource = value.zoomByAccount && typeof value.zoomByAccount === 'object' ? value.zoomByAccount : (base.zoomByAccount || {});
  for (const [id, zoom] of Object.entries(zoomSource).slice(0, 8)) zoomByAccount[String(id).slice(0, 80)] = Math.max(0.5, Math.min(2, Number(zoom) || 1));
  return {
    mode: ['mobile', 'columns'].includes(value.mode) ? value.mode : (['mobile', 'columns', 'desktop'].includes(base.mode) ? base.mode : 'desktop'),
    width: num(value.width, Number(base.width) || 430, 320, 1400),
    height: num(value.height, Number(base.height) || 680, 360, 1400),
    x: num(value.x, Number(base.x) || 0, 0, 1),
    y: num(value.y, Number(base.y) || 0, 0, 1),
    gap: num(value.gap, Number(base.gap) || 8, 0, 32),
    zoomByAccount
  };
}
function cleanLayoutPreset(value) {
  if (!value || typeof value !== 'object') return null;
  const layout = cleanViewLayout(value, {});
  const visibleAccountIds = Array.isArray(value.visibleAccountIds)
    ? value.visibleAccountIds.filter((id) => typeof id === 'string' && UUID_RE.test(id)).slice(0, 32)
    : [];
  return { ...layout, visibleAccountIds };
}
function cleanLayoutPresets(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out = {};
  for (const [name, preset] of Object.entries(input).slice(0, 20)) {
    const clean = cleanLayoutPreset(preset);
    if (clean) out[String(name).slice(0, 40)] = clean;
  }
  return out;
}
function cleanAppPreferences(input, current = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const base = current && typeof current === 'object' ? current : {};
  const out = { ...base };
  for (const key of ['closeToTray', 'preventSleep', 'autoSuspendInactive', 'restoreSessionsOnLaunch']) {
    if (Object.hasOwn(input, key)) out[key] = Boolean(input[key]);
  }
  // `startWithWindows` só vale no Windows instalado; o main decide se pode
  // aplicar — aqui só limpamos o tipo, sem inventar o valor.
  if (Object.hasOwn(input, 'startWithWindows')) out.startWithWindows = Boolean(input.startWithWindows);
  if (Object.hasOwn(input, 'autoSuspendAfterMinutes') && Number.isFinite(Number(input.autoSuspendAfterMinutes))) out.autoSuspendAfterMinutes = Math.max(0, Math.min(1440, Math.round(Number(input.autoSuspendAfterMinutes))));
  if (Object.hasOwn(input, 'lockAfterMinutes') && Number.isFinite(Number(input.lockAfterMinutes))) out.lockAfterMinutes = Math.max(0, Math.min(1440, Math.round(Number(input.lockAfterMinutes))));
  if (Object.hasOwn(input, 'memoryLimitMb') && Number.isFinite(Number(input.memoryLimitMb))) out.memoryLimitMb = Math.max(0, Math.min(32768, Math.round(Number(input.memoryLimitMb))));
  if (Object.hasOwn(input, 'updateFeed')) {
    const feed = String(input.updateFeed || '').trim();
    out.updateFeed = feed.startsWith('https://') && feed.length <= 500 && !/[?#]/.test(feed) ? feed.replace(/\/+$/, '') : '';
  }
  out.memoryPolicyVersion = Number(base.memoryPolicyVersion) || 2;
  return out;
}

// ---------------------------------------------------------------------------
// Armazenamento da sessão (A-05): localStorage + conteúdo real do IndexedDB.
// ---------------------------------------------------------------------------
// Limites: o IndexedDB do WhatsApp Web pode ser grande; o backup inteiro
// tem teto de 5 MB cifrado. Registros não serializáveis em JSON, grandes
// demais ou além das cotas são contados em `skipped`/`truncated` — nunca
// quebram a exportação nem a restauração.
function cleanSessionStorageEntry(entry) {
  if (!entry || typeof entry !== 'object' || !UUID_RE.test(String(entry.accountId || ''))) return null;
  const localStorage = {};
  if (entry.localStorage && typeof entry.localStorage === 'object') {
    for (const [key, value] of Object.entries(entry.localStorage).slice(0, 200)) {
      localStorage[String(key).slice(0, 200)] = String(value).slice(0, 10000);
    }
  }
  const indexedDb = [];
  let bytes = 0;
  let truncated = false;
  if (Array.isArray(entry.indexedDb)) {
    for (const db of entry.indexedDb.slice(0, INDEXEDDB_LIMITS.maxDatabases)) {
      if (!db || typeof db !== 'object' || typeof db.name !== 'string' || !db.name) continue;
      const cleanDb = { name: db.name.slice(0, 160), version: Number(db.version) || 1, stores: [], truncated: Boolean(db.truncated) };
      if (Array.isArray(db.stores)) {
        for (const store of db.stores.slice(0, INDEXEDDB_LIMITS.maxStores)) {
          if (!store || typeof store !== 'object' || typeof store.name !== 'string' || !store.name) continue;
          const cleanStore = { name: store.name.slice(0, 160), records: [], truncated: Boolean(store.truncated), skipped: Math.max(0, Math.floor(Number(store.skipped) || 0)) };
          if (Array.isArray(store.records)) {
            for (const record of store.records) {
              if (cleanStore.records.length >= INDEXEDDB_LIMITS.maxRecordsPerStore) { cleanStore.truncated = true; break; }
              if (!record || typeof record !== 'object' || !('value' in record)) { cleanStore.skipped++; continue; }
              let text;
              try { text = JSON.stringify(record.value); } catch { cleanStore.skipped++; continue; }
              if (text === undefined || text.length > INDEXEDDB_LIMITS.maxRecordBytes) { cleanStore.skipped++; continue; }
              if (bytes + text.length > INDEXEDDB_LIMITS.maxBytesPerAccount) { cleanStore.truncated = true; truncated = true; break; }
              bytes += text.length;
              let key = null;
              try { key = JSON.parse(JSON.stringify(record.key ?? null)); } catch { key = null; }
              cleanStore.records.push({ key, value: record.value });
            }
          }
          cleanDb.stores.push(cleanStore);
          if (truncated) break;
        }
      }
      if (truncated) cleanDb.truncated = true;
      indexedDb.push(cleanDb);
      if (truncated) break;
    }
  }
  const out = { accountId: String(entry.accountId).toLowerCase(), localStorage, indexedDb, truncated };
  if (typeof entry.capture === 'string' && entry.capture) out.capture = entry.capture.slice(0, 40);
  return out;
}

// ---------------------------------------------------------------------------
// Normalização do backup decifrado (usada pela restauração ANTES de
// escrever qualquer coisa — é o que garante a atomicidade).
// ---------------------------------------------------------------------------
// Aceita dados v1 e v2. Seções ausentes viram `null` ("preservar o estado
// atual") — exceto `accounts`, que é obrigatório. Lança `invalid_backup`
// em formato/versão inválidos.
function normalizeBackupData(backup) {
  if (!backup || typeof backup !== 'object' || Array.isArray(backup)) throw new Error('invalid_backup');
  if (backup.format !== BACKUP_DATA_FORMAT) throw new Error('invalid_backup');
  const version = Number(backup.version);
  if (![BACKUP_MIN_READABLE_VERSION, BACKUP_VERSION].includes(version)) throw new Error('invalid_backup');
  if (!Array.isArray(backup.accounts)) throw new Error('invalid_backup');
  const present = (value) => value !== undefined;
  const cookies = cleanCookieGroups(backup.whatsappSessionCookies);
  return {
    sourceVersion: version,
    format: BACKUP_DATA_FORMAT,
    version: BACKUP_VERSION,
    createdAt: typeof backup.createdAt === 'string' ? backup.createdAt.slice(0, 40) : null,
    appVersion: typeof backup.appVersion === 'string' ? backup.appVersion.slice(0, 40) : null,
    accounts: backup.accounts.map(cleanBackupAccount).filter(Boolean),
    responses: present(backup.responses) ? cleanBackupResponses(backup.responses) : null,
    reminders: present(backup.reminders) ? cleanBackupReminders(backup.reminders) : null,
    activity: present(backup.activity) ? cleanBackupActivity(backup.activity) : null,
    leads: present(backup.leads) ? cleanBackupLeads(backup.leads) : null,
    notes: present(backup.notes) ? cleanBackupNotes(backup.notes) : null,
    agenda: present(backup.agenda) ? cleanProductivityItems(backup.agenda, 500) : null,
    notifications: present(backup.notifications) ? cleanProductivityItems(backup.notifications, 300) : null,
    diagnostics: present(backup.diagnostics) ? cleanProductivityItems(backup.diagnostics, 50) : null,
    contacts: present(backup.contacts) ? cleanProductivityItems(backup.contacts, 500) : null,
    campaigns: present(backup.campaigns) ? cleanProductivityItems(backup.campaigns, 500) : null,
    webhookUrl: typeof backup.webhookUrl === 'string' ? backup.webhookUrl.slice(0, 2048) : null,
    quickLinks: present(backup.quickLinks) ? cleanQuickLinks(backup.quickLinks) : null,
    quickLinkGroups: present(backup.quickLinkGroups) ? cleanQuickLinkGroups(backup.quickLinkGroups) : null,
    automationRules: present(backup.automationRules) ? cleanAutomationRules(backup.automationRules) : null,
    shortcuts: present(backup.shortcuts) ? cleanShortcuts(backup.shortcuts) : null,
    dashboardHidden: present(backup.dashboardHidden) ? cleanStringList(backup.dashboardHidden, 100, 80) : null,
    layoutPresets: present(backup.layoutPresets) ? cleanLayoutPresets(backup.layoutPresets) : null,
    preferences: present(backup.preferences) ? cleanAppPreferences(backup.preferences, {}) : null,
    layout: present(backup.layout) ? cleanViewLayout(backup.layout, {}) : null,
    whatsappSessionCookies: cookies.groups,
    cookiesRejected: cookies.rejected,
    sessionStorage: Array.isArray(backup.sessionStorage) ? backup.sessionStorage.map(cleanSessionStorageEntry).filter(Boolean) : []
  };
}

module.exports = {
  BACKUP_DATA_FORMAT,
  BACKUP_ENVELOPE_FORMAT,
  BACKUP_VERSION,
  BACKUP_MIN_READABLE_VERSION,
  BACKUP_MAX_ENCRYPTED_BYTES,
  BACKUP_SNAPSHOT_FILE,
  INDEXEDDB_LIMITS,
  SHORTCUT_KEYS,
  cleanBackupResponses,
  cleanBackupReminders,
  cleanBackupActivity,
  cleanBackupLeads,
  cleanBackupNotes,
  cleanProductivityItems,
  cleanStringList,
  cleanMediaSettings,
  cleanMessageStats,
  isAllowedBackupCookieDomain,
  cleanCookieGroups,
  cleanBackupAccount,
  mergeBackupAccounts,
  cleanQuickLinks,
  cleanQuickLinkGroups,
  cleanAutomationRules,
  cleanShortcuts,
  cleanViewLayout,
  cleanLayoutPreset,
  cleanLayoutPresets,
  cleanAppPreferences,
  cleanSessionStorageEntry,
  normalizeBackupData
};
