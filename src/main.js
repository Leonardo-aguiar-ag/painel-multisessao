const { app, BrowserWindow, WebContentsView, ipcMain, session, safeStorage, dialog, Menu, Notification, clipboard, Tray, nativeImage, powerSaveBlocker, systemPreferences, shell, screen, nativeTheme } = require('electron');
const { NsisUpdater } = require('electron-updater');
const { extractZipSafe } = require('./safe-zip');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');
const { Worker } = require('node:worker_threads');
const { createLogger } = require('./logger');
const { createGoogleCalendar } = require('./google-calendar');
const { createAppLock } = require('./app-lock');
const { recoveryDelay, canRecover, isTransientNavigationError, isUrlPasteShortcut } = require('./session-health');
const hasSingleInstanceLock = app.requestSingleInstanceLock();
const logger = createLogger('main');
let mainWindow;
let reminderFloaterWindow = null;
let reminderFloaterDismissed = false;
let disposingReminderFloater = false;
if (!hasSingleInstanceLock) app.quit();
else app.on('second-instance', () => showMainWindow());

const WA_URL = 'https://web.whatsapp.com/';
const OFFICIAL_SITE_URLS = Object.freeze({
  mei: 'https://mei.receita.economia.gov.br/certificado/login?nextRoute=%2Fconsulta',
  cnpj: 'https://solucoes.receita.fazenda.gov.br/Servicos/cnpjreva/',
  cpf: 'https://servicos.receita.fazenda.gov.br/servicos/cpf/consultasituacao/consultapublica.asp',
  hapvida: 'https://www.hapvida.com.br/corretor/login.faces'
});
const chromeVersion = process.versions.chrome;
const osToken = process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'X11; Linux x86_64';
const waUserAgent = `Mozilla/5.0 (${osToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
const SIDEBAR_WIDTH = 250;
const COLLAPSED_SIDEBAR_WIDTH = 68;
const TOPBAR_HEIGHT = 68;
const COLLAPSED_TOPBAR_HEIGHT = 38;
const WORKSPACE_TOOLBAR_HEIGHT = 60;
const COLLAPSED_WORKSPACE_TOOLBAR_HEIGHT = 40;
const MAX_EXTENSION_BYTES = 150 * 1024 * 1024;
const MAX_EXTENSION_FILES = 25000;
const MAX_ACCOUNTS = 32;
const MAX_VISIBLE_SESSIONS = 8;
const SESSION_HEALTH_INTERVAL_MS = 7000;
app.userAgentFallback = waUserAgent;

const waViews = new Map();
const popupViews = new Map();
const callWindows = new Map();
const sessionStatuses = new Map();
const sessionStatusPollers = new Map();
const sessionRecoveryAttempts = new Map();
const removingAccountIds = new Set();
const accountUnreadCounts = new Map();
const accountMessageStats = new Map();
const sessionResponseTimes = new Map();
const pendingSessionStorageSnapshots = new Map();
const whatsappNotificationFingerprints = new Map();
const permissionSessions = new WeakSet();
const browserExtensionCandidates = new Map();
const browserExtensionDiscoveryCache = new Map();
let accountsCache = null;
let accountsWriteTimer = null;
let accountsWritePending = null;
let accountsWritePromise = Promise.resolve();
let vaultWritePromise = Promise.resolve();
const sessionRecoveryQueue = [];
let sessionRecoveryRunning = false;
let mainProcessLocked = false;
let activeAccountId = null;
let activeAccountIds = [];
let activePopupAccountId = null;
let workspaceVisible = false;
let viewLayout = { mode: 'desktop', width: 430, height: 680, x: 0.5, y: 0.3, gap: 8, zoomByAccount: {} };
let chromeLayout = { sidebarCollapsed: false, topbarCollapsed: false, workspaceToolsCollapsed: false, focusMode: false };
let tray = null;
let forceQuit = false;
let appPreferences = { closeToTray: true, startWithWindows: false, preventSleep: false, autoSuspendInactive: false, autoSuspendAfterMinutes: 0, memoryLimitMb: 1536, lockAfterMinutes: 0, restoreSessionsOnLaunch: false, updateFeed: '' };
let memoryGuardTimer = null;
let idleGuardTimer = null;
const sessionActivityAt = new Map();
let powerSaveBlockerId = null;
let updater = null;
let updaterFeedUrl = '';
let vaultState = 'uninitialized';
let vaultFailureReason = '';
let vaultMemory = { contacts: [], campaigns: [], activity: [], webhookUrl: '', responses: [], reminders: [], leads: [], notes: [], agenda: [], notifications: [], diagnostics: [] };

function dataPath(name) { return path.join(app.getPath('userData'), name); }
const googleCalendar = createGoogleCalendar({ app, safeStorage, shell });
const appLock = createAppLock({ app, safeStorage });
function readAppPreferences() {
  try {
    const value = JSON.parse(fs.readFileSync(dataPath('preferences.json'), 'utf8'));
    const needsMemoryPolicyMigration = Number(value.memoryPolicyVersion) < 2;
    appPreferences = {
      closeToTray: value.closeToTray !== false,
      startWithWindows: Boolean(value.startWithWindows),
      preventSleep: Boolean(value.preventSleep),
      autoSuspendInactive: needsMemoryPolicyMigration ? false : Object.hasOwn(value, 'autoSuspendInactive') ? Boolean(value.autoSuspendInactive) : false,
      autoSuspendAfterMinutes: needsMemoryPolicyMigration ? 0 : Number.isFinite(Number(value.autoSuspendAfterMinutes)) ? Math.max(0, Math.min(1440, Math.round(Number(value.autoSuspendAfterMinutes)))) : 0,
      memoryLimitMb: Object.hasOwn(value, 'memoryLimitMb') && Number.isFinite(Number(value.memoryLimitMb)) ? Math.max(0, Math.min(32768, Math.round(Number(value.memoryLimitMb)))) : 1536,
      lockAfterMinutes: Number.isFinite(Number(value.lockAfterMinutes)) ? Math.max(0, Math.min(1440, Math.round(Number(value.lockAfterMinutes)))) : 0,
      restoreSessionsOnLaunch: Object.hasOwn(value, 'restoreSessionsOnLaunch') ? value.restoreSessionsOnLaunch !== false : false,
      updateFeed: typeof value.updateFeed === 'string' && value.updateFeed.startsWith('https://') ? value.updateFeed.slice(0, 500) : ''
    };
    if (needsMemoryPolicyMigration) {
      appPreferences.autoSuspendInactive = false;
      appPreferences.autoSuspendAfterMinutes = 0;
      appPreferences.memoryLimitMb = Number.isFinite(Number(value.memoryLimitMb)) ? Math.max(0, Math.min(32768, Math.round(Number(value.memoryLimitMb)))) : 1536;
      appPreferences.restoreSessionsOnLaunch = Object.hasOwn(value, 'restoreSessionsOnLaunch') ? value.restoreSessionsOnLaunch !== false : false;
      appPreferences.memoryPolicyVersion = 2;
      writeAppPreferences();
    }
  } catch { /* Primeira inicialização usa padrões locais seguros. */ }
  return appPreferences;
}
function writeAppPreferences() {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    const target = dataPath('preferences.json'), temp = `${target}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(appPreferences, null, 2), { mode: 0o600 });
    fs.renameSync(temp, target);
    return true;
  } catch { return false; }
}
function applyPowerPreference() {
  if (appPreferences.preventSleep && powerSaveBlockerId === null) powerSaveBlockerId = powerSaveBlocker.start('prevent-app-suspension');
  else if (!appPreferences.preventSleep && powerSaveBlockerId !== null) { powerSaveBlocker.stop(powerSaveBlockerId); powerSaveBlockerId = null; }
}
function touchSessionActivity(accountId) {
  const id = normalizeId(accountId);
  if (id) sessionActivityAt.set(id, Date.now());
}
function startIdleGuard() {
  if (idleGuardTimer) clearInterval(idleGuardTimer);
  idleGuardTimer = setInterval(() => {
    const minutes = Number(appPreferences.autoSuspendAfterMinutes) || 0;
    if (!appPreferences.autoSuspendInactive || minutes <= 0) return;
    const threshold = minutes * 60 * 1000;
    const protectedIds = new Set([activeAccountId, ...activeAccountIds].filter(Boolean));
    for (const id of [...waViews.keys()]) {
      if (protectedIds.has(id)) continue;
      const lastActivity = sessionActivityAt.get(id) || Date.now();
      if (Date.now() - lastActivity < threshold) continue;
      const result = suspendWhatsAppView(id);
      if (result?.ok && mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('session-idle-suspended', { accountId: id, idleMinutes: minutes });
    }
  }, 15000);
  idleGuardTimer.unref?.();
}
function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show(); mainWindow.focus();
}
function pngCrc32(buffer) {
  let crc = -1;
  for (const byte of buffer) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); }
  return (crc ^ -1) >>> 0;
}
function pngChunk(type, data) {
  const name = Buffer.from(type), length = Buffer.alloc(4), checksum = Buffer.alloc(4);
  length.writeUInt32BE(data.length); checksum.writeUInt32BE(pngCrc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
}
function makeIconPng(unreadCount = null) {
  const width = 16, height = 16, pixels = Buffer.alloc(width * height * 4);
  const put = (x, y, color) => { if (x < 0 || y < 0 || x >= width || y >= height) return; pixels.set(color, (y * width + x) * 4); };
  if (unreadCount === null) {
    for (let y = 1; y < 15; y++) for (let x = 1; x < 15; x++) if ((x - 7.5) ** 2 + (y - 7.5) ** 2 < 48) put(x, y, [18, 132, 117, 255]);
    for (const x of [6, 9]) for (let y = 4; y < 12; y++) put(x, y, [255, 255, 255, 255]);
  } else {
    for (let y = 1; y < 15; y++) for (let x = 1; x < 15; x++) if ((x - 7.5) ** 2 + (y - 7.5) ** 2 < 48) put(x, y, [205, 41, 55, 255]);
    const font = { '0':['111','101','101','101','111'], '1':['010','110','010','010','111'], '2':['111','001','111','100','111'], '3':['111','001','111','001','111'], '4':['101','101','111','001','001'], '5':['111','100','111','001','111'], '6':['111','100','111','101','111'], '7':['111','001','001','010','010'], '8':['111','101','111','101','111'], '9':['111','101','111','001','111'] };
    const text = String(Math.min(99, Math.max(0, unreadCount)));
    const chars = text.length > 1 ? text.split('') : [text];
    const startX = chars.length === 1 ? 6 : 3;
    chars.forEach((char, index) => font[char].forEach((row, y) => [...row].forEach((bit, x) => { if (bit === '1') put(startX + index * 4 + x, 5 + y, [255, 255, 255, 255]); })));
  }
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) pixels.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(rows)), pngChunk('IEND', Buffer.alloc(0))]);
}
function totalMemoryMb() { return Math.round(app.getAppMetrics().reduce((sum, item) => sum + (Number(item.memory?.workingSetSize) || 0), 0) / 1024); }
function startMemoryGuard() {
  if (memoryGuardTimer) clearInterval(memoryGuardTimer);
  memoryGuardTimer = setInterval(async () => {
    const limit = Number(appPreferences.memoryLimitMb) || 0;
    if (!limit || totalMemoryMb() <= limit) return;
    const protectedIds = new Set([activeAccountId, ...activeAccountIds].filter(Boolean));
    const candidates = [...waViews.keys()].filter(id => !protectedIds.has(id));
    let suspended = 0;
    for (const id of candidates) {
      if (totalMemoryMb() <= limit) break;
      const result = suspendWhatsAppView(id); if (result?.ok) suspended++;
    }
    if (suspended && mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('memory-guard', { limitMb: limit, totalMb: totalMemoryMb(), suspended });
  }, 15000);
  memoryGuardTimer.unref?.();
}
function updateUnreadBadge() {
  const total = [...accountUnreadCounts.values()].reduce((sum, value) => sum + value, 0);
  try { app.setBadgeCount(total); } catch {}
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (process.platform === 'win32') {
      const icon = total ? nativeImage.createFromBuffer(makeIconPng(total)) : nativeImage.createEmpty();
      try { mainWindow.setOverlayIcon(total ? icon : null, total ? `${total} mensagem(ns) não lida(s)` : ''); } catch {}
    }
    mainWindow.setTitle(total ? `Painel Multi-sessão · ${total} não lidas` : 'Painel Multi-sessão');
  }
  if (tray) {
    tray.setToolTip(total ? `Painel Multi-sessão · ${total} mensagem(ns) não lida(s)` : 'Painel Multi-sessão');
    const icon = total ? nativeImage.createFromBuffer(makeIconPng(total)) : nativeImage.createFromBuffer(makeIconPng());
    tray.setImage(icon);
  }
}
function refreshTrayMenu() {
  if (!tray) return;
  const profiles = readAccounts();
  const floatingReminderCount=(Array.isArray(vaultMemory.reminders)?vaultMemory.reminders:[]).filter(item=>!item.completed).length;
  const template = [
    { label: 'Abrir painel', click: showMainWindow },
    { label: `Mostrar lembretes flutuantes${floatingReminderCount?` (${floatingReminderCount})`:''}`, enabled: floatingReminderCount>0, click: openReminderFloater },
    { label: 'Abrir número', submenu: profiles.length ? profiles.map((account) => ({ label: `${account.label}${(accountUnreadCounts.get(account.id) || 0) ? ` · ${accountUnreadCounts.get(account.id)} não lidas` : ''}`, click: () => { showMainWindow(); openWhatsAppView(account.id); } })) : [{ label: 'Nenhum perfil cadastrado', enabled: false }] },
    { type: 'separator' }
  ];
  if (process.platform === 'win32') template.push({ label: 'Iniciar com o Windows', type: 'checkbox', checked: appPreferences.startWithWindows, click: (item) => updatePreferences({ startWithWindows: item.checked }) });
  template.push(
    { label: 'Impedir suspensão do computador', type: 'checkbox', checked: appPreferences.preventSleep, click: (item) => updatePreferences({ preventSleep: item.checked }) },
    { label: 'Suspender sessões inativas para poupar RAM', type: 'checkbox', checked: appPreferences.autoSuspendInactive, click: (item) => updatePreferences({ autoSuspendInactive: item.checked }) },
    { type: 'separator' },
    { label: 'Sair completamente', click: () => { forceQuit = true; app.quit(); } }
  );
  tray.setContextMenu(Menu.buildFromTemplate(template));
}
function ensureTray() {
  if (tray) return;
  try { tray = new Tray(nativeImage.createFromBuffer(makeIconPng())); }
  catch (error) { console.warn('Bandeja do sistema indisponível:', error.message); appPreferences.closeToTray = false; writeAppPreferences(); return; }
  tray.setToolTip('Painel Multi-sessão');
  tray.on('click', showMainWindow); tray.on('double-click', showMainWindow);
  refreshTrayMenu(); updateUnreadBadge();
}
function updatePreferences(patch) {
  if (Object.hasOwn(patch, 'startWithWindows')) {
    if (patch.startWithWindows && (process.platform !== 'win32' || !app.isPackaged)) return { ok: false, reason: 'startup_requires_installed_windows_app' };
    appPreferences.startWithWindows = Boolean(patch.startWithWindows);
    if (process.platform === 'win32' && app.isPackaged) app.setLoginItemSettings({ openAtLogin: appPreferences.startWithWindows, path: process.execPath });
  }
  for (const key of ['closeToTray', 'preventSleep', 'autoSuspendInactive', 'restoreSessionsOnLaunch']) if (Object.hasOwn(patch, key)) appPreferences[key] = Boolean(patch[key]);
  if (Object.hasOwn(patch, 'autoSuspendAfterMinutes')) { const minutes = Number(patch.autoSuspendAfterMinutes); if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440) return { ok: false, reason: 'invalid_idle_suspend_timeout' }; appPreferences.autoSuspendAfterMinutes = Math.round(minutes); }
  if (Object.hasOwn(patch, 'lockAfterMinutes')) { const minutes = Number(patch.lockAfterMinutes); if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440) return { ok: false, reason: 'invalid_lock_timeout' }; appPreferences.lockAfterMinutes = Math.round(minutes); }
  if (Object.hasOwn(patch, 'memoryLimitMb')) { const limit = Number(patch.memoryLimitMb); if (!Number.isFinite(limit) || limit < 0 || limit > 32768) return { ok: false, reason: 'invalid_memory_limit' }; appPreferences.memoryLimitMb = Math.round(limit); }
  if (Object.hasOwn(patch, 'updateFeed')) {
    const value = String(patch.updateFeed || '').trim();
    if (value && (!value.startsWith('https://') || value.length > 500 || /[?#]/.test(value))) return { ok: false, reason: 'invalid_update_feed' };
    appPreferences.updateFeed = value.replace(/\/+$/, '');
  }
  const saved = writeAppPreferences(); applyPowerPreference(); refreshTrayMenu();
  if (!saved) return { ok: false, reason: 'save_failed' };
  return { ok: true, preferences: { ...appPreferences } };
}
function updaterSupported() {
  if (!app.isPackaged || process.platform !== 'win32' || process.env.PORTABLE_EXECUTABLE_DIR) return false;
  try {
    const output = execFileSync('reg.exe', ['query', 'HKCU\\Software\\LocalSales\\PainelMultiSessao', '/v', 'InstallType'], { encoding: 'utf8', windowsHide: true, timeout: 1500 });
    return /NSIS/i.test(output);
  } catch { return false; }
}
function sendUpdaterEvent(payload) { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('updates:event', payload); }
function getUpdater() {
  if (!updaterSupported()) return { ok: false, reason: 'installer_required' };
  if (!appPreferences.updateFeed) return { ok: false, reason: 'feed_not_configured' };
  if (!updater || updaterFeedUrl !== appPreferences.updateFeed) {
    updaterFeedUrl = appPreferences.updateFeed;
    updater = new NsisUpdater({ provider: 'generic', url: updaterFeedUrl });
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.on('checking-for-update', () => sendUpdaterEvent({ state: 'checking' }));
    updater.on('update-available', (info) => sendUpdaterEvent({ state: 'available', version: info.version }));
    updater.on('update-not-available', (info) => sendUpdaterEvent({ state: 'none', version: info.version }));
    updater.on('download-progress', (progress) => sendUpdaterEvent({ state: 'downloading', percent: Math.round(progress.percent || 0) }));
    updater.on('update-downloaded', (info) => sendUpdaterEvent({ state: 'downloaded', version: info.version }));
    updater.on('error', (error) => sendUpdaterEvent({ state: 'error', message: String(error?.message || error).slice(0, 300) }));
  }
  return { ok: true, updater };
}
function readAccounts() {
  if (accountsCache) return accountsCache;
  try { accountsCache = JSON.parse(fs.readFileSync(dataPath('accounts.json'), 'utf8')); }
  catch { accountsCache = []; }
  return accountsCache;
}
function flushAccountsWrites() {
  if (!accountsWritePending) return accountsWritePromise;
  const snapshot = accountsWritePending; accountsWritePending = null;
  accountsWritePromise = accountsWritePromise.then(async () => {
    await fs.promises.mkdir(app.getPath('userData'), { recursive: true });
    const target = dataPath('accounts.json'), tmp = `${target}.tmp`;
    await fs.promises.writeFile(tmp, JSON.stringify(snapshot, null, 2), { mode: 0o600 });
    await fs.promises.rename(tmp, target);
  }).catch(() => {});
  return accountsWritePromise;
}
function writeAccounts(accounts) {
  accountsCache = Array.isArray(accounts) ? accounts : [];
  accountsWritePending = accountsCache;
  clearTimeout(accountsWriteTimer);
  accountsWriteTimer = setTimeout(() => { accountsWriteTimer = null; void flushAccountsWrites(); }, 120);
  return true;
}

function blockedWhileLocked() { return mainProcessLocked ? { ok: false, reason: 'app_locked' } : null; }

function runBackupWorker(operation, payload) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'backup-worker.js'));
    const finish = (error, value) => { worker.terminate().catch(() => {}); error ? reject(error) : resolve(value); };
    worker.once('error', (error) => finish(error));
    worker.once('message', (message) => message?.ok ? finish(null, message.value) : finish(new Error(message?.error || 'backup_worker_failed')));
    worker.postMessage({ operation, ...payload });
  });
}
async function drainSessionRecoveryQueue() {
  if (sessionRecoveryRunning) return;
  sessionRecoveryRunning = true;
  while (sessionRecoveryQueue.length) {
    const task = sessionRecoveryQueue.shift();
    try { task.resolve(await task.run()); } catch (error) { task.reject(error); }
  }
  sessionRecoveryRunning = false;
}
function enqueueSessionRecovery(run) {
  return new Promise((resolve, reject) => { sessionRecoveryQueue.push({ run, resolve, reject }); void drainSessionRecoveryQueue(); });
}

function getSessionStatus(accountId) {
  return sessionStatuses.get(accountId) || { accountId, state: 'idle', detail: 'Sessão ainda não aberta', updatedAt: null, alert: false };
}
function getMessageStats(accountId) {
  const account = readAccounts().find((item) => item.id === accountId);
  return accountMessageStats.get(accountId) || account?.messageStats || { received: 0, sent: 0, observedAt: null, source: 'DOM do WhatsApp Web observado' };
}
function updateMessageStats(accountId, stats) {
  const next = { received: Math.max(0, Number(stats?.received) || 0), sent: Math.max(0, Number(stats?.sent) || 0), observedAt: new Date().toISOString(), source: 'Mensagens carregadas no WhatsApp Web' };
  const previous = getMessageStats(accountId);
  if (previous.received === next.received && previous.sent === next.sent) return previous;
  accountMessageStats.set(accountId, next);
  const accounts = readAccounts(); const account = accounts.find((item) => item.id === accountId);
  if (account) { account.messageStats = next; try { writeAccounts(accounts); } catch {} }
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('session-metrics', { accountId, messageStats: next });
  return next;
}
function originOf(value) { try { return new URL(value).origin; } catch { return ''; } }
function openExternalUrl(value) {
  try {
    const target = new URL(String(value || ''));
    if (!['http:', 'https:'].includes(target.protocol)) return false;
    void shell.openExternal(target.toString()).catch(() => {});
    return true;
  } catch { return false; }
}
function normalizeMediaSettings(value = {}) {
  value = value && typeof value === 'object' ? value : {};
  return {
    microphone: value.microphone === true,
    camera: value.camera === true,
    allowSpeakerSelection: value.allowSpeakerSelection === true,
    audioOutputEnabled: value.audioOutputEnabled !== false
  };
}
function getAccountMediaSettings(accountId) {
  const account = readAccounts().find((item) => item.id === accountId);
  return normalizeMediaSettings(account?.mediaSettings);
}
function mediaPermissionAllowed(accountId, permission, requestingOrigin, details = {}) {
  const origin = originOf(requestingOrigin || details.requestingUrl || details.securityOrigin || '');
  if (origin !== 'https://web.whatsapp.com') return false;
  const settings = getAccountMediaSettings(accountId);
  if (permission === 'speaker-selection') return settings.allowSpeakerSelection;
  if (permission !== 'media') return false;
  const requestedTypes = Array.isArray(details.mediaTypes) ? details.mediaTypes : details.mediaType ? [details.mediaType] : [];
  if (!requestedTypes.length) return false;
  return requestedTypes.every((type) => type === 'audio' ? settings.microphone : type === 'video' ? settings.camera : false);
}
function getSystemMediaAccessStatus() {
  const supported = process.platform === 'win32' || process.platform === 'darwin';
  const status = (type) => {
    if (!supported) return 'not-supported';
    try { return systemPreferences.getMediaAccessStatus(type); } catch { return 'unknown'; }
  };
  return { platform: process.platform, microphone: status('microphone'), camera: status('camera') };
}
function configureSessionPermissions(accountSession, accountId) {
  if (permissionSessions.has(accountSession)) return;
  permissionSessions.add(accountSession);
  accountSession.setPermissionCheckHandler((_contents, permission, requestingOrigin, details = {}) => mediaPermissionAllowed(accountId, permission, requestingOrigin, details));
  accountSession.setPermissionRequestHandler((_contents, permission, callback, details = {}) => {
    callback(mediaPermissionAllowed(accountId, permission, details.requestingUrl || details.securityOrigin || '', details));
  });
}
function publishSessionStatus(accountId, state, detail, notifyUser = false) {
  const previous = sessionStatuses.get(accountId);
  const cleanDetail = String(detail || '').slice(0, 240);
  if (previous?.state === state && previous?.detail === cleanDetail) return previous;
  const changed = previous?.state !== state;
  const payload = { accountId, state, detail: cleanDetail, updatedAt: new Date().toISOString(), alert: Boolean(notifyUser && changed) };
  sessionStatuses.set(accountId, payload);
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('session-status', payload);
  if (payload.alert && Notification.isSupported() && mainWindow && !mainWindow.isDestroyed() && (!mainWindow.isFocused() || mainWindow.isMinimized())) {
    const label = readAccounts().find((item) => item.id === accountId)?.label || 'Perfil WhatsApp';
    const notification = new Notification({ title: 'Alerta de sessão WhatsApp', body: `${label}: ${payload.detail}` });
    notification.on('click', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show(); mainWindow.focus();
      mainWindow.webContents.send('session-alert-open', accountId);
    });
    notification.show();
  }
  return payload;
}
function parseTitleUnread(title) {
  const text = String(title || '');
  if (!/whatsapp/i.test(text)) return null;
  const match = text.match(/^\s*\((\d{1,3})\)/);
  return match ? Number(match[1]) : 0;
}
function updateUnreadCount(accountId, count) {
  const previous = accountUnreadCounts.get(accountId) || 0;
  const next = Math.max(0, Math.min(999, Number(count) || 0));
  accountUnreadCounts.set(accountId, next);
  const label = readAccounts().find((item) => item.id === accountId)?.label || 'WhatsApp';
  const payload = { accountId, label, count: next };
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('unread-count', payload);
  updateUnreadBadge(); refreshTrayMenu();
  const shouldNotify = next > previous && (activeAccountId !== accountId || !workspaceVisible || !mainWindow || !mainWindow.isFocused() || mainWindow.isMinimized());
  if (shouldNotify && Notification.isSupported()) {
    const notification = new Notification({ title: `${label} · nova mensagem`, body: next > 1 ? `${next} conversas não lidas` : 'Há uma conversa não lida.' });
    notification.on('click', () => { showMainWindow(); mainWindow?.webContents.send('unread-open', accountId); });
    notification.show();
  }
}
async function inspectWhatsAppStatus(accountId, view) {
  if (!view || view.webContents.isDestroyed() || view.webContents.isLoading()) return;
  const startedAt = Date.now();
  if (sessionStatuses.get(accountId)?.state === 'error') return;
  try {
    const detected = await view.webContents.executeJavaScript(`(() => {
      const text = (document.body?.innerText || '').slice(0, 3000).toLowerCase();
      const qrText = /(scan to log in|scan the qr|scan qr code|link with phone number|escaneie o qr|escaneie o código qr|ler o qr|vincular com número)/i.test(text);
      const qrCanvas = [...document.querySelectorAll('canvas')].some((canvas) => { const r = canvas.getBoundingClientRect(); return r.width >= 100 && r.height >= 100; });
      const visible = (element) => { if (!element) return false; const r = element.getBoundingClientRect(); const s = getComputedStyle(element); return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; };
      const chatList = [...document.querySelectorAll('[data-testid="chat-list"], #pane-side, [aria-label*="chat list" i]')].some(visible);
      const received = document.querySelectorAll('[data-testid="msg-container"] .message-in, .message-in').length;
      const sent = document.querySelectorAll('[data-testid="msg-container"] .message-out, .message-out').length;
      const unreadChats = [...document.querySelectorAll('[data-testid="cell-frame-container"], [role="listitem"]')].map((row) => {
        const unread = row.querySelector('[aria-label*="unread" i], [data-testid*="unread" i], span[title^="Unread" i]');
        if (!unread) return null;
        const texts = [...row.querySelectorAll('span[dir="auto"], span[title], div[dir="auto"]')].map((node) => (node.getAttribute('title') || node.textContent || '').trim()).filter(Boolean);
        return { contact: texts[0] || 'Conversa WhatsApp', message: texts.slice(-1)[0] || 'Nova mensagem recebida', unread: unread.getAttribute('aria-label') || unread.textContent || 'não lida' };
      }).filter(Boolean).slice(0, 5);
      return { qr: qrCanvas && qrText, chatList, messageStats: { received, sent }, unreadChats };
    })()`);
    sessionResponseTimes.set(accountId, Date.now() - startedAt);
    if (detected?.messageStats) updateMessageStats(accountId, detected.messageStats);
    if (Array.isArray(detected?.unreadChats)) {
      const label = readAccounts().find((item) => item.id === accountId)?.label || 'WhatsApp';
      for (const chat of detected.unreadChats) {
        const message = String(chat.message || 'Nova mensagem recebida').replace(/\s+/g, ' ').slice(0, 240);
        const contact = String(chat.contact || 'Conversa WhatsApp').replace(/\s+/g, ' ').slice(0, 100);
        const fingerprint = `${accountId}|${contact}|${message}`;
        const seen = whatsappNotificationFingerprints.get(accountId) || new Set();
        if (seen.has(fingerprint)) continue;
        seen.add(fingerprint);
        if (seen.size > 80) seen.delete(seen.values().next().value);
        whatsappNotificationFingerprints.set(accountId, seen);
        const payload = { id: `whatsapp:${Date.now()}:${crypto.randomUUID()}`, type: 'whatsapp', severity: 'info', title: `${contact} · ${label}`, detail: message, accountId, accountLabel: label, contact, message, createdAt: new Date().toISOString(), read: false, archived: false };
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('whatsapp-notification', payload);
        if (Notification.isSupported() && (!mainWindow || !mainWindow.isFocused() || mainWindow.isMinimized())) {
          const notification = new Notification({ title: `${label} · nova mensagem`, body: `${contact}: ${message}` });
          notification.on('click', () => { showMainWindow(); mainWindow?.webContents.send('unread-open', accountId); });
          notification.show();
        }
      }
    }
    if (detected?.qr) publishSessionStatus(accountId, 'qr', 'QR disponível; escaneie com o WhatsApp do celular', true);
    else if (detected?.chatList) publishSessionStatus(accountId, 'connected', 'Lista de conversas visível nesta sessão');
    else publishSessionStatus(accountId, 'ready', 'WhatsApp Web carregado; confira se há QR ou se o login já está ativo');
  } catch (error) {
    logger.warn('session_health_check_failed', { accountId, error: error?.message || String(error) });
    publishSessionStatus(accountId, 'error', 'A sessão não respondeu ao health check; reconexão controlada agendada', true);
    scheduleSessionRecovery(accountId);
  }
}
function startSessionStatusPolling(accountId, view) {
  if (sessionStatusPollers.has(accountId)) clearInterval(sessionStatusPollers.get(accountId));
  const timer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    void inspectWhatsAppStatus(accountId, view);
  }, SESSION_HEALTH_INTERVAL_MS);
  timer.unref?.();
  sessionStatusPollers.set(accountId, timer);
}
function secureStoreAvailable() {
  try { return safeStorage.isEncryptionAvailable(); }
  catch { return false; }
}
function readVault() {
  if (!secureStoreAvailable()) { vaultState = 'unavailable'; vaultFailureReason = 'secure_storage_unavailable'; return null; }
  let encrypted;
  try { encrypted = fs.readFileSync(dataPath('vault.bin')); }
  catch (error) {
    if (error.code === 'ENOENT') { vaultState = 'missing'; vaultFailureReason = ''; return null; }
    vaultState = 'corrupt'; vaultFailureReason = 'vault_file_unreadable'; return null;
  }
  try {
    const parsed = JSON.parse(safeStorage.decryptString(encrypted));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid_vault_shape');
    vaultState = 'loaded'; vaultFailureReason = '';
    return {
      ...parsed,
      contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
      campaigns: Array.isArray(parsed.campaigns) ? parsed.campaigns : [],
      activity: Array.isArray(parsed.activity) ? parsed.activity : [],
      webhookUrl: typeof parsed.webhookUrl === 'string' ? parsed.webhookUrl : '',
      responses: Array.isArray(parsed.responses) ? parsed.responses : [],
      reminders: Array.isArray(parsed.reminders) ? parsed.reminders : [],
      leads: Array.isArray(parsed.leads) ? parsed.leads : [],
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
      agenda: Array.isArray(parsed.agenda) ? parsed.agenda.slice(0, 500) : [],
      notifications: Array.isArray(parsed.notifications) ? parsed.notifications.slice(0, 300) : [],
      diagnostics: Array.isArray(parsed.diagnostics) ? parsed.diagnostics.slice(0, 50) : []
    };
  } catch (error) { vaultState = 'corrupt'; vaultFailureReason = error.message || 'vault_decryption_failed'; return null; }
}
async function writeVault(value) {
  if (!secureStoreAvailable()) return { ok: false, reason: 'secure_storage_unavailable' };
  if (vaultState === 'uninitialized') { const existing = readVault(); if (existing) vaultMemory = existing; }
  if (vaultState === 'corrupt' || vaultState === 'unavailable') return { ok: false, reason: 'vault_locked', detail: vaultFailureReason };
  const previousIds=new Set((Array.isArray(vaultMemory.reminders)?vaultMemory.reminders:[]).map(item=>String(item.id)));
  const hasNewReminder=(Array.isArray(value.reminders)?value.reminders:[]).some(item=>!previousIds.has(String(item.id))&&!item.completed);
  try {
    const encrypted = safeStorage.encryptString(JSON.stringify(value));
    vaultMemory = value;
    vaultState = 'loaded'; vaultFailureReason = '';
    const target = dataPath('vault.bin'), tmp = `${target}.tmp`;
    vaultWritePromise = vaultWritePromise.then(async () => {
      await fs.promises.mkdir(app.getPath('userData'), { recursive: true });
      await fs.promises.writeFile(tmp, encrypted, { mode: 0o600 });
      await fs.promises.rename(tmp, target);
    });
    await vaultWritePromise;
    syncReminderFloater(hasNewReminder);
    return { ok: true };
  } catch (error) { return { ok: false, reason: error.message }; }
}
async function writeVaultFromExplicitRestore(value) {
  if (vaultState === 'corrupt') {
    const original = dataPath('vault.bin'), archived = dataPath(`vault.bin.corrupt-${Date.now()}`);
    try { fs.renameSync(original, archived); }
    catch (error) { return { ok: false, reason: `vault_archive_failed: ${error.message}` }; }
    vaultState = 'missing'; vaultFailureReason = '';
    vaultMemory = { contacts: [], campaigns: [], activity: [], webhookUrl: '', responses: [], reminders: [], leads: [], notes: [], agenda: [], notifications: [], diagnostics: [] };
  }
  return writeVault(value);
}
function normalizeId(value) { return typeof value === 'string' ? value.slice(0, 80) : ''; }
function waPartition(accountId) { return `persist:wa-account-${accountId}`; }
function getAccountSession(accountId) {
  const accountSession = session.fromPartition(waPartition(accountId));
  configureSessionPermissions(accountSession, accountId);
  try {
    accountSession.setSpellCheckerEnabled(true);
    const available = accountSession.availableSpellCheckerLanguages || [];
    if (available.includes('pt-BR')) accountSession.setSpellCheckerLanguages(['pt-BR']);
    else if (available.includes('pt')) accountSession.setSpellCheckerLanguages(['pt']);
  } catch (error) { console.warn('Não foi possível configurar o corretor pt-BR:', error.message); }
  return accountSession;
}
function attachSpellcheckContextMenu(webContents) {
  webContents.on('context-menu', (_event, params) => {
    if (!params.isEditable) return;
    const template = [];
    const word = String(params.misspelledWord || '');
    const suggestions = Array.isArray(params.dictionarySuggestions) ? params.dictionarySuggestions.slice(0, 8) : [];
    if (word) {
      for (const suggestion of suggestions) template.push({ label: suggestion, click: () => webContents.replaceMisspelling(suggestion) });
      if (!suggestions.length) template.push({ label: 'Nenhuma sugestão encontrada', enabled: false });
      template.push({ label: `Adicionar “${word}” ao dicionário`, click: () => webContents.session.addWordToSpellCheckerDictionary(word) });
      template.push({ type: 'separator' });
    }
    template.push({ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { type: 'separator' }, { role: 'selectAll' });
    Menu.buildFromTemplate(template).popup({ window: mainWindow });
  });
}
function persistLayout() {
  try {
    const file = dataPath('layout.json');
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(viewLayout), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch {}
}
function readLayout() {
  try {
    const saved = JSON.parse(fs.readFileSync(dataPath('layout.json'), 'utf8'));
    return {
      mode: ['mobile', 'columns'].includes(saved.mode) ? saved.mode : 'desktop',
      width: Math.max(320, Math.min(1400, Number(saved.width) || 430)),
      height: Math.max(360, Math.min(1400, Number(saved.height) || 680)),
      x: Math.max(0, Math.min(1, Number(saved.x) || 0)),
      y: Math.max(0, Math.min(1, Number(saved.y) || 0)),
      gap: Math.max(0, Math.min(32, Number(saved.gap) || 8)),
      zoomByAccount: saved.zoomByAccount && typeof saved.zoomByAccount === 'object' ? Object.fromEntries(Object.entries(saved.zoomByAccount).slice(0, 8).map(([id, value]) => [normalizeId(id), Math.max(0.5, Math.min(2, Number(value) || 1))])) : {}
    };
  } catch { return viewLayout; }
}
function updateViewBounds() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const [windowWidth, windowHeight] = mainWindow.getContentSize();
  const sidebarWidth = chromeLayout.focusMode ? 0 : chromeLayout.sidebarCollapsed ? COLLAPSED_SIDEBAR_WIDTH : SIDEBAR_WIDTH;
  const workspaceTop = chromeLayout.focusMode ? 0 : workspaceVisible
    ? (chromeLayout.workspaceToolsCollapsed ? COLLAPSED_WORKSPACE_TOOLBAR_HEIGHT : WORKSPACE_TOOLBAR_HEIGHT)
    : (chromeLayout.topbarCollapsed ? COLLAPSED_TOPBAR_HEIGHT : TOPBAR_HEIGHT);
  const availableWidth = Math.max(0, windowWidth - sidebarWidth);
  const availableHeight = Math.max(0, windowHeight - workspaceTop);
  const visibleIds = activeAccountIds.length ? activeAccountIds : (activeAccountId ? [activeAccountId] : []);
  const boundsById = new Map();
  if (viewLayout.mode === 'columns' && visibleIds.length > 1) {
    const gap = Math.max(0, Math.min(viewLayout.gap || 8, availableWidth));
    const desired = Math.max(320, Number(viewLayout.width) || 430);
    const width = Math.max(240, Math.min(desired, Math.floor((availableWidth - gap * (visibleIds.length - 1)) / visibleIds.length)));
    visibleIds.forEach((id, index) => boundsById.set(id, { x: sidebarWidth + index * (width + gap), y: workspaceTop, width, height: availableHeight }));
  } else {
    let bounds;
    if (viewLayout.mode === 'desktop') bounds = { x: sidebarWidth, y: workspaceTop, width: availableWidth, height: availableHeight };
    else {
      const width = Math.min(availableWidth, Math.max(320, viewLayout.width));
      const height = Math.min(availableHeight, Math.max(360, viewLayout.height));
      bounds = { x: sidebarWidth + Math.round((availableWidth - width) * viewLayout.x), y: workspaceTop + Math.round((availableHeight - height) * viewLayout.y), width, height };
    }
    if (activeAccountId) boundsById.set(activeAccountId, bounds);
  }
  for (const [id, view] of waViews) {
    if (view.webContents.isDestroyed()) continue;
    view.setBounds(workspaceVisible && boundsById.has(id) ? boundsById.get(id) : { x: 0, y: 0, width: 0, height: 0 });
    const zoom = Number(viewLayout.zoomByAccount?.[id]);
    try { view.webContents.setZoomFactor(Number.isFinite(zoom) ? Math.max(0.5, Math.min(2, zoom)) : 1); } catch {}
  }
  for (const [id, popupView] of popupViews) {
    if (popupView.webContents.isDestroyed()) continue;
    const bounds = boundsById.get(id);
    if (workspaceVisible && id === activePopupAccountId && bounds) {
      const popupWidth = Math.min(bounds.width, 440);
      const popupHeight = Math.min(bounds.height, 760);
      popupView.setBounds({ x: bounds.x + bounds.width - popupWidth, y: bounds.y + Math.max(0, Math.round((bounds.height - popupHeight) / 2)), width: popupWidth, height: popupHeight });
    } else popupView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  }
}
function closeExtensionPopup(accountId) {
  const popupView = popupViews.get(accountId);
  if (!popupView) return;
  try { mainWindow?.contentView.removeChildView(popupView); } catch {}
  try { if (!popupView.webContents.isDestroyed()) popupView.webContents.destroy(); } catch {}
  popupViews.delete(accountId);
  if (activePopupAccountId === accountId) activePopupAccountId = null;
}
function closeCallWindows(accountId) {
  const windows = callWindows.get(accountId);
  if (!windows) return;
  for (const callWindow of [...windows]) {
    try { if (!callWindow.isDestroyed()) callWindow.destroy(); } catch {}
  }
  callWindows.delete(accountId);
}
function hideAllViews({ suspend = false } = {}) {
  if (suspend) for (const id of [...waViews.keys()]) suspendWhatsAppView(id);
  activeAccountId = null;
  activeAccountIds = [];
  activePopupAccountId = null;
  workspaceVisible = false;
  updateViewBounds();
  return { ok: true };
}
function suspendWhatsAppView(accountId) {
  const id = normalizeId(accountId), view = waViews.get(id);
  closeCallWindows(id);
  if (!view) return { ok: true, alreadySuspended: true };
  const recovery = sessionRecoveryAttempts.get(id);
  if (recovery?.timer) clearTimeout(recovery.timer);
  sessionRecoveryAttempts.delete(id);
  const poller = sessionStatusPollers.get(id);
  if (poller) clearInterval(poller);
  sessionStatusPollers.delete(id);
  closeExtensionPopup(id);
  try { mainWindow?.contentView.removeChildView(view); } catch {}
  try { if (!view.webContents.isDestroyed()) view.webContents.destroy(); } catch {}
  waViews.delete(id);
  sessionActivityAt.delete(id);
  if (activeAccountId === id) { activeAccountId = null; workspaceVisible = false; }
  publishSessionStatus(id, 'suspended', 'Sessão suspensa; os cookies e dados locais permanecem salvos');
  updateViewBounds();
  return { ok: true, accountId: id };
}
function scheduleSessionRecovery(accountId) {
  if (removingAccountIds.has(accountId) || !readAccounts().some((item) => item.id === accountId)) return;
  const prior = sessionRecoveryAttempts.get(accountId);
  if (prior?.timer) clearTimeout(prior.timer);
  const attempts = (prior?.attempts || 0) + 1;
  if (!canRecover(attempts)) {
    sessionRecoveryAttempts.delete(accountId);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('wa-session-error', { accountId, exhausted: true });
    return;
  }
  const timer = setTimeout(() => {
    if (removingAccountIds.has(accountId) || !readAccounts().some((item) => item.id === accountId)) { sessionRecoveryAttempts.delete(accountId); return; }
    sessionRecoveryAttempts.set(accountId, { attempts, timer: null });
    void enqueueSessionRecovery(async () => {
      const view = waViews.get(accountId);
      try {
        if (view && !view.webContents.isDestroyed()) await view.webContents.loadURL(WA_URL);
        else {
          if (view) { try { mainWindow?.contentView.removeChildView(view); } catch {} waViews.delete(accountId); }
          await openWhatsAppView(accountId, WA_URL);
        }
        return { ok: true };
      } catch (error) { publishSessionStatus(accountId, 'error', `Falha na recuperação automática: ${error.message}`, true); scheduleSessionRecovery(accountId); return { ok: false, reason: 'recovery_failed' }; }
    });
  }, recoveryDelay(attempts));
  timer.unref?.();
  sessionRecoveryAttempts.set(accountId, { attempts, timer });
}
function allowedNavigation(url, accountId) {
  try {
    const target = new URL(url);
    if (target.origin === 'https://web.whatsapp.com') return true;
    if (target.protocol === 'chrome-extension:') {
      return (readAccounts().find((item) => item.id === accountId)?.extensions || []).some((extension) => target.hostname === extension.id);
    }
  } catch {}
  return false;
}
function isWhatsAppPopup(details) {
  if (originOf(details?.url) === 'https://web.whatsapp.com') return true;
  return details?.url === 'about:blank' && originOf(details?.referrer?.url) === 'https://web.whatsapp.com';
}
function createWhatsAppCallWindow(accountId, sourceWebContents, options) {
  const id = normalizeId(accountId);
  const account = readAccounts().find((item) => item.id === id);
  // Electron fornece um WebContents previamente criado dentro de `options`; a BrowserWindow
  // precisa receber o mesmo objeto para manter o vínculo interno do window.open.
  const callWindow = new BrowserWindow(options);
  callWindow.setMenu(null);
  callWindow.setMenuBarVisibility(false);
  callWindow.webContents.setUserAgent(waUserAgent);
  try { callWindow.webContents.setAudioMuted(!normalizeMediaSettings(account?.mediaSettings).audioOutputEnabled); } catch {}
  callWindow.webContents.on('will-navigate', (event, target) => {
    if (originOf(target) !== 'https://web.whatsapp.com') { event.preventDefault(); openExternalUrl(target); }
  });
  callWindow.webContents.on('will-redirect', (event, target) => {
    if (originOf(target) !== 'https://web.whatsapp.com') { event.preventDefault(); openExternalUrl(target); }
  });
  callWindow.webContents.setWindowOpenHandler(({ url: target }) => { openExternalUrl(target); return { action: 'deny' }; });
  let windows = callWindows.get(id);
  if (!windows) { windows = new Set(); callWindows.set(id, windows); }
  windows.add(callWindow);
  callWindow.once('ready-to-show', () => { if (!callWindow.isDestroyed()) callWindow.show(); });
  callWindow.webContents.once('did-fail-load', (_event, _code, _description, _url, isMainFrame) => {
    if (isMainFrame && !callWindow.isDestroyed()) callWindow.show();
  });
  callWindow.on('closed', () => {
    windows.delete(callWindow);
    if (!windows.size) callWindows.delete(id);
  });
  return callWindow.webContents;
}
function normalizeBrazilPhone(value) {
  const input = String(value || '').trim();
  if (!input || !/^[+\d\s().-]+$/.test(input)) return null;
  let digits = input.replace(/\D/g, '');
  if (digits.startsWith('55') && [12, 13].includes(digits.length)) digits = digits.slice(2);
  if (![10, 11].includes(digits.length)) return null;
  const ddd = Number(digits.slice(0, 2));
  if (ddd < 11 || ddd > 99) return null;
  return `55${digits}`;
}
async function loadSavedExtensions(accountId) {
  const account = readAccounts().find((item) => item.id === accountId);
  if (!account?.extensions?.length) return;
  const accountSession = getAccountSession(accountId);
  const loadedIds = new Set(accountSession.extensions.getAllExtensions().map((extension) => extension.id));
  for (const extension of account.extensions) {
    if (loadedIds.has(extension.id) || !extension.path) continue;
    try { await accountSession.extensions.loadExtension(extension.path, { allowFileAccess: false }); }
    catch (error) { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('extension-load-error', { accountId, name: extension.name, error: error.message }); }
  }
}
async function openWhatsAppView(accountId, url = WA_URL, display = true) {
  const id = normalizeId(accountId);
  activePopupAccountId = null;
  const account = readAccounts().find((item) => item.id === id);
  if (!account || !mainWindow || mainWindow.isDestroyed()) return { ok: false, reason: 'account_not_found' };
  touchSessionActivity(id);
  // Alternar o perfil não deve destruir as outras WebContentsViews. A suspensão
  // automática é responsabilidade do idle/memory guard; fazê-la aqui causava
  // ERR_FAILED (-2) nas sessões que ainda estavam carregando.
  await loadSavedExtensions(id);
  let view = waViews.get(id);
  if (view && view.webContents.isDestroyed()) { try { mainWindow.contentView.removeChildView(view); } catch {} waViews.delete(id); view = null; }
  const isNew = !view || view.webContents.isDestroyed();
  if (isNew) {
    view = new WebContentsView({
      webPreferences: {
        session: getAccountSession(id),
        spellcheck: true, contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true,
        // Sessões ocultas/minimizadas continuam processando mensagens e notificações.
        backgroundThrottling: false
      }
    });
    view.webContents.setUserAgent(waUserAgent);
    attachSpellcheckContextMenu(view.webContents);
    view.webContents.setWindowOpenHandler((details) => {
      if (!isWhatsAppPopup(details)) { openExternalUrl(details?.url); return { action: 'deny' }; }
      if ((callWindows.get(id)?.size || 0) >= 2) return { action: 'deny' };
      const account = readAccounts().find((item) => item.id === id);
      if (!account || !mainWindow || mainWindow.isDestroyed()) return { action: 'deny' };
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: mainWindow,
          show: false,
          width: 960,
          height: 720,
          minWidth: 480,
          minHeight: 480,
          autoHideMenuBar: true,
          backgroundColor: '#111111',
          title: `WhatsApp · ${account.label || 'Chamada'}`,
          webPreferences: {
            session: view.webContents.session,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
            spellcheck: true,
            backgroundThrottling: true
          }
        },
        createWindow: (options) => createWhatsAppCallWindow(id, view.webContents, options)
      };
    });
    view.webContents.on('will-navigate', (event, target) => {
      if (!allowedNavigation(target, id)) { event.preventDefault(); openExternalUrl(target); }
    });
    view.webContents.on('did-start-loading', () => publishSessionStatus(id, 'loading', 'Carregando WhatsApp Web…'));
    view.webContents.on('did-finish-load', async () => { sessionRecoveryAttempts.delete(id); const snapshot = pendingSessionStorageSnapshots.get(id); if (snapshot) { pendingSessionStorageSnapshots.delete(id); try { await view.webContents.executeJavaScript(`(values=>{ for(const [k,v] of Object.entries(values)){ try{ localStorage.setItem(k,v); }catch{} } return true; })(${JSON.stringify(snapshot)})`); } catch {} } void inspectWhatsAppStatus(id, view); });
    view.webContents.on('page-title-updated', (_event, title) => {
      touchSessionActivity(id);
      const count = parseTitleUnread(title);
      if (count !== null) updateUnreadCount(id, count);
    });
    view.webContents.on('before-input-event', (_event, input) => {
      touchSessionActivity(id);
      if (isUrlPasteShortcut(input, clipboard.readText()) && viewLayout.mode !== 'desktop') {
        viewLayout.mode = 'desktop';
        persistLayout();
        updateViewBounds();
      }
    });
    view.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return;
      if (isTransientNavigationError(errorCode)) {
        publishSessionStatus(id, 'loading', 'Falha transitória ao carregar o WhatsApp Web; tentando novamente');
        scheduleSessionRecovery(id);
        return;
      }
      publishSessionStatus(id, 'error', `${errorDescription || 'Falha de rede'} (${errorCode})`, true);
      scheduleSessionRecovery(id);
    });
    view.webContents.on('render-process-gone', () => {
      publishSessionStatus(id, 'error', 'O processo da sessão caiu; tentando recuperar automaticamente', true);
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('wa-session-error', { accountId: id });
      scheduleSessionRecovery(id);
    });
    mainWindow.contentView.addChildView(view);
    waViews.set(id, view);
    startSessionStatusPolling(id, view);
  }
  try { view.webContents.setAudioMuted(!normalizeMediaSettings(account.mediaSettings).audioOutputEnabled); } catch {}
  if (display) { activeAccountId = id; if (!activeAccountIds.includes(id)) activeAccountIds = [id]; workspaceVisible = true; }
  updateViewBounds();
  const currentUrl = view.webContents.getURL();
  const needsNavigation = isNew || sessionStatuses.get(id)?.state === 'error' || (url === WA_URL ? !currentUrl.startsWith(WA_URL) : currentUrl !== url);
  if (needsNavigation) {
    publishSessionStatus(id, 'loading', 'Carregando WhatsApp Web…');
    const loading = view.webContents.loadURL(url);
    if (display) {
      try { await loading; }
      catch (error) {
        // did-fail-load já publica e agenda a recuperação. Evite emitir um
        // segundo alerta/toast para a mesma navegação falha.
        if (!isTransientNavigationError(error?.code)) publishSessionStatus(id, 'error', error.message, false);
        return { ok: false, reason: error.message };
      }
    } else loading.catch((error) => publishSessionStatus(id, 'error', error.message, true));
  } else void inspectWhatsAppStatus(id, view);
  return { ok: true, accountId: id, userAgentVersion: chromeVersion, viewMode: viewLayout.mode };
}
async function openConversationByPhone(accountId, phoneValue) {
  const phone = normalizeBrazilPhone(phoneValue);
  if (!phone) return { ok: false, reason: 'invalid_phone' };
  const account = readAccounts().find((item) => item.id === normalizeId(accountId));
  if (!account) return { ok: false, reason: 'account_not_found' };
  const url = `${WA_URL}send?phone=${encodeURIComponent(phone)}`;
  return { ...(await openWhatsAppView(account.id, url)), phone };
}
async function restoreSavedSessions() {
  if (!appPreferences.restoreSessionsOnLaunch || appPreferences.autoSuspendInactive) return;
  for (const account of readAccounts()) {
    const result = await openWhatsAppView(account.id, WA_URL, false);
    if (!result.ok) console.warn(`Não foi possível restaurar a sessão ${account.id}: ${result.reason}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
async function findManifestFolder(folder, depth = 0) {
  try {
    const manifestFile = path.join(folder, 'manifest.json');
    const manifest = JSON.parse(await fs.promises.readFile(manifestFile, 'utf8'));
    return { folder, manifest };
  } catch {}
  if (depth >= 3) return null;
  let entries;
  try { entries = await fs.promises.readdir(folder, { withFileTypes: true }); }
  catch { return null; }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === '__MACOSX' || entry.name === 'node_modules') continue;
    const found = await findManifestFolder(path.join(folder, entry.name), depth + 1);
    if (found) return found;
  }
  return null;
}
function insideDirectory(parent, child) {
  const relative = path.relative(parent, child);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}
function cleanExtensionRelative(value) {
  const input = String(value || '').replaceAll('\\', '/').replace(/^\/+/, '');
  if (!input || input.split('/').includes('..')) return '';
  return path.posix.normalize(input);
}
async function readExtensionManifest(folder) {
  try { return JSON.parse(await fs.promises.readFile(path.join(folder, 'manifest.json'), 'utf8')); }
  catch { return null; }
}
async function extensionName(folder, manifest) {
  const declared = String(manifest.name || 'Extensão sem nome').slice(0, 120);
  const key = /^__MSG_(.+)__$/i.exec(declared)?.[1]?.toLowerCase();
  if (!key || !manifest.default_locale) return declared;
  try {
    const messages = JSON.parse(await fs.promises.readFile(path.join(folder, '_locales', manifest.default_locale, 'messages.json'), 'utf8'));
    return String(messages[key]?.message || declared).slice(0, 120);
  } catch { return declared; }
}
function browserProfileRoots() {
  const home = os.homedir();
  const config = process.platform === 'win32' ? (process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'))
    : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : path.join(home, '.config');
  const roaming = process.platform === 'win32' ? (process.env.APPDATA || path.join(home, 'AppData', 'Roaming')) : config;
  if (process.platform === 'win32') return [
    { browser: 'Google Chrome', root: path.join(config, 'Google', 'Chrome', 'User Data') },
    { browser: 'Microsoft Edge', root: path.join(config, 'Microsoft', 'Edge', 'User Data') },
    { browser: 'Brave', root: path.join(config, 'BraveSoftware', 'Brave-Browser', 'User Data') },
    { browser: 'Vivaldi', root: path.join(config, 'Vivaldi', 'User Data') },
    { browser: 'Opera', extensionRoot: path.join(roaming, 'Opera Software', 'Opera Stable', 'Extensions'), profile: 'Opera Stable' },
    { browser: 'Opera GX', extensionRoot: path.join(roaming, 'Opera Software', 'Opera GX Stable', 'Extensions'), profile: 'Opera GX Stable' }
  ];
  if (process.platform === 'darwin') return [
    { browser: 'Google Chrome', root: path.join(config, 'Google', 'Chrome') },
    { browser: 'Microsoft Edge', root: path.join(config, 'Microsoft Edge') },
    { browser: 'Brave', root: path.join(config, 'BraveSoftware', 'Brave-Browser') },
    { browser: 'Vivaldi', root: path.join(config, 'Vivaldi') },
    { browser: 'Opera', extensionRoot: path.join(config, 'com.operasoftware.Opera', 'Extensions'), profile: 'Opera' }
  ];
  return [
    { browser: 'Google Chrome', root: path.join(config, 'google-chrome') },
    { browser: 'Chromium', root: path.join(config, 'chromium') },
    { browser: 'Microsoft Edge', root: path.join(config, 'microsoft-edge') },
    { browser: 'Brave', root: path.join(config, 'BraveSoftware', 'Brave-Browser') },
    { browser: 'Vivaldi', root: path.join(config, 'vivaldi') },
    { browser: 'Opera', extensionRoot: path.join(config, 'opera', 'Extensions'), profile: 'Opera' }
  ];
}
async function getBrowserExtensionRoots() {
  const roots = [];
  for (const source of browserProfileRoots()) {
    if (source.extensionRoot) {
      try { await fs.promises.access(source.extensionRoot); roots.push({ ...source, extensionRoot: await fs.promises.realpath(source.extensionRoot) }); } catch {}
      continue;
    }
    let profiles;
    try { profiles = await fs.promises.readdir(source.root, { withFileTypes: true }); } catch { continue; }
    for (const profile of profiles) {
      if (!profile.isDirectory() || !(profile.name === 'Default' || profile.name === 'Guest Profile' || /^Profile \d+$/.test(profile.name))) continue;
      const extensionRoot = path.join(source.root, profile.name, 'Extensions');
      try { await fs.promises.access(extensionRoot); roots.push({ browser: source.browser, profile: profile.name, extensionRoot: await fs.promises.realpath(extensionRoot) }); } catch {}
    }
  }
  return roots;
}
function compareVersionNames(left, right) {
  const a = left.split(/[.-]/).map((part) => Number(part) || 0);
  const b = right.split(/[.-]/).map((part) => Number(part) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) - (b[i] || 0);
  return left.localeCompare(right);
}
async function scanExtensionRoot(source) {
  const found = [];
  let ids;
  try { ids = await fs.promises.readdir(source.extensionRoot, { withFileTypes: true }); } catch { return found; }
  for (const idEntry of ids) {
    if (!idEntry.isDirectory()) continue;
    const idPath = path.join(source.extensionRoot, idEntry.name);
    const directManifest = await readExtensionManifest(idPath);
    if (directManifest) {
      if (directManifest.manifest_version === 3) found.push({ ...source, folder: idPath, id: idEntry.name, manifest: directManifest });
      continue;
    }
    let versions;
    try { versions = await fs.promises.readdir(idPath, { withFileTypes: true }); } catch { continue; }
    versions = versions.filter((entry) => entry.isDirectory()).sort((a, b) => compareVersionNames(b.name, a.name));
    for (const version of versions) {
      const folder = path.join(idPath, version.name);
      const manifest = await readExtensionManifest(folder);
      if (!manifest || manifest.manifest_version !== 3) continue;
      found.push({ ...source, folder, id: idEntry.name, version: String(manifest.version || version.name), manifest });
      break;
    }
  }
  return found;
}
async function discoverBrowserExtensions(accountId) {
  const id = normalizeId(accountId);
  if (!readAccounts().some((account) => account.id === id)) return { ok: false, reason: 'account_not_found' };
  const cached = browserExtensionDiscoveryCache.get(id);
  if (cached && cached.expiresAt > Date.now()) return { ok: true, extensions: cached.extensions };
  browserExtensionCandidates.clear();
  const candidates = [];
  for (const source of await getBrowserExtensionRoots()) {
    for (const item of await scanExtensionRoot(source)) {
      if (candidates.length >= 250) break;
      const folder = await fs.promises.realpath(item.folder).catch(() => '');
      if (!folder || !insideDirectory(source.extensionRoot, folder)) continue;
      const token = crypto.randomUUID();
      const name = await extensionName(folder, item.manifest);
      const candidate = { token, accountId: id, path: folder, root: source.extensionRoot, name, browser: source.browser, profile: source.profile, version: item.version || String(item.manifest.version || '?'), id: item.id };
      browserExtensionCandidates.set(token, candidate);
      candidates.push({ token, name, browser: candidate.browser, profile: candidate.profile, version: candidate.version, id: candidate.id });
    }
    if (candidates.length >= 250) break;
  }
  browserExtensionDiscoveryCache.set(id, { extensions: candidates, expiresAt: Date.now() + 30000 });
  return { ok: true, extensions: candidates };
}
async function copyExtensionFolder(source, destination, budget = { bytes: 0, files: 0 }, depth = 0) {
  if (depth > 20) throw new Error('extension_directory_too_deep');
  await fs.promises.mkdir(destination, { recursive: true });
  const entries = await fs.promises.readdir(source, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) await copyExtensionFolder(from, to, budget, depth + 1);
    else if (entry.isFile()) {
      const stat = await fs.promises.stat(from);
      budget.bytes += stat.size; budget.files++;
      if (budget.bytes > MAX_EXTENSION_BYTES) throw new Error('extension_too_large');
      if (budget.files > MAX_EXTENSION_FILES) throw new Error('too_many_extension_files');
      await fs.promises.copyFile(from, to);
    }
  }
}
async function registerExtension(accountId, folder, sourceLabel = 'pasta selecionada') {
  const id = normalizeId(accountId);
  const account = readAccounts().find((item) => item.id === id);
  if (!account) return { ok: false, reason: 'account_not_found' };
  const found = await findManifestFolder(folder, 3);
  if (!found) return { ok: false, reason: 'manifest_not_found' };
  const manifest = found.manifest;
  if (manifest.manifest_version !== 3) return { ok: false, reason: 'manifest_version_unsupported' };
  const name = await extensionName(found.folder, manifest);
  const permissions = [...(manifest.permissions || []), ...(manifest.host_permissions || [])].map(String).slice(0, 50);
  const popup = cleanExtensionRelative(manifest.action?.default_popup || manifest.browser_action?.default_popup || '');
  const choice = await dialog.showMessageBox(mainWindow, {
    type: 'warning', title: 'Permissão da extensão',
    message: `Carregar “${name}” na sessão WhatsApp “${account.label}”?`,
    detail: `Origem: ${sourceLabel}. O app fará uma cópia local desta extensão. Extensões podem acessar dados dessa sessão e páginas conforme as permissões declaradas. Revise e confie no código antes de continuar.\n\nPermissões: ${permissions.length ? permissions.join(', ') : 'não declaradas'}\n\nSomente extensões Manifest V3 descompactadas são aceitas; não há instalação direta da Chrome Web Store nem de arquivos CRX.`,
    buttons: ['Cancelar', 'Carregar extensão'], defaultId: 0, cancelId: 0, noLink: true
  });
  if (choice.response !== 1) return { ok: false, reason: 'cancelled' };
  try {
    const loaded = await getAccountSession(id).extensions.loadExtension(found.folder, { allowFileAccess: false });
    account.extensions = (account.extensions || []).filter((item) => item.id !== loaded.id && item.path !== found.folder);
    account.extensions.push({ id: loaded.id, name, path: found.folder, popup, permissions });
    writeAccounts(readAccounts().map((item) => item.id === id ? account : item));
    browserExtensionDiscoveryCache.delete(id);
    const view = waViews.get(id);
    if (view && !view.webContents.isDestroyed()) await view.webContents.loadURL(WA_URL).catch(() => {});
    return { ok: true, extension: { id: loaded.id, name, popup, permissions } };
  } catch (error) { return { ok: false, reason: error.message }; }
}
async function importDiscoveredExtension(accountId, token) {
  const id = normalizeId(accountId);
  const candidate = browserExtensionCandidates.get(String(token || ''));
  if (!candidate || candidate.accountId !== id) return { ok: false, reason: 'candidate_expired' };
  const account = readAccounts().find((item) => item.id === id);
  if (!account) return { ok: false, reason: 'account_not_found' };
  const source = await fs.promises.realpath(candidate.path).catch(() => '');
  const root = await fs.promises.realpath(candidate.root).catch(() => '');
  if (!source || !root || !insideDirectory(root, source)) return { ok: false, reason: 'source_changed' };
  const destination = path.join(dataPath(path.join('extensions', id)), `browser-import-${crypto.randomUUID()}`);
  try {
    await copyExtensionFolder(source, destination);
    const result = await registerExtension(id, destination, `${candidate.browser} · ${candidate.profile}`);
    if (!result.ok) await fs.promises.rm(destination, { recursive: true, force: true }).catch(() => {});
    browserExtensionCandidates.delete(candidate.token);
    return result;
  } catch (error) {
    await fs.promises.rm(destination, { recursive: true, force: true }).catch(() => {});
    return { ok: false, reason: error.message };
  }
}
async function installExtension(accountId) {
  const id = normalizeId(accountId);
  const account = readAccounts().find((item) => item.id === id);
  if (!account) return { ok: false, reason: 'account_not_found' };
  const selection = await dialog.showOpenDialog(mainWindow, {
    title: 'Selecione um ZIP ou diretório descompactado de extensão',
    properties: ['openFile', 'openDirectory'],
    filters: [{ name: 'Extensão ZIP', extensions: ['zip'] }]
  });
  if (selection.canceled || !selection.filePaths.length) return { ok: false, reason: 'cancelled' };
  const selected = await fs.promises.realpath(selection.filePaths[0]);
  let sourceFolder = selected;
  let staging = '';
  if (path.extname(selected).toLowerCase() === '.zip') {
    const stat = await fs.promises.stat(selected);
    if (stat.size > 50 * 1024 * 1024) return { ok: false, reason: 'archive_too_large' };
    staging = path.join(dataPath(path.join('extensions', id)), `zip-staging-${crypto.randomUUID()}`);
    await fs.promises.mkdir(staging, { recursive: true });
    try { await extractZipSafe(selected, staging, { maxBytes: MAX_EXTENSION_BYTES, maxFiles: MAX_EXTENSION_FILES }); }
    catch (error) {
      await fs.promises.rm(staging, { recursive: true, force: true });
      const reason = String(error.message || '');
      return { ok: false, reason: ['archive_path_invalid', 'archive_path_traversal', 'archive_symlink_not_allowed'].includes(reason) ? reason : ['extension_too_large', 'too_many_extension_files'].includes(reason) ? reason : 'archive_invalid' };
    }
    const found = await findManifestFolder(staging);
    if (!found) { await fs.promises.rm(staging, { recursive: true, force: true }); return { ok: false, reason: 'manifest_not_found' }; }
    sourceFolder = found.folder;
  } else {
    const found = await findManifestFolder(selected, 3);
    if (!found) return { ok: false, reason: 'manifest_not_found' };
    sourceFolder = found.folder;
  }
  const destination = path.join(dataPath(path.join('extensions', id)), `local-import-${crypto.randomUUID()}`);
  try {
    await copyExtensionFolder(sourceFolder, destination);
    const result = await registerExtension(id, destination, path.extname(selected).toLowerCase() === '.zip' ? 'arquivo ZIP selecionado' : 'pasta selecionada');
    if (!result.ok) await fs.promises.rm(destination, { recursive: true, force: true }).catch(() => {});
    if (staging) await fs.promises.rm(staging, { recursive: true, force: true }).catch(() => {});
    return result;
  } catch (error) {
    await fs.promises.rm(destination, { recursive: true, force: true }).catch(() => {});
    if (staging) await fs.promises.rm(staging, { recursive: true, force: true }).catch(() => {});
    return { ok: false, reason: error.message === 'extension_too_large' || error.message === 'too_many_extension_files' || error.message === 'extension_directory_too_deep' ? error.message : 'archive_invalid' };
  }
}
async function openExtensionPopup(accountId, extensionId) {
  const id = normalizeId(accountId);
  const account = readAccounts().find((item) => item.id === id);
  const extension = account?.extensions?.find((item) => item.id === extensionId);
  if (!account || !extension) return { ok: false, reason: 'extension_not_found' };
  if (!extension.popup) return { ok: false, reason: 'popup_not_found' };
  const opened = await openWhatsAppView(id, WA_URL);
  if (!opened.ok) return opened;
  let popupView = popupViews.get(id);
  if (!popupView || popupView.webContents.isDestroyed()) {
    popupView = new WebContentsView({
      webPreferences: {
        session: getAccountSession(id),
        spellcheck: true, contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true,
        backgroundThrottling: false
      }
    });
    popupView.webContents.setUserAgent(waUserAgent);
    attachSpellcheckContextMenu(popupView.webContents);
    popupView.webContents.setWindowOpenHandler(({ url: target }) => {
      if (target.startsWith('https://')) shell.openExternal(target);
      return { action: 'deny' };
    });
    popupView.webContents.on('will-navigate', (event, target) => {
      if (!allowedNavigation(target, id)) {
        event.preventDefault();
        if (target.startsWith('https://')) shell.openExternal(target);
      }
    });
    mainWindow.contentView.addChildView(popupView);
    popupViews.set(id, popupView);
  }
  activeAccountId = id;
  activePopupAccountId = id;
  workspaceVisible = true;
  updateViewBounds();
  const popupPath = cleanExtensionRelative(extension.popup).split('/').map(encodeURIComponent).join('/');
  const popupUrl = `chrome-extension://${extension.id}/${popupPath}`;
  try {
    if (popupView.webContents.getURL() !== popupUrl) await popupView.webContents.loadURL(popupUrl);
    return { ok: true, extensionName: extension.name };
  } catch (error) {
    closeExtensionPopup(id);
    return { ok: false, reason: error.message };
  }
}
async function removeExtension(accountId, extensionId) {
  const id = normalizeId(accountId);
  const accounts = readAccounts();
  const account = accounts.find((item) => item.id === id);
  const extension = account?.extensions?.find((item) => item.id === extensionId);
  if (!account || !extension) return { ok: false, reason: 'extension_not_found' };
  const choice = await dialog.showMessageBox(mainWindow, {
    type: 'warning', title: 'Remover extensão', message: `Remover “${extension.name}” desta sessão?`,
    buttons: ['Cancelar', 'Remover'], defaultId: 0, cancelId: 0
  });
  if (choice.response !== 1) return { ok: false, reason: 'cancelled' };
  closeExtensionPopup(id);
  try { getAccountSession(id).extensions.removeExtension(extension.id); } catch {}
  account.extensions = account.extensions.filter((item) => item.id !== extension.id);
  writeAccounts(accounts);
  const extensionRoot = dataPath(path.join('extensions', id));
  if (insideDirectory(extensionRoot, extension.path)) await fs.promises.rm(extension.path, { recursive: true, force: true }).catch(() => {});
  const view = waViews.get(id);
  if (view && !view.webContents.isDestroyed()) await view.webContents.loadURL(WA_URL).catch(() => {});
  return { ok: true };
}
function applyLayout(payload = {}, save = true) {
  if (payload.mode === 'desktop' || payload.mode === 'mobile' || payload.mode === 'columns') viewLayout.mode = payload.mode;
  const width = Number(payload.width);
  const height = Number(payload.height);
  const x = Number(payload.x);
  const y = Number(payload.y);
  const gap = Number(payload.gap);
  if (Number.isFinite(width)) viewLayout.width = Math.max(320, Math.min(1400, Math.round(width)));
  if (Number.isFinite(height)) viewLayout.height = Math.max(360, Math.min(1400, Math.round(height)));
  if (Number.isFinite(x)) viewLayout.x = Math.max(0, Math.min(1, x));
  if (Number.isFinite(y)) viewLayout.y = Math.max(0, Math.min(1, y));
  if (Number.isFinite(gap)) viewLayout.gap = Math.max(0, Math.min(32, Math.round(gap)));
  if (save) persistLayout();
  updateViewBounds();
  return { ok: true, layout: { ...viewLayout } };
}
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
    type: ['follow-up','ligacao','retorno','cotacao','proposta','documentacao','tarefa'].includes(item.type) ? item.type : 'retorno',
    priority: ['baixa','normal','alta','urgente'].includes(item.priority) ? item.priority : 'normal',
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
async function exportWhatsAppSessionCookies() {
  const output = [];
  for (const account of readAccounts()) {
    try {
      const cookies = await getAccountSession(account.id).cookies.get({ url: WA_URL });
      output.push({ accountId: account.id, cookies: cookies.slice(0, 80).map((cookie) => ({ name: cookie.name, value: cookie.value, domain: cookie.domain, path: cookie.path, secure: cookie.secure, httpOnly: cookie.httpOnly, expirationDate: cookie.expirationDate, sameSite: cookie.sameSite })) });
    } catch { output.push({ accountId: account.id, cookies: [] }); }
  }
  return output;
}
async function restoreWhatsAppSessionCookies(entries) {
  if (!Array.isArray(entries)) return;
  for (const group of entries.slice(0, MAX_ACCOUNTS)) {
    const account = readAccounts().find((item) => item.id === group.accountId);
    if (!account || !Array.isArray(group.cookies)) continue;
    const accountSession = getAccountSession(account.id);
    for (const cookie of group.cookies.slice(0, 80)) {
      if (!cookie?.name || typeof cookie.value !== 'string' || !cookie.domain) continue;
      const domain = String(cookie.domain).replace(/^\./, '');
      await accountSession.cookies.set({ url: `https://${domain}${cookie.path || '/'}`, name: String(cookie.name).slice(0, 180), value: cookie.value.slice(0, 4096), domain: cookie.domain, path: cookie.path || '/', secure: cookie.secure !== false, httpOnly: Boolean(cookie.httpOnly), expirationDate: Number.isFinite(cookie.expirationDate) ? cookie.expirationDate : undefined, sameSite: ['unspecified', 'no_restriction', 'lax', 'strict'].includes(cookie.sameSite) ? cookie.sameSite : 'lax' }).catch(() => {});
    }
  }
}

async function exportWhatsAppStorageSnapshots() {
  const output = [];
  for (const account of readAccounts()) {
    const view = waViews.get(account.id);
    if (!view || view.webContents.isDestroyed()) { output.push({ accountId: account.id, localStorage: {}, indexedDb: [] }); continue; }
    try {
      const snapshot = await view.webContents.executeJavaScript(`(async()=>{
        const localStorage = Object.fromEntries(Object.keys(window.localStorage||{}).slice(0,200).map(k=>[k,String(localStorage.getItem(k)||'').slice(0,10000)]));
        const indexedDb = [];
        if (indexedDB.databases) for (const db of await indexedDB.databases()) indexedDb.push({name: String(db.name||'').slice(0,160), version: Number(db.version)||1});
        return {localStorage,indexedDb};
      })()`);
      output.push({ accountId: account.id, ...snapshot });
    } catch { output.push({ accountId: account.id, localStorage: {}, indexedDb: [] }); }
  }
  return output;
}
async function restoreWhatsAppStorageSnapshots(entries) {
  if (!Array.isArray(entries)) return;
  for (const item of entries.slice(0, MAX_ACCOUNTS)) {
    const view = waViews.get(item.accountId);
    if (!item?.localStorage || typeof item.localStorage !== 'object') continue;
    const values = Object.fromEntries(Object.entries(item.localStorage).slice(0,200).map(([k,v])=>[String(k).slice(0,200),String(v).slice(0,10000)]));
    if (!view || view.webContents.isDestroyed()) { pendingSessionStorageSnapshots.set(item.accountId, values); continue; }
    try { await view.webContents.executeJavaScript(`(values=>{ for(const [k,v] of Object.entries(values)){ try{ localStorage.setItem(k,v); }catch{} } return true; })(${JSON.stringify(values)})`); } catch {}
  }
}
function deriveBackupKey(passphrase, salt) {
  return new Promise((resolve, reject) => crypto.scrypt(passphrase, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key)));
}
async function encryptBackup(data, passphrase) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), key = await deriveBackupKey(passphrase, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  return { format: 'painel-multisessao-backup-encrypted', version: 1, kdf: 'scrypt-16384', cipher: 'aes-256-gcm', salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
}
async function decryptBackup(envelope, passphrase) {
  if (envelope?.format !== 'painel-multisessao-backup-encrypted' || envelope.version !== 1 || envelope.kdf !== 'scrypt-16384' || envelope.cipher !== 'aes-256-gcm') throw new Error('invalid_backup');
  const salt = Buffer.from(String(envelope.salt || ''), 'base64'), iv = Buffer.from(String(envelope.iv || ''), 'base64');
  const tag = Buffer.from(String(envelope.tag || ''), 'base64'), ciphertext = Buffer.from(String(envelope.ciphertext || ''), 'base64');
  if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16 || ciphertext.length > 5 * 1024 * 1024) throw new Error('invalid_backup');
  const key = await deriveBackupKey(passphrase, salt), decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  let clear;
  try { clear = Buffer.concat([decipher.update(ciphertext), decipher.final()]); }
  catch { throw new Error('wrong_passphrase'); }
  return JSON.parse(clear.toString('utf8'));
}
function floatingReminderPayload() {
  const all=cleanBackupReminders(Array.isArray(vaultMemory.reminders)?vaultMemory.reminders:[]).filter(item=>!item.completed).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  return { total: all.length, items: all.slice(0,20).map(({id,title,at,paused,remainingMs,priority,type})=>({id,title,at,paused,remainingMs,priority,type})) };
}
function createReminderFloaterWindow() {
  if(reminderFloaterWindow&&!reminderFloaterWindow.isDestroyed())return reminderFloaterWindow;
  const area=screen.getPrimaryDisplay().workArea;
  const width=Math.min(420,Math.max(350,area.width-32));
  const count=floatingReminderPayload().total;
  const height=Math.min(Math.max(260,180+Math.min(count,4)*150),Math.max(320,area.height-40));
  reminderFloaterWindow=new BrowserWindow({
    x:Math.max(area.x+12,area.x+area.width-width-18),y:Math.max(area.y+12,area.y+area.height-height-18),
    width,height,minWidth:340,minHeight:250,maxWidth:520,maxHeight:820,
    title:'Lembretes · Painel Multi-sessão',frame:false,show:false,resizable:true,movable:true,alwaysOnTop:true,skipTaskbar:true,backgroundColor:'#f5f6fb',
    webPreferences:{preload:path.join(__dirname,'reminder-float-preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}
  });
  reminderFloaterWindow.setAlwaysOnTop(true);
  reminderFloaterWindow.setMenuBarVisibility(false);
  reminderFloaterWindow.loadFile(path.join(__dirname,'reminder-floater.html'));
  reminderFloaterWindow.webContents.on('did-finish-load',()=>{if(reminderFloaterWindow&&!reminderFloaterWindow.isDestroyed())reminderFloaterWindow.webContents.send('reminders:floating:data',floatingReminderPayload());});
  reminderFloaterWindow.on('close',(event)=>{
    if(!forceQuit&&!disposingReminderFloater){event.preventDefault();reminderFloaterDismissed=true;reminderFloaterWindow?.hide();refreshTrayMenu();}
  });
  reminderFloaterWindow.on('closed',()=>{reminderFloaterWindow=null;refreshTrayMenu();});
  return reminderFloaterWindow;
}
function syncReminderFloater(forceShow=false) {
  const data=floatingReminderPayload();
  if(!data.total){
    if(reminderFloaterWindow&&!reminderFloaterWindow.isDestroyed()){disposingReminderFloater=true;reminderFloaterWindow.destroy();reminderFloaterWindow=null;disposingReminderFloater=false;}
    reminderFloaterDismissed=false;refreshTrayMenu();return;
  }
  if(forceShow)reminderFloaterDismissed=false;
  if(reminderFloaterDismissed){if(reminderFloaterWindow&&!reminderFloaterWindow.isDestroyed())reminderFloaterWindow.webContents.send('reminders:floating:data',data);refreshTrayMenu();return;}
  const win=createReminderFloaterWindow();
  if(win&&!win.isDestroyed()&&!win.webContents.isLoading())win.webContents.send('reminders:floating:data',data);
  if(forceShow||!win.isVisible())win.showInactive();
  win.setAlwaysOnTop(true);
  refreshTrayMenu();
}
function openReminderFloater() { reminderFloaterDismissed=false;syncReminderFloater(true); }
function sendReminderCommandToMain(action,id,bringToFront=false) {
  if(!mainWindow||mainWindow.isDestroyed())createMainWindow();
  if(bringToFront)showMainWindow();
  const send=()=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('reminder-command',{action,id});};
  if(mainWindow?.webContents.isLoading())mainWindow.webContents.once('did-finish-load',send);else send();
}
function notifyReminder(reminderId) {
  const reminder = (Array.isArray(vaultMemory.reminders) ? vaultMemory.reminders : []).find((item) => item.id === String(reminderId));
  if (!reminder || reminder.completed || reminder.paused || !Notification.isSupported()) return { ok: false, reason: 'reminder_not_found' };
  const dateLabel=new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short'}).format(new Date(reminder.at));
  const notification = new Notification({ title: `Lembrete: ${String(reminder.title||'Retorno').slice(0,100)}`, body: `Agendado para ${dateLabel}. Clique para abrir os lembretes.` });
  notification.on('click', () => { if(!mainWindow||mainWindow.isDestroyed())createMainWindow();showMainWindow();mainWindow?.webContents.send('reminder-open', { id: reminder.id, accountId: '', mode:'tab' }); });
  notification.show();
  return { ok: true };
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1360, height: 900, minWidth: 1024, minHeight: 680,
    show: false, backgroundColor: '#f3f6f8', title: 'Painel Multi-sessão',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.once('ready-to-show', () => { mainWindow.show(); updateUnreadBadge(); });
  mainWindow.on('resize', updateViewBounds);
  mainWindow.on('close', (event) => {
    if (appPreferences.closeToTray && !forceQuit) { event.preventDefault(); mainWindow.hide(); }
  });
  mainWindow.on('closed', () => {
    if (memoryGuardTimer) { clearInterval(memoryGuardTimer); memoryGuardTimer = null; }
  for (const timer of sessionStatusPollers.values()) clearInterval(timer);
    sessionStatusPollers.clear();
    waViews.clear(); popupViews.clear(); activeAccountId = null; activeAccountIds = []; activePopupAccountId = null; mainWindow = null;
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.on('focus', updateUnreadBadge);
}

ipcMain.handle('app:status', () => ({ version: app.getVersion(), secureStorageAvailable: secureStoreAvailable(), localOnly: true, waUserAgent, chromeVersion, viewLayout: { ...viewLayout }, chromeLayout: { ...chromeLayout }, singleInstanceLock: hasSingleInstanceLock, systemTheme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light' }));
ipcMain.handle('google:status', () => googleCalendar.status());
ipcMain.handle('google:configure', (_event, clientId, clientSecret) => googleCalendar.configure(clientId, clientSecret));
ipcMain.handle('google:connect', () => googleCalendar.connect());
ipcMain.handle('google:calendars', () => googleCalendar.calendars());
ipcMain.handle('google:select-calendar', (_event, id, name) => googleCalendar.selectCalendar(id, name));
ipcMain.handle('google:disconnect', () => googleCalendar.disconnect());
ipcMain.handle('google:sync', (_event, item, kind, operation) => googleCalendar.sync(item, kind, operation));
ipcMain.handle('google:flush', () => googleCalendar.flushQueue());
ipcMain.handle('google:pull', () => googleCalendar.pull());
ipcMain.handle('lock:status', () => appLock.status());
ipcMain.handle('lock:engage', () => { mainProcessLocked = true; hideAllViews({ suspend: true }); return { ok: true }; });
ipcMain.handle('lock:configure', (_event, password) => appLock.configure(password));
ipcMain.handle('lock:verify', (_event, password) => { const result = appLock.verify(password); if (result.ok) mainProcessLocked = false; return result; });
ipcMain.handle('app:preferences:load', () => ({ ...appPreferences, platform: process.platform, startupSupported: process.platform === 'win32' && app.isPackaged, updaterSupported: updaterSupported() }));
ipcMain.handle('app:preferences:update', (_event, patch) => updatePreferences(patch && typeof patch === 'object' ? patch : {}));
ipcMain.handle('media:system-status', () => getSystemMediaAccessStatus());
ipcMain.handle('theme:set', (_event, value) => { const theme = value === 'dark' || value === 'light' ? value : 'system'; nativeTheme.themeSource = theme; return { ok: true, theme }; });
ipcMain.handle('app:metrics', () => {
  const metrics = app.getAppMetrics();
  const totalMb = Math.round(metrics.reduce((sum, item) => sum + (Number(item.memory?.workingSetSize) || 0), 0) / 1024);
  return { activeSessions: waViews.size, totalSessions: readAccounts().length, totalMb, responseTimeMs: Object.fromEntries(sessionResponseTimes), collectedAt: new Date().toISOString() };
});
ipcMain.handle('app:memory', () => {
  const metrics = app.getAppMetrics();
  const total = metrics.reduce((sum, item) => sum + (Number(item.memory?.workingSetSize) || 0), 0);
  return { totalMb: Math.round(total / 1024), processCount: metrics.length, processes: metrics.map((item) => ({ type: item.type, memoryMb: Math.round((Number(item.memory?.workingSetSize) || 0) / 1024) })) };
});
ipcMain.handle('accounts:unread', () => Object.fromEntries(readAccounts().map((account) => [account.id, accountUnreadCounts.get(account.id) || 0])));
ipcMain.handle('accounts:list', () => readAccounts());
ipcMain.handle('accounts:reorder', (_event, requestedOrder) => {
  const accounts = readAccounts();
  if (!Array.isArray(requestedOrder) || requestedOrder.length !== accounts.length || requestedOrder.length > MAX_ACCOUNTS) return { ok: false, reason: 'invalid_order' };
  const ids = requestedOrder.map(normalizeId);
  const knownIds = new Set(accounts.map((account) => account.id));
  if (ids.some((id) => !id || !knownIds.has(id)) || new Set(ids).size !== accounts.length) return { ok: false, reason: 'invalid_order' };
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const reordered = ids.map((id) => byId.get(id));
  try { writeAccounts(reordered); }
  catch (error) { console.error('Falha ao salvar a ordem dos perfis:', error?.message || error); return { ok: false, reason: 'save_failed' }; }
  refreshTrayMenu();
  return { ok: true, accounts: reordered };
});
ipcMain.handle('accounts:restore-saved', () => blockedWhileLocked() || restoreSavedSessions());
ipcMain.handle('accounts:statuses', () => Object.fromEntries(readAccounts().map((account) => [account.id, getSessionStatus(account.id)])));
ipcMain.handle('accounts:metrics', () => Object.fromEntries(readAccounts().map((account) => [account.id, { ...getMessageStats(account.id), responseTimeMs: sessionResponseTimes.get(account.id) || null, active: waViews.has(account.id) }])));
ipcMain.handle('accounts:recover', async (_event, accountId) => {
  if (blockedWhileLocked()) return blockedWhileLocked();
  const id = normalizeId(accountId);
  if (!readAccounts().some((item) => item.id === id)) return { ok: false, reason: 'account_not_found' };
  const prior = sessionRecoveryAttempts.get(id); if (prior?.timer) clearTimeout(prior.timer);
  sessionRecoveryAttempts.delete(id); publishSessionStatus(id, 'loading', 'Recuperação guiada iniciada');
  try { const result = await enqueueSessionRecovery(() => openWhatsAppView(id, WA_URL)); return { ok: Boolean(result?.ok !== false), status: getSessionStatus(id) }; }
  catch (error) { publishSessionStatus(id, 'error', `Falha na recuperação guiada: ${error.message}`, true); return { ok: false, reason: 'recovery_failed' }; }
});
ipcMain.handle('clipboard:write-text', (_event, value) => {
  if (typeof value !== 'string' || value.length > 5000) return { ok: false, reason: 'invalid_text' };
  clipboard.writeText(value);
  return { ok: true };
});
ipcMain.handle('accounts:add', (_event, label) => {
  if (blockedWhileLocked()) return blockedWhileLocked();
  const cleanLabel = String(label || '').trim().slice(0, 60);
  if (!cleanLabel) return { ok: false, reason: 'label_required' };
  const accounts = readAccounts();
  if (accounts.length >= MAX_ACCOUNTS) return { ok: false, reason: 'account_limit' };
  const account = { id: crypto.randomUUID(), label: cleanLabel, tags: [], hiddenInSidebar: false, connected: false, extensions: [], mediaSettings: normalizeMediaSettings(), createdAt: new Date().toISOString() };
  accounts.push(account); writeAccounts(accounts);
  refreshTrayMenu();
  return { ok: true, account };
});
ipcMain.handle('accounts:update-profile', (_event, accountId, profile = {}) => {
  if (blockedWhileLocked()) return blockedWhileLocked();
  const id = normalizeId(accountId);
  const accounts = readAccounts();
  const account = accounts.find((item) => item.id === id);
  if (!account) return { ok: false, reason: 'account_not_found' };
  const label = String(profile.label || '').trim().slice(0, 60);
  if (!label) return { ok: false, reason: 'label_required' };
  const tags = Array.isArray(profile.tags)
    ? [...new Set(profile.tags.map((tag) => String(tag || '').trim().replace(/\s+/g, ' ').slice(0, 24)).filter(Boolean))].slice(0, 12)
    : (Array.isArray(account.tags) ? account.tags : []);
  account.label = label;
  account.tags = tags;
  account.hiddenInSidebar = Boolean(profile.hiddenInSidebar);
  account.updatedAt = new Date().toISOString();
  try { writeAccounts(accounts); } catch { return { ok: false, reason: 'save_failed' }; }
  refreshTrayMenu();
  return { ok: true, account, accounts };
});
ipcMain.handle('accounts:mark-connected', (_event, accountId, connected) => {
  const accounts = readAccounts();
  const account = accounts.find((item) => item.id === normalizeId(accountId));
  if (!account) return { ok: false, reason: 'account_not_found' };
  account.connected = Boolean(connected); account.updatedAt = new Date().toISOString(); writeAccounts(accounts);
  return { ok: true, accounts };
});
ipcMain.handle('accounts:update-media-settings', (_event, accountId, value = {}) => {
  const id = normalizeId(accountId);
  const accounts = readAccounts();
  const account = accounts.find((item) => item.id === id);
  if (!account) return { ok: false, reason: 'account_not_found' };
  const previous = normalizeMediaSettings(account.mediaSettings);
  const next = normalizeMediaSettings(value);
  const permissionChanged = ['microphone', 'camera', 'allowSpeakerSelection'].some((key) => previous[key] !== next[key]);
  account.mediaSettings = next;
  account.updatedAt = new Date().toISOString();
  try { writeAccounts(accounts); } catch { return { ok: false, reason: 'save_failed' }; }
  let reloaded = false;
  let reloadFailed = false;
  const view = waViews.get(id);
  if (view && !view.webContents.isDestroyed()) {
    try { view.webContents.setAudioMuted(!next.audioOutputEnabled); } catch {}
    if (permissionChanged) {
      try { view.webContents.reload(); reloaded = true; } catch { reloadFailed = true; }
    }
  }
  for (const callWindow of callWindows.get(id) || []) {
    if (callWindow.isDestroyed() || callWindow.webContents.isDestroyed()) continue;
    try { callWindow.webContents.setAudioMuted(!next.audioOutputEnabled); } catch {}
    if (permissionChanged) {
      try { callWindow.webContents.reload(); reloaded = true; } catch { reloadFailed = true; }
    }
  }
  return { ok: true, accounts: readAccounts(), reloaded, reloadFailed };
});
ipcMain.handle('accounts:open', (_event, accountId) => blockedWhileLocked() || openWhatsAppView(accountId));
ipcMain.handle('accounts:open-phone', (_event, accountId, phone) => openConversationByPhone(accountId, phone));
ipcMain.handle('accounts:suspend', (_event, accountId) => suspendWhatsAppView(accountId));
ipcMain.handle('accounts:hide-all', () => hideAllViews());
ipcMain.handle('layout:set-visible', async (_event, ids = []) => {
  const known = new Set(readAccounts().map((account) => account.id));
  const clean = Array.isArray(ids) ? ids.map(normalizeId).filter((id) => id && known.has(id)).slice(0, MAX_VISIBLE_SESSIONS) : [];
  for (const id of clean) await openWhatsAppView(id, WA_URL, false);
  activeAccountIds = clean; activeAccountId = clean[0] || null; workspaceVisible = clean.length > 0; updateViewBounds();
  return { ok: true, accountIds: [...activeAccountIds] };
});
ipcMain.handle('layout:set-zoom', (_event, accountId, value) => {
  const id = normalizeId(accountId); const zoom = Number(value);
  if (!id || !Number.isFinite(zoom)) return { ok: false, reason: 'invalid_zoom' };
  viewLayout.zoomByAccount = { ...(viewLayout.zoomByAccount || {}), [id]: Math.max(0.5, Math.min(2, Math.round(zoom * 100) / 100)) };
  const view = waViews.get(id); try { if (view && !view.webContents.isDestroyed()) view.webContents.setZoomFactor(viewLayout.zoomByAccount[id]); } catch {}
  persistLayout(); updateViewBounds(); return { ok: true, zoom: viewLayout.zoomByAccount[id], layout: { ...viewLayout } };
});
ipcMain.handle('layout:set-mode', (_event, mode) => {
  const nextMode = ['mobile', 'columns'].includes(mode) ? mode : 'desktop';
  return applyLayout({ mode: nextMode, ...(nextMode === 'mobile' ? { width: 430, height: 680, x: 0.5, y: 0.3 } : {}) });
});
ipcMain.handle('layout:set-layout', (_event, layout) => applyLayout(layout, false));
ipcMain.handle('layout:save', () => { persistLayout(); return { ok: true }; });
ipcMain.handle('layout:set-chrome', (_event, layout = {}) => {
  chromeLayout = {
    sidebarCollapsed: Boolean(layout.sidebarCollapsed),
    topbarCollapsed: Boolean(layout.topbarCollapsed),
    workspaceToolsCollapsed: Boolean(layout.workspaceToolsCollapsed),
    focusMode: Boolean(layout.focusMode)
  };
  updateViewBounds();
  return { ok: true, layout: { ...chromeLayout } };
});
ipcMain.handle('accounts:remove', async (_event, accountId) => {
  const id = normalizeId(accountId);
  const accounts = readAccounts();
  if (!accounts.some((item) => item.id === id)) return { ok: false, reason: 'account_not_found' };
  if (removingAccountIds.has(id)) return { ok: false, reason: 'removal_in_progress' };
  removingAccountIds.add(id);
  try {
    closeExtensionPopup(id);
    closeCallWindows(id);
    const poller = sessionStatusPollers.get(id);
    if (poller) clearInterval(poller);
    sessionStatusPollers.delete(id);
    const recovery = sessionRecoveryAttempts.get(id);
    if (recovery?.timer) clearTimeout(recovery.timer);
    sessionRecoveryAttempts.delete(id);
    const view = waViews.get(id);
    if (view) {
      try { mainWindow?.contentView.removeChildView(view); } catch {}
      if (!view.webContents.isDestroyed()) view.webContents.destroy();
      waViews.delete(id);
    }
    if (activeAccountId === id) { activeAccountId = null; workspaceVisible = false; }
    const accountSession = getAccountSession(id);
    await accountSession.clearStorageData();
    await accountSession.clearCache();
    await fs.promises.rm(dataPath(path.join('extensions', id)), { recursive: true, force: true });
    writeAccounts(accounts.filter((item) => item.id !== id));
    if (readAccounts().some((item) => item.id === id)) return { ok: false, reason: 'account_store_failed' };
  } catch (error) {
    console.error('Falha ao remover perfil WhatsApp:', error?.message || error);
    return { ok: false, reason: 'cleanup_failed' };
  } finally {
    removingAccountIds.delete(id);
  }
  accountUnreadCounts.delete(id); accountMessageStats.delete(id); sessionStatuses.delete(id);
  updateViewBounds(); updateUnreadBadge(); refreshTrayMenu();
  return { ok: true, accounts: readAccounts() };
});
ipcMain.handle('extensions:install', (_event, accountId) => blockedWhileLocked() || installExtension(normalizeId(accountId)));
ipcMain.handle('extensions:discover', (_event, accountId) => discoverBrowserExtensions(normalizeId(accountId)));
ipcMain.handle('extensions:import-discovered', (_event, accountId, token) => blockedWhileLocked() || importDiscoveredExtension(normalizeId(accountId), String(token || '').slice(0, 100)));
ipcMain.handle('extensions:open-popup', (_event, accountId, extensionId) => blockedWhileLocked() || openExtensionPopup(normalizeId(accountId), String(extensionId || '').slice(0, 200)));
ipcMain.handle('extensions:close-popup', (_event, accountId) => { const id = normalizeId(accountId); closeExtensionPopup(id); activePopupAccountId = null; updateViewBounds(); return { ok: true }; });
ipcMain.handle('extensions:close-active-popup', () => { if (activePopupAccountId) closeExtensionPopup(activePopupAccountId); activePopupAccountId = null; updateViewBounds(); return { ok: true }; });
ipcMain.handle('extensions:remove', (_event, accountId, extensionId) => blockedWhileLocked() || removeExtension(normalizeId(accountId), String(extensionId || '').slice(0, 200)));
ipcMain.handle('vault:load', () => {
  const value = readVault(); if (value) vaultMemory = value;
  return {
    secureStorageAvailable: secureStoreAvailable(), canWrite: !['corrupt', 'unavailable'].includes(vaultState),
    state: vaultState, error: vaultFailureReason,
    value: {
      activity: Array.isArray(vaultMemory.activity) ? vaultMemory.activity : [],
      responses: Array.isArray(vaultMemory.responses) ? vaultMemory.responses : [],
      reminders: Array.isArray(vaultMemory.reminders) ? vaultMemory.reminders : [],
      agenda: Array.isArray(vaultMemory.agenda) ? vaultMemory.agenda : [],
      notifications: Array.isArray(vaultMemory.notifications) ? vaultMemory.notifications : [],
      diagnostics: Array.isArray(vaultMemory.diagnostics) ? vaultMemory.diagnostics : [],
      leads: Array.isArray(vaultMemory.leads) ? vaultMemory.leads : [],
      notes: Array.isArray(vaultMemory.notes) ? vaultMemory.notes : []
    }
  };
});
ipcMain.handle('vault:save', (_event, value) => {
  if (blockedWhileLocked()) return blockedWhileLocked();
  if (!value || typeof value !== 'object') return { ok: false, reason: 'invalid_payload' };
  if (vaultState === 'uninitialized') { const existing = readVault(); if (existing) vaultMemory = existing; }
  if (['corrupt', 'unavailable'].includes(vaultState)) return { ok: false, reason: 'vault_locked', detail: vaultFailureReason };
  const safeValue = {
    // Dados antigos ficam preservados no cofre cifrado, mas deixaram de ser exibidos/usados pelo painel.
    contacts: Array.isArray(vaultMemory.contacts) ? vaultMemory.contacts : [],
    campaigns: Array.isArray(vaultMemory.campaigns) ? vaultMemory.campaigns : [],
    activity: Array.isArray(value.activity) ? value.activity.slice(0, 500) : (Array.isArray(vaultMemory.activity) ? vaultMemory.activity : []),
    webhookUrl: typeof vaultMemory.webhookUrl === 'string' ? vaultMemory.webhookUrl.slice(0, 2048) : '',
    responses: cleanBackupResponses(Array.isArray(value.responses) ? value.responses : vaultMemory.responses),
    reminders: cleanBackupReminders(Array.isArray(value.reminders) ? value.reminders : vaultMemory.reminders),
    leads: cleanBackupLeads(Array.isArray(value.leads) ? value.leads : vaultMemory.leads),
    notes: cleanBackupNotes(Array.isArray(value.notes) ? value.notes : vaultMemory.notes),
    agenda: cleanProductivityItems(Array.isArray(value.agenda) ? value.agenda : vaultMemory.agenda, 500),
    notifications: cleanProductivityItems(Array.isArray(value.notifications) ? value.notifications : vaultMemory.notifications, 300),
    diagnostics: cleanProductivityItems(Array.isArray(value.diagnostics) ? value.diagnostics : vaultMemory.diagnostics, 50)
  };
  return writeVault(safeValue);
});
ipcMain.handle('tools:lookup-cep', async (_event, value) => {
  const cep = String(value || '').replace(/\D/g, '');
  if (cep.length !== 8) return { ok: false, reason: 'invalid_cep' };
  try {
    const response = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return { ok: false, reason: 'service_unavailable' };
    const data = await response.json();
    if (!data || data.erro) return { ok: false, reason: 'not_found' };
    return { ok: true, address: { logradouro: String(data.logradouro || '').slice(0, 180), complemento: String(data.complemento || '').slice(0, 100), bairro: String(data.bairro || '').slice(0, 100), localidade: String(data.localidade || '').slice(0, 100), uf: String(data.uf || '').slice(0, 2) } };
  } catch { return { ok: false, reason: 'service_unavailable' }; }
});
ipcMain.handle('tools:open-url', async (_event, value) => {
  try { const target = new URL(String(value || '')); if (!['http:', 'https:'].includes(target.protocol)) return { ok: false, reason: 'invalid_url' }; await shell.openExternal(target.toString()); return { ok: true }; } catch { return { ok: false, reason: 'invalid_url' }; }
});
ipcMain.handle('tools:open-official-site', async (_event, siteId) => {
  if (typeof siteId !== 'string' || !Object.hasOwn(OFFICIAL_SITE_URLS, siteId)) return { ok: false, reason: 'invalid_site' };
  try { await shell.openExternal(OFFICIAL_SITE_URLS[siteId]); return { ok: true }; }
  catch { return { ok: false, reason: 'open_failed' }; }
});
ipcMain.handle('tools:dial', async (_event, value) => {
  const number = String(value || '').replace(/\D/g, '');
  const national = number.startsWith('55') && [12, 13].includes(number.length) ? number.slice(2) : number;
  if (![10, 11].includes(national.length)) return { ok: false, reason: 'invalid_phone' };
  try { await shell.openExternal(`tel:+55${national}`); return { ok: true }; }
  catch { return { ok: false, reason: 'no_dialer' }; }
});
ipcMain.handle('tools:import-bookmarks', async () => {
  try {
    const picked = await dialog.showOpenDialog(mainWindow, { title: 'Importar favoritos do navegador', properties: ['openFile'], filters: [{ name: 'Favoritos HTML', extensions: ['html', 'htm'] }] });
    if (picked.canceled || !picked.filePaths?.[0]) return { ok: false, reason: 'cancelled' };
    const filePath = picked.filePaths[0], info = fs.statSync(filePath);
    if (!info.isFile() || info.size > 10 * 1024 * 1024) return { ok: false, reason: 'file_too_large' };
    const content = await runBackupWorker('readText', { filePath });
    return { ok: true, fileName: path.basename(filePath), content };
  } catch { return { ok: false, reason: 'read_failed' }; }
});
ipcMain.handle('tools:open-text', async () => {
  try {
    const picked = await dialog.showOpenDialog(mainWindow, { title: 'Abrir anotação de texto', properties: ['openFile'], filters: [{ name: 'Arquivos de texto', extensions: ['txt'] }] });
    if (picked.canceled || !picked.filePaths?.[0]) return { ok: false, reason: 'cancelled' };
    const filePath = picked.filePaths[0], info = fs.statSync(filePath);
    if (path.extname(filePath).toLowerCase() !== '.txt') return { ok: false, reason: 'invalid_file_type' };
    if (!info.isFile() || info.size > 100 * 1024) return { ok: false, reason: 'text_too_large' };
    const content = (await runBackupWorker('readText', { filePath })).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    if (content.length > 10000) return { ok: false, reason: 'text_too_large' };
    return { ok: true, title: path.basename(filePath, path.extname(filePath)).slice(0, 120), content };
  } catch { return { ok: false, reason: 'read_failed' }; }
});
ipcMain.handle('tools:save-text', async (_event, titleValue, contentValue) => {
  const title = String(titleValue || 'Anotação').trim().slice(0, 120) || 'Anotação';
  const content = String(contentValue || '');
  if (content.length > 10000) return { ok: false, reason: 'text_too_large' };
  const safeName = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/g, '').slice(0, 80) || 'Anotacao';
  try {
    const result = await dialog.showSaveDialog(mainWindow, { title: 'Salvar anotação como texto', defaultPath: path.join(app.getPath('documents'), `${safeName}.txt`), filters: [{ name: 'Arquivo de texto', extensions: ['txt'] }] });
    if (result.canceled || !result.filePath) return { ok: false, reason: 'cancelled' };
    const filePath = path.extname(result.filePath).toLowerCase() === '.txt' ? result.filePath : `${result.filePath}.txt`;
    fs.writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 });
    return { ok: true, filePath };
  } catch { return { ok: false, reason: 'write_failed' }; }
});
ipcMain.handle('reminders:floating:get', (event) => event.sender===reminderFloaterWindow?.webContents?floatingReminderPayload():{total:0,items:[]});
ipcMain.handle('reminders:floating:action', (event, action, reminderId) => {
  if(event.sender!==reminderFloaterWindow?.webContents)return {ok:false,reason:'unauthorized_sender'};
  const id=String(reminderId||'').slice(0,80);
  const item=(Array.isArray(vaultMemory.reminders)?vaultMemory.reminders:[]).find(reminder=>reminder.id===id&&!reminder.completed);
  if(action==='hide'){reminderFloaterDismissed=true;reminderFloaterWindow?.hide();return {ok:true};}
  if(action==='open'){if(!mainWindow||mainWindow.isDestroyed())createMainWindow();showMainWindow();mainWindow?.webContents.send('reminder-open',{id,mode:'tab'});return {ok:true};}
  if(!item||!['toggle-reminder-pause','complete-reminder','delete-reminder','edit-reminder'].includes(action))return {ok:false,reason:'invalid_action'};
  sendReminderCommandToMain(action,id,action==='delete-reminder'||action==='edit-reminder');
  return {ok:true};
});
ipcMain.handle('reminders:notify', (_event, reminderId) => notifyReminder(String(reminderId || '').slice(0, 80)));
ipcMain.handle('reminders:show', () => { openReminderFloater(); return { ok: true, total: floatingReminderPayload().total }; });
ipcMain.handle('backup:export', async (_event, payload = {}, passphrase) => {
  if (blockedWhileLocked()) return blockedWhileLocked();
  if (typeof passphrase !== 'string' || passphrase.length < 12 || passphrase.length > 128) return { ok: false, reason: 'weak_passphrase' };
  try {
    const result = await dialog.showSaveDialog(mainWindow, { title: 'Exportar backup do painel', defaultPath: `painel-multisessao-backup-${new Date().toISOString().slice(0, 10)}.json`, filters: [{ name: 'Backup JSON', extensions: ['json'] }] });
    if (result.canceled || !result.filePath) return { ok: false, reason: 'cancelled' };
    const backup = {
      format: 'painel-multisessao-backup-data', version: 1, createdAt: new Date().toISOString(), appVersion: app.getVersion(),
      accounts: readAccounts().map(({ id, label, createdAt }) => ({ id, label, createdAt })),
      responses: cleanBackupResponses(payload.responses ?? vaultMemory.responses), reminders: cleanBackupReminders(payload.reminders ?? vaultMemory.reminders),
      activity: cleanBackupActivity(payload.activity ?? vaultMemory.activity), leads: cleanBackupLeads(vaultMemory.leads), notes: cleanBackupNotes(vaultMemory.notes),
      agenda: cleanProductivityItems(payload.agenda ?? vaultMemory.agenda, 500), notifications: cleanProductivityItems(payload.notifications ?? vaultMemory.notifications, 300), diagnostics: cleanProductivityItems(payload.diagnostics ?? vaultMemory.diagnostics, 50), whatsappSessionCookies: await exportWhatsAppSessionCookies()
    };
    backup.sessionStorage = await exportWhatsAppStorageSnapshots();
    const envelope = await runBackupWorker('encrypt', { data: backup, passphrase });
    if (Buffer.byteLength(JSON.stringify(envelope), 'utf8') > 5 * 1024 * 1024) return { ok: false, reason: 'backup_too_large' };
    const tempPath = `${result.filePath}.tmp-${process.pid}-${crypto.randomUUID()}`;
    try {
      await fs.promises.writeFile(tempPath, JSON.stringify(envelope, null, 2), { mode: 0o600, flag: 'wx' });
      await fs.promises.rename(tempPath, result.filePath);
    } catch (error) {
      await fs.promises.rm(tempPath, { force: true }).catch(() => {});
      throw error;
    }
    return { ok: true, filePath: result.filePath };
  }
  catch (error) { return { ok: false, reason: error.message }; }
});
ipcMain.handle('backup:restore', async (_event, passphrase) => {
  if (blockedWhileLocked()) return blockedWhileLocked();
  if (typeof passphrase !== 'string' || passphrase.length < 12 || passphrase.length > 128) return { ok: false, reason: 'weak_passphrase' };
  try {
    const picked = await dialog.showOpenDialog(mainWindow, { title: 'Selecionar backup', properties: ['openFile'], filters: [{ name: 'Backup JSON', extensions: ['json'] }] });
    if (picked.canceled || !picked.filePaths?.[0]) return { ok: false, reason: 'cancelled' };
    const info = await fs.promises.stat(picked.filePaths[0]);
    if (info.size > 5 * 1024 * 1024) return { ok: false, reason: 'backup_too_large' };
    const envelope = JSON.parse(await fs.promises.readFile(picked.filePaths[0], 'utf8'));
    const backup = await runBackupWorker('decrypt', { envelope, passphrase });
    if (backup.format !== 'painel-multisessao-backup-data' || backup.version !== 1 || !Array.isArray(backup.accounts)) return { ok: false, reason: 'invalid_backup' };
    const importedAccounts = backup.accounts.slice(0, MAX_ACCOUNTS).filter((item) => item && /^[a-f0-9-]{36}$/i.test(String(item.id || '')) && typeof item.label === 'string' && item.label.trim()).map((item) => ({ id: item.id.toLowerCase(), label: item.label.trim().slice(0, 60), createdAt: typeof item.createdAt === 'string' ? item.createdAt.slice(0, 40) : new Date().toISOString() }));
    const responses = cleanBackupResponses(backup.responses), reminders = cleanBackupReminders(backup.reminders), activity = cleanBackupActivity(backup.activity);
    const leads = Array.isArray(backup.leads) ? cleanBackupLeads(backup.leads) : cleanBackupLeads(vaultMemory.leads);
    const notes = Array.isArray(backup.notes) ? cleanBackupNotes(backup.notes) : cleanBackupNotes(vaultMemory.notes);
    const agenda = cleanProductivityItems(Array.isArray(backup.agenda) ? backup.agenda : vaultMemory.agenda, 500);
    const notifications = cleanProductivityItems(Array.isArray(backup.notifications) ? backup.notifications : vaultMemory.notifications, 300);
    const diagnostics = cleanProductivityItems(Array.isArray(backup.diagnostics) ? backup.diagnostics : vaultMemory.diagnostics, 50);
    const answer = await dialog.showMessageBox(mainWindow, {
      type: 'warning', title: 'Restaurar backup',
      message: `O backup contém ${importedAccounts.length} perfil(is), ${leads.length} lead(s), ${responses.length} resposta(s), ${reminders.length} lembrete(s) e ${notes.length} anotação(ões).`,
      detail: 'A restauração mescla perfis pelo identificador e substitui leads, anotações, respostas, lembretes e histórico. Um conjunto limitado de cookies WhatsApp é restaurado; IndexedDB completo, tokens internos e arquivos de extensões ainda não fazem parte do backup e podem exigir novo QR Code. Se o cofre atual estiver ilegível, o arquivo original será arquivado antes da recuperação.',
      buttons: ['Cancelar', 'Restaurar'], defaultId: 0, cancelId: 0
    });
    if (answer.response !== 1) return { ok: false, reason: 'cancelled' };
    const existing = readAccounts(), merged = [...existing];
    for (const item of importedAccounts) {
      const match = merged.find((account) => account.id === item.id);
      if (match) match.label = item.label;
      else merged.push({ ...item, connected: false, extensions: [] });
    }
    if (merged.length > MAX_ACCOUNTS) return { ok: false, reason: 'account_limit_conflict' };
    const current = vaultMemory;
    const savedVault = await writeVaultFromExplicitRestore({
      ...current, contacts: Array.isArray(current.contacts) ? current.contacts : [], campaigns: Array.isArray(current.campaigns) ? current.campaigns : [],
      webhookUrl: typeof current.webhookUrl === 'string' ? current.webhookUrl : '', responses, reminders, activity, leads, notes, agenda, notifications, diagnostics
    });
    if (!savedVault.ok) return savedVault;
    writeAccounts(merged);
    await restoreWhatsAppSessionCookies(backup.whatsappSessionCookies);
    await restoreWhatsAppStorageSnapshots(backup.sessionStorage);
    refreshTrayMenu();
    return { ok: true, accounts: readAccounts(), responses, reminders, activity, leads, notes, agenda, notifications, diagnostics };
  } catch (error) { return { ok: false, reason: error.message || 'invalid_backup' }; }
});
ipcMain.handle('updates:check', async () => {
  const result = getUpdater();
  if (!result.ok) return result;
  try { await result.updater.checkForUpdates(); return { ok: true }; }
  catch (error) { return { ok: false, reason: String(error?.message || error).slice(0, 300) }; }
});
ipcMain.handle('updates:download', async () => {
  const result = getUpdater();
  if (!result.ok) return result;
  try { await result.updater.downloadUpdate(); return { ok: true }; }
  catch (error) { return { ok: false, reason: String(error?.message || error).slice(0, 300) }; }
});
ipcMain.handle('updates:install', () => {
  const result = getUpdater();
  if (!result.ok) return result;
  try { result.updater.quitAndInstall(false, true); return { ok: true }; }
  catch (error) { return { ok: false, reason: String(error?.message || error).slice(0, 300) }; }
});

app.whenReady().then(() => {
  if (!hasSingleInstanceLock) return;
  readAppPreferences();
  if (process.platform === 'win32' && app.isPackaged) app.setLoginItemSettings({ openAtLogin: appPreferences.startWithWindows, path: process.execPath });
  applyPowerPreference();
  viewLayout = readLayout();
  vaultMemory = readVault() || vaultMemory;
  createMainWindow();
  nativeTheme.on('updated', () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('system-theme', nativeTheme.shouldUseDarkColors ? 'dark' : 'light'); });
  startMemoryGuard();
  startIdleGuard();
  ensureTray();
  syncReminderFloater();
  app.on('activate', () => { if (!mainWindow || mainWindow.isDestroyed()) createMainWindow(); else showMainWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin' && !appPreferences.closeToTray) app.quit(); });
app.on('before-quit', () => {
  void flushAccountsWrites();
  forceQuit = true;
  if(reminderFloaterWindow&&!reminderFloaterWindow.isDestroyed()){disposingReminderFloater=true;reminderFloaterWindow.destroy();reminderFloaterWindow=null;}
  if (powerSaveBlockerId !== null) { try { powerSaveBlocker.stop(powerSaveBlockerId); } catch {} powerSaveBlockerId = null; }
  for (const record of sessionRecoveryAttempts.values()) if (record?.timer) clearTimeout(record.timer);
  if (memoryGuardTimer) { clearInterval(memoryGuardTimer); memoryGuardTimer = null; }
  if (idleGuardTimer) { clearInterval(idleGuardTimer); idleGuardTimer = null; }
  for (const timer of sessionStatusPollers.values()) clearInterval(timer);
});
