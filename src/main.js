const { app, BrowserWindow, WebContentsView, ipcMain, session, desktopCapturer, safeStorage, dialog, Menu, Notification, clipboard, Tray, nativeImage, powerSaveBlocker, systemPreferences, shell, screen, nativeTheme, globalShortcut } = require('electron');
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
const { PROTOCOL: CONVERSATION_PROTOCOL, parseConversationLink, findConversationLink, parseWhatsAppChatLink, conversationUrl } = require('./conversation-link');
const crmSync = require('./crm-sync');
const crmPanel = require('./crm-panel');
const chatTools = require('./chat-tools');
const { createRecordingStore, MAX_RECORDING_BYTES } = require('./recording-store');
const panelPlus = require('./panel-plus');
const panelItems = require('./panel-items');
const { cleanBackupResponses, cleanBackupReminders, cleanBackupActivity, cleanBackupLeads, cleanBackupNotes, cleanProductivityItems, BACKUP_DATA_FORMAT, BACKUP_VERSION, BACKUP_MAX_ENCRYPTED_BYTES, BACKUP_SNAPSHOT_FILE, cleanBackupAccount, cleanCookieGroups, cleanSessionStorageEntry, cleanQuickLinks, cleanQuickLinkGroups, cleanAutomationRules, cleanShortcuts, cleanStringList, cleanLayoutPresets, cleanAppPreferences, cleanViewLayout, normalizeBackupData, mergeBackupAccounts } = require('./backup-format');
const { recoveryDelay, canRecover, isTransientNavigationError, safeReadClipboardText, sampleFrameDarkness, isLikelyBlankFrame, isConversationPaneBlank, describeConversationBlank, boundsEqual, shouldSwitchToDesktopOnUrlPaste, shouldRefreshAfterLongUrlPaste, shouldCheckBlankPaneAfterUrlPaste, isHttpUrl, isLongHttpUrl, decideBlankPaneAction, attributeMemoryByPid, buildWhatsAppHealthCheckScript, decideWhatsAppHealth, restoreSessionsInBatches } = require('./session-health');
const hasSingleInstanceLock = app.requestSingleInstanceLock();
// Log em arquivo (além do console): %APPDATA%\<nome-do-app>\logs\painel.log,
// com rotação de ~1 MB (1 backup). O caminho é resolvido sob demanda porque
// `dataPath` depende de `app.getPath('userData')`.
const logger = createLogger('main', { filePath: () => dataPath(path.join('logs', 'painel.log')) });
function getLogFilePath() { try { return dataPath(path.join('logs', 'painel.log')); } catch { return ''; } }
let mainWindow;
let reminderFloaterWindow = null;
let reminderFloaterDismissed = false;
let disposingReminderFloater = false;
let pendingConversationRequest = findConversationLink(process.argv);
function deliverConversationRequest(request) {
  if (!request) return;
  pendingConversationRequest = request;
  showMainWindow();
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) {
    mainWindow.webContents.send('open-conversation-request', request);
    pendingConversationRequest = null;
  }
}
if (!hasSingleInstanceLock) app.quit();
else {
  try {
    // Portable: registra o protocolo apontando para o .exe portable
    // (PORTABLE_EXECUTABLE_FILE), nao para a copia temporaria extraida.
    const portableExe = process.env.PORTABLE_EXECUTABLE_FILE;
    if (process.platform === 'win32' && portableExe) app.setAsDefaultProtocolClient(CONVERSATION_PROTOCOL, portableExe);
    else app.setAsDefaultProtocolClient(CONVERSATION_PROTOCOL);
  } catch {}
  app.on('second-instance', (_event, argv) => {
    const request = findConversationLink(argv);
    if (request) deliverConversationRequest(request);
    else showMainWindow();
  });
  app.on('open-url', (event, url) => {
    const request = parseConversationLink(url);
    if (request) { event.preventDefault(); deliverConversationRequest(request); }
  });
}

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
// Verificação de painel preto fora do fluxo de paste: ~2 s após a carga,
// ~1,2 s ao exibir a sessão e watchdog lento de 30 s só para a vista ativa
// (capturePage a cada 7 s por sessão seria pesado demais).
const BLACK_PANE_LOAD_CHECK_DELAY_MS = 2000;
const BLACK_PANE_VISIBLE_CHECK_DELAY_MS = 1200;
const BLACK_PANE_PASTE_CHECK_DELAY_MS = 1200;
const BLACK_PANE_WATCHDOG_INTERVAL_MS = 30000;
// Tempo para a repintura leve assentar antes da recaptura do frame.
const BLACK_PANE_REPAINT_SETTLE_MS = 600;
// O painel preto é um problema de composição da WebContentsView. Reload
// automático destrói a conversa e pode recriar o loop ao gerar prévia de URL.
// Falhas reais continuam cobertas por did-fail-load/render-process-gone.
const BLACK_PANE_AUTO_RELOAD_ENABLED = false;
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
// Integração CRM (0.22.32) + modo silencioso espelhado do renderer: o main é
// quem dispara a notificação do SO, então precisa saber quais perfis estão
// silenciados (a preferência continua editável na Inbox unificada).
const mutedNotificationAccountIds = new Set();
const sessionDropAlertAt = new Map();
const lastOsNotificationAt = new Map();
const crmObservedChats = new Map(); // `${accountId}|${phone}` -> estado observado
const crmSentEventKeys = new Map();
// Aba CRM (0.22.34): contexto da conversa aberta/mensagem nova por sessão,
// para casar telefone legível com a ficha. Só nome/telefone observados —
// preview de mensagem nunca vai para o renderer por este canal.
const crmOpenChatByAccount = new Map(); // accountId -> nome/título observado
const crmUnreadSavedChats = new Map(); // `${accountId}|${nome}` -> último preview não lido
let crmLinksCache = null;
let batchGuardCache = null;
let crmConfigCache = null;
let crmQueueCache = null;
let crmFlushTimer = null;
let crmFlushing = false;
let crmLastResult = null;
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
const pasteLayoutTimers = new Map();
const pasteRefreshTimers = new Map();
const blackPaneCheckTimers = new Map();
const blackPaneWatchdogTimers = new Map();
let mainProcessLocked = false;
let activeAccountId = null;
let activeAccountIds = [];
let activePopupAccountId = null;
let workspaceVisible = false;
let workspaceBoundsTimer = null;
let viewLayout = { mode: 'desktop', width: 430, height: 680, x: 0.5, y: 0.3, gap: 8, zoomByAccount: {} };
let chromeLayout = { sidebarCollapsed: false, topbarCollapsed: false, workspaceToolsCollapsed: false, focusMode: false };
let tray = null;
let forceQuit = false;
let appQuitting = false;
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
    let suspended = 0;
    // Uma sessão por vez (a inativa mais pesada), reavaliando o total:
    // nunca suspender a ativa nem derrubar várias de uma vez.
    while (totalMemoryMb() > limit) {
      const metrics = app.getAppMetrics().map((item) => ({ pid: item.pid, memoryMb: Math.round((Number(item.memory?.workingSetSize) || 0) / 1024) }));
      const viewPids = new Map();
      for (const [accountId, view] of waViews) {
        try { if (view && !view.webContents.isDestroyed()) viewPids.set(accountId, view.webContents.getProcessId()); } catch {}
      }
      const byAccount = attributeMemoryByPid(metrics, viewPids);
      const sessions = [...waViews.keys()].map((id) => ({ accountId: id, memoryMb: byAccount[id]?.memoryMb || 0, isActive: protectedIds.has(id) }));
      const candidate = panelPlus.pickMemorySuspensionCandidate(sessions, limit, totalMemoryMb());
      if (!candidate) break;
      const decision = panelPlus.decideSessionRecovery({ reason: 'memory', memoryMb: totalMemoryMb(), memoryLimitMb: limit, isActive: false });
      if (decision.action !== 'suspend-inactive') break;
      const result = suspendWhatsAppView(candidate);
      if (!result?.ok) break;
      suspended++;
      logger.info('memory_guard_suspended', { accountId: candidate, totalMb: totalMemoryMb(), limitMb: limit });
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
    mainWindow.setTitle(total ? `Painel Multi-sessão · ${total} ${total === 1 ? 'não lida' : 'não lidas'}` : 'Painel Multi-sessão');
  }
  if (tray) {
    tray.setToolTip(total ? `Painel Multi-sessão · ${total} mensagem(ns) não lida(s)` : 'Painel Multi-sessão');
    const icon = total ? nativeImage.createFromBuffer(makeIconPng(total)) : nativeImage.createFromBuffer(makeIconPng());
    tray.setImage(icon);
  }
}
function refreshTrayMenu() {
  if (!tray) return;
  // Com o painel bloqueado, a bandeja não expõe nomes de perfis nem contagem
  // de lembretes (Fase 3, A-02): só abrir o painel e sair.
  if (mainProcessLocked) {
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Abrir painel', click: showMainWindow },
      { type: 'separator' },
      { label: 'Sair completamente', click: () => { forceQuit = true; app.quit(); } }
    ]));
    return;
  }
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
// Aplica as preferências vindas de um backup (Fase 4, M-02). Diferente de
// `updatePreferences`, não rejeita o lote inteiro por um campo inválido:
// os valores já passaram por `cleanAppPreferences`, e o
// `startWithWindows` que não pode ser aplicado nesta máquina é ignorado
// (mantém o valor atual) em vez de abortar a restauração.
function applyRestoredPreferences(prefs) {
  if (!prefs || typeof prefs !== 'object') return { ok: true, skipped: true };
  const next = { ...appPreferences };
  for (const key of ['closeToTray', 'preventSleep', 'autoSuspendInactive', 'restoreSessionsOnLaunch']) if (Object.hasOwn(prefs, key)) next[key] = Boolean(prefs[key]);
  if (Object.hasOwn(prefs, 'startWithWindows')) {
    if (prefs.startWithWindows && (process.platform !== 'win32' || !app.isPackaged)) { /* mantém o valor atual */ }
    else next.startWithWindows = Boolean(prefs.startWithWindows);
  }
  if (Object.hasOwn(prefs, 'autoSuspendAfterMinutes')) next.autoSuspendAfterMinutes = prefs.autoSuspendAfterMinutes;
  if (Object.hasOwn(prefs, 'lockAfterMinutes')) next.lockAfterMinutes = prefs.lockAfterMinutes;
  if (Object.hasOwn(prefs, 'memoryLimitMb')) next.memoryLimitMb = prefs.memoryLimitMb;
  if (Object.hasOwn(prefs, 'updateFeed')) next.updateFeed = prefs.updateFeed;
  if (Object.hasOwn(prefs, 'memoryPolicyVersion')) next.memoryPolicyVersion = prefs.memoryPolicyVersion;
  appPreferences = next;
  const saved = writeAppPreferences(); applyPowerPreference(); refreshTrayMenu();
  return saved ? { ok: true } : { ok: false, reason: 'save_failed' };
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
// Escrita síncrona e atômica de accounts.json, usada pela restauração
// (A-04): o caminho com debounce não dá sinal de sucesso/falha, e a
// restauração precisa saber se a escrita aconteceu antes de prosseguir.
function writeAccountsNow(accounts) {
  accountsCache = Array.isArray(accounts) ? accounts : [];
  accountsWritePending = null;
  clearTimeout(accountsWriteTimer);
  accountsWriteTimer = null;
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    const target = dataPath('accounts.json'), tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(accountsCache, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, target);
    return true;
  } catch { return false; }
}

function blockedWhileLocked() { return mainProcessLocked ? { ok: false, reason: 'app_locked' } : null; }

// Gate central (Fase 3, A-02): envolve handlers IPC que leem ou alteram estado.
// Uso: ipcMain.handle('canal', withLockGate((event, ...) => ...)). Sem ele, um
// handler novo pode voltar a expor dados com o painel bloqueado.
function withLockGate(fn) { return (...args) => blockedWhileLocked() || fn(...args); }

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

// ===== Integração CRM (Painel -> CRM, 0.22.32) =====
// Config em crm-integration.json; o segredo só existe cifrado via
// safeStorage (nunca texto puro em disco/log/IPC de leitura). Fila offline
// em crm-queue.json (eventos, sem segredo), retry com backoff. Desligável:
// enabled=false não observa nem envia (fila preservada para religar).
function readCrmConfig() {
  if (crmConfigCache) return crmConfigCache;
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(dataPath('crm-integration.json'), 'utf8')) || {}; } catch {}
  crmConfigCache = {
    enabled: saved.enabled === true,
    url: crmSync.validateCrmUrl(saved.url).ok ? saved.url : crmSync.DEFAULT_CRM_URL,
    secretEncrypted: typeof saved.secretEncrypted === 'string' ? saved.secretEncrypted : ''
  };
  return crmConfigCache;
}
function writeCrmConfig() {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    const target = dataPath('crm-integration.json'), temp = `${target}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(readCrmConfig(), null, 2), { mode: 0o600 });
    fs.renameSync(temp, target);
    return true;
  } catch { return false; }
}
function crmSecret() {
  const { secretEncrypted } = readCrmConfig();
  if (!secretEncrypted || !secureStoreAvailable()) return '';
  try { return safeStorage.decryptString(Buffer.from(secretEncrypted, 'base64')); } catch { return ''; }
}
function crmPublicStatus() {
  const config = readCrmConfig();
  return {
    enabled: config.enabled, url: config.url, defaultUrl: crmSync.DEFAULT_CRM_URL,
    panelUrl: crmPanel.derivePanelApiUrl(config.url),
    hasSecret: Boolean(config.secretEncrypted), secureStorageAvailable: secureStoreAvailable(),
    queueLength: readCrmQueue().length, lastResult: crmLastResult,
    connection: panelPlus.crmConnectionState({ hasSecret: Boolean(config.secretEncrypted), enabled: config.enabled }, crmLastResult)
  };
}
function readCrmQueue() {
  if (crmQueueCache) return crmQueueCache;
  try {
    const parsed = JSON.parse(fs.readFileSync(dataPath('crm-queue.json'), 'utf8'));
    crmQueueCache = Array.isArray(parsed) ? parsed.filter((item) => item && item.event).slice(-crmSync.MAX_QUEUE) : [];
  } catch { crmQueueCache = []; }
  return crmQueueCache;
}
function writeCrmQueue() {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    const target = dataPath('crm-queue.json'), temp = `${target}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(readCrmQueue()), { mode: 0o600 });
    fs.renameSync(temp, target);
  } catch {}
}
async function postCrmPayload(payload) {
  const config = readCrmConfig();
  const secret = crmSecret();
  if (!secret) return { ok: false, reason: 'secret_missing' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(config.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-painel-secret': secret },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    return { ok: response.ok, status: response.status, reason: response.ok ? '' : `http_${response.status}` };
  } catch (error) {
    return { ok: false, reason: error?.name === 'AbortError' ? 'timeout' : 'network_error' };
  } finally { clearTimeout(timer); }
}
// Aba CRM (0.22.34): POST /api/painel-crm na mesma origem da URL
// configurada. Fail-closed: sem integração ativa ou sem segredo, nada sai.
// O segredo só existe aqui no main (header x-painel-secret); o renderer
// recebe apenas a resposta sanitizada por crm-panel.js. Log só com
// ação/ok/status — nunca segredo, telefone, nome ou texto de nota.
async function callCrmPanel(action, input) {
  const built = crmPanel.buildPanelPayload(action, input);
  if (!built.ok) return { ok: false, reason: built.reason };
  const config = readCrmConfig();
  if (!config.enabled) return { ok: false, reason: 'integration_disabled' };
  const secret = crmSecret();
  if (!secret) return { ok: false, reason: 'secret_missing' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(crmPanel.derivePanelApiUrl(config.url), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-painel-secret': secret },
      body: JSON.stringify(built.payload),
      signal: controller.signal
    });
    let body = null;
    try { body = JSON.parse(await response.text()); } catch { body = null; }
    const result = crmPanel.parsePanelResponse(action, response.status, body);
    logger.info('crm_panel_call', { action: String(action || ''), ok: result.ok, status: response.status });
    return result;
  } catch (error) {
    const reason = error?.name === 'AbortError' ? 'timeout' : 'network_error';
    logger.info('crm_panel_call', { action: String(action || ''), ok: false, status: null, reason });
    return { ok: false, reason };
  } finally { clearTimeout(timer); }
}
// Avisa o renderer do contexto (conversa aberta/mensagem nova) para a aba
// CRM casar o telefone legível com a ficha. Sem preview, sem segredo.
// ===== Vínculo contato salvo <-> ficha CRM (item 8) =====
// Persistido local (crm-links.json): conversa observada -> ficha
// confirmada manualmente. Sem telefone inventado, sem segredo.
function readCrmLinks() {
  if (crmLinksCache) return crmLinksCache;
  try {
    const parsed = JSON.parse(fs.readFileSync(dataPath('crm-links.json'), 'utf8'));
    crmLinksCache = (Array.isArray(parsed) ? parsed : []).map(panelPlus.normalizeLink).filter(Boolean).slice(-panelPlus.MAX_LINKS);
  } catch { crmLinksCache = []; }
  return crmLinksCache;
}
function writeCrmLinks() {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    const target = dataPath('crm-links.json'), temp = `${target}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(readCrmLinks(), null, 2), { mode: 0o600 });
    fs.renameSync(temp, target);
    return true;
  } catch { return false; }
}
// ===== Guarda de disparo (item 10): não-contatar + espaçamento =====
function readBatchGuard() {
  if (batchGuardCache) return batchGuardCache;
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(dataPath('batch-guard.json'), 'utf8')) || {}; } catch {}
  batchGuardCache = {
    doNotContact: panelPlus.normalizeDoNotContact(saved.doNotContact),
    spacingSeconds: panelPlus.cleanSpacingSeconds(saved.spacingSeconds)
  };
  return batchGuardCache;
}
function writeBatchGuard() {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    const target = dataPath('batch-guard.json'), temp = `${target}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(readBatchGuard(), null, 2), { mode: 0o600 });
    fs.renameSync(temp, target);
    return true;
  } catch { return false; }
}
// ===== Documentos da ficha (item 3) =====
// Arquivo fica local, em userData/documentos/<fichaId>/, com índice
// documentos.json. Conteúdo nunca vai para log; a nota no CRM leva só
// checklist/legibilidade estimada. A API do painel não recebe upload.
function readDocumentIndex() {
  try {
    const parsed = JSON.parse(fs.readFileSync(dataPath('documentos.json'), 'utf8'));
    return Array.isArray(parsed) ? parsed.filter((item) => item && item.fichaId && item.fileName).slice(-1000) : [];
  } catch { return []; }
}
function writeDocumentIndex(index) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    const target = dataPath('documentos.json'), temp = `${target}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(index.slice(-1000), null, 2), { mode: 0o600 });
    fs.renameSync(temp, target);
    return true;
  } catch { return false; }
}
function notifyCrmConversationContext(payload) {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isLoading()) return;
  mainWindow.webContents.send('crm-conversation-context', payload);
}
function scheduleCrmFlush(delayMs = 0) {
  if (crmFlushTimer) clearTimeout(crmFlushTimer);
  crmFlushTimer = setTimeout(() => { crmFlushTimer = null; void flushCrmQueue(); }, Math.max(0, delayMs));
  crmFlushTimer.unref?.();
}
async function flushCrmQueue() {
  if (crmFlushing || !readCrmConfig().enabled) return;
  const queue = readCrmQueue();
  if (!queue.length) return;
  const head = queue[0];
  const waitMs = (Number(head.nextAttemptAt) || 0) - Date.now();
  if (waitMs > 0) { scheduleCrmFlush(waitMs); return; }
  crmFlushing = true;
  try {
    const result = await postCrmPayload(head.event);
    crmLastResult = { ok: result.ok, event: head.event.event, status: result.status || null, reason: result.reason || '', at: new Date().toISOString() };
    // Log sem segredo, sem preview, sem telefone completo.
    logger.info('crm_sync_send', { event: head.event.event, ok: result.ok, status: result.status || null, reason: result.reason || '' });
    crmQueueCache = crmSync.applySendResult(readCrmQueue(), result.ok);
    writeCrmQueue();
    if (readCrmQueue().length) scheduleCrmFlush(result.ok ? 250 : crmSync.retryDelayMs(head.attempts));
  } finally { crmFlushing = false; }
}
function enqueueCrmEvent(event) {
  if (!event || !readCrmConfig().enabled) return false;
  if (!crmSync.shouldSendEvent(crmSentEventKeys, event)) return false;
  crmQueueCache = crmSync.enqueueEvent(readCrmQueue(), event);
  writeCrmQueue();
  scheduleCrmFlush(0);
  return true;
}
// Observer: roda no poll de health já existente, só com a sessão conectada.
// Somente leitura do DOM da lista; sem clique/envio/mídia. Telefone e
// etiqueta ilegíveis simplesmente não geram evento (nada é inventado).
async function observeChatsForCrm(accountId, view) {
  if (!readCrmConfig().enabled) return;
  let chats;
  try { chats = await view.webContents.executeJavaScript(crmSync.buildWhatsAppObserverScript()); }
  catch { return; }
  if (!Array.isArray(chats)) return;
  const account = readAccounts().find((item) => item.id === accountId);
  const sessionPhone = crmSync.accountPhone(account) || '';
  const sessionLabel = account?.label || '';
  const now = Date.now();
  for (const chat of chats.slice(0, 40)) {
    const phone = crmSync.extractPhoneFromText(chat?.name || '');
    if (!phone) {
      // Contato salvo: DOM não expõe o número — nenhum evento é enviado e
      // nenhum telefone é inventado. Mensagem nova aqui só marca o contexto
      // da aba CRM como "sem telefone legível, busque manualmente".
      const savedName = String(chat?.name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      const savedPreview = crmSync.truncatePreview(chat?.preview);
      if (savedName && chat.unread && savedPreview
        && crmUnreadSavedChats.get(`${accountId}|${savedName}`) !== savedPreview) {
        crmUnreadSavedChats.set(`${accountId}|${savedName}`, savedPreview);
        if (crmUnreadSavedChats.size > 500) crmUnreadSavedChats.clear();
        const link = panelPlus.findLink(readCrmLinks(), accountId, savedName);
        notifyCrmConversationContext({ source: 'message_new', accountId, name: savedName, phone: '', link });
      }
      continue;
    }
    const labels = panelItems.desiredLabels(crmSync.cleanLabels(chat.labels), chat.preview).desired; // item 3: completa Cliente Tráfego pago + campanha + Atendimento
    const preview = crmSync.truncatePreview(chat.preview);
    const direction = chat.direction === 'out' ? 'out' : 'unknown';
    const key = `${accountId}|${phone}`;
    const previous = crmObservedChats.get(key);
    const base = { phone, name: phone ? '' : String(chat.name || ''), sessionPhone, sessionLabel, labels, lastMessagePreview: preview, ts: now };
    if (!previous) {
      const state = { labelsKey: labels.join('|'), preview, lastDirection: direction, lastOutAt: 0, lastInAt: 0, followupSentFor: 0 };
      crmObservedChats.set(key, state);
      // Linha de base: histórico só de conversa já etiquetada (lead do CRM);
      // não-lida antiga não vira message_new retroativo.
      if (labels.length) enqueueCrmEvent(crmSync.buildCrmEvent({ ...base, event: 'history' }));
      continue;
    }
    const previewChanged = preview && preview !== previous.preview;
    if (previewChanged && direction === 'out') { previous.lastOutAt = now; previous.lastDirection = 'out'; }
    if (previewChanged && direction !== 'out' && chat.unread) {
      previous.lastInAt = now; previous.lastDirection = 'in';
      enqueueCrmEvent(crmSync.buildCrmEvent({ ...base, event: 'message_new' }));
      // Telefone legível: a aba CRM casa com a ficha (busca por telefone).
      notifyCrmConversationContext({ source: 'message_new', accountId, name: '', phone });
    }
    if (labels.join('|') !== previous.labelsKey) {
      enqueueCrmEvent(crmSync.buildCrmEvent({ ...base, event: 'label_status' }));
    }
    previous.labelsKey = labels.join('|');
    if (preview) previous.preview = preview;
    if (crmSync.shouldEmitFollowup({ labels, lastDirection: previous.lastDirection, lastOutAt: previous.lastOutAt, lastInAt: previous.lastInAt, followupSentFor: previous.followupSentFor, now })) {
      previous.followupSentFor = previous.lastOutAt;
      enqueueCrmEvent(crmSync.buildCrmEvent({ ...base, event: 'followup_due' }));
    }
  }
  // Conversa aberta nesta sessão (cabeçalho, somente leitura): mudou o
  // título, a aba CRM casa o telefone legível — ou marca "sem telefone
  // legível" quando é contato salvo (só nome no cabeçalho).
  try {
    const openName = String(await view.webContents.executeJavaScript(crmPanel.buildOpenChatScript()) || '')
      .replace(/\s+/g, ' ').trim().slice(0, 120);
    if (openName && crmOpenChatByAccount.get(accountId) !== openName) {
      crmOpenChatByAccount.set(accountId, openName);
      const openPhone = crmSync.extractPhoneFromText(openName) || '';
      notifyCrmConversationContext({
        source: 'open_chat', accountId, name: openName, phone: openPhone,
        link: openPhone ? null : panelPlus.findLink(readCrmLinks(), accountId, openName)
      });
    } else if (!openName) crmOpenChatByAccount.delete(accountId);
  } catch {}
}
function originOf(value) { try { return new URL(value).origin; } catch { return ''; } }
function openExternalUrl(value) {
  // Link de conversa do WhatsApp (wa.me/api.whatsapp) não sai para o
  // navegador/app externo: vira seletor de sessão dentro do painel.
  const chat = parseWhatsAppChatLink(value);
  if (chat) { deliverConversationRequest(chat); return true; }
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
  const drop = panelItems.sessionDropAlert({ previousState: previous?.state, state, accountLabel: readAccounts().find((item) => item.id === accountId)?.label, lastAlertAt: sessionDropAlertAt.get(accountId) || 0 });
  if (drop) sessionDropAlertAt.set(accountId, drop.at);
  if ((payload.alert || drop) && Notification.isSupported() && mainWindow && !mainWindow.isDestroyed() && (!mainWindow.isFocused() || mainWindow.isMinimized())) {
    const label = readAccounts().find((item) => item.id === accountId)?.label || 'Perfil WhatsApp';
    const notification = new Notification(drop ? { title: drop.title, body: drop.body } : { title: 'Alerta de sessão WhatsApp', body: `${label}: ${payload.detail}` });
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
  const shouldNotify = next > previous && (activeAccountId !== accountId || !workspaceVisible || !mainWindow || !mainWindow.isFocused() || mainWindow.isMinimized())
    && crmSync.shouldNotifyNewMessage({ muted: mutedNotificationAccountIds.has(accountId), lastNotifiedAt: lastOsNotificationAt.get(accountId) });
  if (shouldNotify && Notification.isSupported()) {
    lastOsNotificationAt.set(accountId, Date.now());
    const notification = new Notification({ title: `${label} · nova mensagem`, body: next > 1 ? `${next} conversas não lidas` : 'Há uma conversa não lida.' });
    notification.on('click', () => { showMainWindow(); mainWindow?.webContents.send('unread-open', accountId); });
    notification.show();
  }
}
async function inspectWhatsAppStatus(accountId, view) {
  if (!view || view.webContents.isDestroyed() || view.webContents.isLoading()) return;
  const startedAt = Date.now();
  if (['error', 'exhausted'].includes(sessionStatuses.get(accountId)?.state)) return;
  try {
    const detected = await view.webContents.executeJavaScript(buildWhatsAppHealthCheckScript());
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
        const leadAlert = panelItems.classifyLeadAlert({ accountId, contact, message, labels: chat.labels });
        if (Notification.isSupported() && (!mainWindow || !mainWindow.isFocused() || mainWindow.isMinimized())
          && (leadAlert.isLead || crmSync.shouldNotifyNewMessage({ muted: mutedNotificationAccountIds.has(accountId), lastNotifiedAt: lastOsNotificationAt.get(accountId) }))) {
          lastOsNotificationAt.set(accountId, Date.now());
          const notification = new Notification({ title: leadAlert.isLead ? leadAlert.title : `${label} · nova mensagem`, body: `${contact}: ${message}` });
          notification.on('click', () => { showMainWindow(); mainWindow?.webContents.send('unread-open', accountId); });
          notification.show();
        }
      }
    }
    const healthState = decideWhatsAppHealth(detected);
    if (healthState === 'connected') void observeChatsForCrm(accountId, view);
    if (healthState === 'qr') publishSessionStatus(accountId, 'qr', 'QR disponível; escaneie com o WhatsApp do celular', true);
    else if (healthState === 'connected') publishSessionStatus(accountId, 'connected', 'Lista de conversas visível nesta sessão');
    else {
      // Nenhum seletor casou e não há QR: registrar antes de publicar
      // "ready", para o "ready" silencioso não esconder uma mudança de
      // DOM do WhatsApp Web (o polling de 7 s e o backoff de 5 tentativas
      // continuam os mesmos).
      logger.warn('session_health_no_match', { accountId, matched: { qr: Boolean(detected?.qr), chatList: Boolean(detected?.chatList), received: Number(detected?.messageStats?.received) || 0, sent: Number(detected?.messageStats?.sent) || 0 } });
      publishSessionStatus(accountId, 'ready', 'WhatsApp Web carregado; confira se há QR ou se o login já está ativo');
    }
  } catch (error) {
    logger.warn('session_health_check_failed', { accountId, error: error?.message || String(error) });
    publishSessionStatus(accountId, 'error', 'A sessão não respondeu ao health check; reconexão controlada agendada', true);
    scheduleSessionRecovery(accountId, 'unresponsive');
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
// Electron normalmente retorna string em clipboard.readText(), mas validamos o tipo
// para que uma resposta inesperada da API nunca derrube o processo principal.
function readClipboardTextSafely() {
  return safeReadClipboardText(clipboard?.readText?.bind(clipboard));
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
function normalizeProxySettings(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return { url: '' };
  try {
    const parsed = new URL(raw);
    if (!['http:', 'https:', 'socks4:', 'socks5:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) return { url: '' };
    return { url: `${parsed.protocol}//${parsed.host}` };
  } catch { return { url: '' }; }
}
async function applyAccountProxy(accountId, accountSession) {
  const account = readAccounts().find((item) => item.id === normalizeId(accountId));
  const proxy = normalizeProxySettings(account?.proxy?.url);
  try {
    await accountSession.setProxy(proxy.url ? { proxyRules: proxy.url, proxyBypassRules: '<local>' } : { mode: 'direct' });
    return { ok: true, proxy: proxy.url };
  } catch (error) {
    logger.warn('session_proxy_apply_failed', { accountId, message: String(error?.message || error).slice(0, 200) });
    return { ok: false, reason: 'proxy_apply_failed' };
  }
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
  if (workspaceVisible && !workspaceBoundsTimer) {
    workspaceBoundsTimer = setInterval(() => { if (workspaceVisible) updateViewBounds(); }, 500);
    workspaceBoundsTimer.unref?.();
  } else if (!workspaceVisible && workspaceBoundsTimer) {
    clearInterval(workspaceBoundsTimer);
    workspaceBoundsTimer = null;
  }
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
  // Reconciliação por comparação: reaplicar limites idênticos a cada 500 ms
  // cutuca a superfície nativa sem necessidade — e um resize síncrono no
  // meio da geração da prévia de link já foi a causa raiz da 0.22.15. Se
  // getBounds falhar, reaplica como antes (não muda o comportamento).
  for (const [id, view] of waViews) {
    if (view.webContents.isDestroyed()) continue;
    const nextBounds = workspaceVisible && boundsById.has(id) ? boundsById.get(id) : { x: 0, y: 0, width: 0, height: 0 };
    let sameBounds = false;
    try { sameBounds = boundsEqual(view.getBounds(), nextBounds); } catch {}
    if (!sameBounds) view.setBounds(nextBounds);
    const zoom = Number(viewLayout.zoomByAccount?.[id]);
    const nextZoom = Number.isFinite(zoom) ? Math.max(0.5, Math.min(2, zoom)) : 1;
    try { if (view.webContents.getZoomFactor() !== nextZoom) view.webContents.setZoomFactor(nextZoom); } catch {}
  }
  for (const [id, popupView] of popupViews) {
    if (popupView.webContents.isDestroyed()) continue;
    const bounds = boundsById.get(id);
    let nextPopupBounds;
    if (workspaceVisible && id === activePopupAccountId && bounds) {
      const popupWidth = Math.min(bounds.width, 440);
      const popupHeight = Math.min(bounds.height, 760);
      nextPopupBounds = { x: bounds.x + bounds.width - popupWidth, y: bounds.y + Math.max(0, Math.round((bounds.height - popupHeight) / 2)), width: popupWidth, height: popupHeight };
    } else nextPopupBounds = { x: 0, y: 0, width: 0, height: 0 };
    let samePopupBounds = false;
    try { samePopupBounds = boundsEqual(popupView.getBounds(), nextPopupBounds); } catch {}
    if (!samePopupBounds) popupView.setBounds(nextPopupBounds);
  }
}
function scheduleDesktopLayoutAfterUrlPaste(accountId, view) {
  const id = normalizeId(accountId);
  if (!id || !view || view.webContents.isDestroyed()) return;
  const previousTimer = pasteLayoutTimers.get(id);
  if (previousTimer) clearTimeout(previousTimer);
  const timer = setTimeout(() => {
    pasteLayoutTimers.delete(id);
    if (!mainWindow || mainWindow.isDestroyed() || view.webContents.isDestroyed()) return;
    if (viewLayout.mode !== 'desktop') {
      viewLayout.mode = 'desktop';
      persistLayout();
    }
    updateViewBounds();
    mainWindow.webContents.send('layout-updated', { layout: { ...viewLayout }, reason: 'url-paste' });
  }, 350);
  timer.unref?.();
  pasteLayoutTimers.set(id, timer);
}
// A prévia de URLs longas pode terminar após o evento de colagem. Nessa situação,
// só recalcular limites ou alternar a visibilidade pode deixar a camada nativa
// apenas com o fundo pintado. Reanexar a mesma WebContentsView ao contentView
// força a recomposição sem destruir o webContents, a sessão ou o histórico.
function reattachWhatsAppViewForCompositor(accountId, view) {
  const id = normalizeId(accountId);
  if (!id || !view || !mainWindow || mainWindow.isDestroyed() || view.webContents.isDestroyed()) return false;
  if (!workspaceVisible || (activeAccountId !== id && !activeAccountIds.includes(id))) return false;
  try {
    const bounds = view.getBounds();
    mainWindow.contentView.removeChildView(view);
    mainWindow.contentView.addChildView(view);
    if (bounds.width > 0 && bounds.height > 0) view.setBounds({ ...bounds });
    return true;
  } catch (error) {
    logger.warn('whatsapp_long_url_view_reattach_failed', { accountId: id, message: String(error?.message || error).slice(0, 200) });
    return false;
  }
}
function isWhatsAppViewVisible(accountId, view) {
  const id = normalizeId(accountId);
  return Boolean(id && view && !view.webContents.isDestroyed() && workspaceVisible && (activeAccountId === id || activeAccountIds.includes(id)));
}
// Captura o frame da vista e classifica o estado do painel: frame inteiro
// preto ou conversa preta (preto puro ou fundo cinza-escuro uniforme) com
// a lista viva. Devolve também as estatísticas da região, para o log
// registrar o perfil real do frame quando o painel estiver vazio.
async function captureWhatsAppFrameStats(view) {
  await view.webContents.executeJavaScript(`(() => {
    document.documentElement?.getBoundingClientRect();
    document.body?.getBoundingClientRect();
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('scroll'));
    return true;
  })()`, true);
  const image = await view.webContents.capturePage();
  const size = image.getSize();
  const frame = { width: size.width, height: size.height, pixels: image.toBitmap() };
  // O teste de frame inteiro só enxerga a tela toda preta. Quando a lista
  // está viva e só o painel da conversa está preto (print de 09/12/2026),
  // ele retorna falso e o reload de último recurso nunca dispara — por
  // isso a detecção por região entra na mesma decisão.
  const conversationBlank = isConversationPaneBlank(frame);
  const blank = isLikelyBlankFrame(frame) || conversationBlank;
  const round3 = (value) => (Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null);
  const fullStats = sampleFrameDarkness(frame);
  const conversationStats = sampleFrameDarkness(frame, { x: Math.floor(size.width * 0.4), y: 0, width: size.width - Math.floor(size.width * 0.4), height: size.height });
  return {
    blank,
    conversationBlank,
    region: conversationBlank ? 'conversation' : 'full',
    detection: conversationBlank ? describeConversationBlank(frame) : (blank ? 'black' : null),
    stats: {
      full: fullStats ? { darkRatio: round3(fullStats.darkRatio), meanBrightness: round3(fullStats.meanBrightness) } : null,
      conversation: conversationStats ? { darkRatio: round3(conversationStats.darkRatio), meanBrightness: round3(conversationStats.meanBrightness), uniformRatio: round3(conversationStats.uniformRatio) } : null,
    },
  };
}
// Recuperação do painel preto: repintura leve ANTES do reload. Trocar de
// conversa e voltar restaura o painel sem recarregar a página — o mesmo
// efeito é tentado aqui (reaplicar limites, invalidate, reanexar a vista),
// com recaptura após um curto atraso; só se continuar preto a página é
// recarregada, como último recurso e dentro da trava de reload.
async function attemptBlackPaneRecovery(accountId, view, trigger, region) {
  const id = normalizeId(accountId);
  let reattached = false;
  try {
    updateViewBounds();
    const bounds = view.getBounds();
    if (bounds.width > 0 && bounds.height > 0) view.setBounds({ ...bounds });
    if (typeof view.webContents.invalidate === 'function') view.webContents.invalidate();
    reattached = reattachWhatsAppViewForCompositor(id, view);
  } catch (error) {
    logger.warn('whatsapp_black_pane_repaint_failed', { accountId: id, trigger, region, message: String(error?.message || error).slice(0, 200) });
  }
  logger.info('whatsapp_black_pane_repaint_attempt', { accountId: id, trigger, region, reattached });
  await new Promise((resolve) => setTimeout(resolve, BLACK_PANE_REPAINT_SETTLE_MS));
  if (!view || view.webContents.isDestroyed()) return false;
  let recaptured;
  try {
    recaptured = await captureWhatsAppFrameStats(view);
  } catch (error) {
    logger.warn('whatsapp_black_pane_check_failed', { accountId: id, trigger, region, message: String(error?.message || error).slice(0, 200) });
    return false;
  }
  // Um frame preto é um problema de composição da WebContentsView, não uma
  // falha de navegação. Recarregar a página aqui destrói o estado visual da
  // conversa, pode repetir a prévia do link e cria um loop de reload (o
  // watchdog volta a observar o mesmo frame). A recuperação por reanexação é
  // segura; se ela não resolver, deixe a sessão intacta para os fluxos de
  // erro real (did-fail-load/render-process-gone).
  const action = decideBlankPaneAction({ blank: true, blankAfterRepaint: recaptured.blank, reloadAllowed: BLACK_PANE_AUTO_RELOAD_ENABLED });
  if (action === 'repainted') {
    logger.info('whatsapp_black_pane_repaint_recovered', { accountId: id, trigger, region });
    return true;
  }
  logger.warn('whatsapp_black_pane_reload_suppressed', { accountId: id, region: recaptured.region, trigger, reason: 'compositor_only_recovery' });
  return true;
}
// Verifica o painel da vista ativa e, se estiver preto, tenta recuperar
// (repintura leve, depois reload como último recurso). Devolve true quando
// o painel está ok ou foi recuperado, false quando continua preto.
async function verifyWhatsAppPane(accountId, view, trigger) {
  const id = normalizeId(accountId);
  if (!id || !view || view.webContents.isDestroyed()) return false;
  if (!isWhatsAppViewVisible(id, view)) return false;
  let captured;
  try {
    captured = await captureWhatsAppFrameStats(view);
  } catch (error) {
    logger.warn('whatsapp_black_pane_check_failed', { accountId: id, trigger, message: String(error?.message || error).slice(0, 200) });
    return false;
  }
  if (!captured.blank) return true;
  logger.warn('whatsapp_black_pane_detected', { accountId: id, trigger, region: captured.region, detection: captured.detection, stats: captured.stats });
  return attemptBlackPaneRecovery(id, view, trigger, captured.region);
}
function scheduleBlackPaneCheck(accountId, view, trigger, delayMs) {
  const id = normalizeId(accountId);
  if (!id || !view || view.webContents.isDestroyed()) return;
  const key = `${id}:${trigger}`;
  const previous = blackPaneCheckTimers.get(key);
  if (previous) clearTimeout(previous);
  const timer = setTimeout(() => {
    blackPaneCheckTimers.delete(key);
    if (!mainWindow || mainWindow.isDestroyed()) return;
    void verifyWhatsAppPane(id, view, trigger);
  }, delayMs);
  timer.unref?.();
  blackPaneCheckTimers.set(key, timer);
}
function startBlackPaneWatchdog(accountId, view) {
  const id = normalizeId(accountId);
  if (!id || !view) return;
  if (blackPaneWatchdogTimers.has(id)) clearInterval(blackPaneWatchdogTimers.get(id));
  const timer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (waViews.get(id) !== view || view.webContents.isDestroyed()) return;
    void verifyWhatsAppPane(id, view, 'poll');
  }, BLACK_PANE_WATCHDOG_INTERVAL_MS);
  timer.unref?.();
  blackPaneWatchdogTimers.set(id, timer);
}
function clearBlackPaneTimers(accountId) {
  const id = normalizeId(accountId);
  for (const [key, timer] of [...blackPaneCheckTimers.entries()]) {
    if (key.startsWith(`${id}:`)) { clearTimeout(timer); blackPaneCheckTimers.delete(key); }
  }
  const watchdog = blackPaneWatchdogTimers.get(id);
  if (watchdog) clearInterval(watchdog);
  blackPaneWatchdogTimers.delete(id);
}
async function recoverWhatsAppPageAfterLongUrlPaste(accountId, view, finalAttempt) {
  if (!view || view.webContents.isDestroyed()) return false;
  // Etapas intermediárias: só observam, sem recarregar (comportamento da
  // 0.22.23 preservado — o reload continua reservado à última tentativa).
  if (!finalAttempt) {
    try {
      const captured = await captureWhatsAppFrameStats(view);
      return !captured.blank;
    } catch (error) {
      logger.warn('whatsapp_long_url_page_recovery_failed', { accountId: normalizeId(accountId), message: String(error?.message || error).slice(0, 200) });
      return false;
    }
  }
  // Última tentativa: verificação completa — repintura leve primeiro, reload
  // só se continuar preto e dentro da trava.
  return verifyWhatsAppPane(accountId, view, 'paste');
}
function scheduleWhatsAppViewRefreshAfterLongUrlPaste(accountId, view) {
  const id = normalizeId(accountId);
  if (!id || !view || view.webContents.isDestroyed()) return;
  const previousTimer = pasteRefreshTimers.get(id);
  if (previousTimer) clearTimeout(previousTimer);
  const delays = [450, 1200, 2400];
  const refreshAt = (index) => {
    const timer = setTimeout(() => {
      if (pasteRefreshTimers.get(id) !== timer) return;
      if (!mainWindow || mainWindow.isDestroyed() || view.webContents.isDestroyed()) {
        pasteRefreshTimers.delete(id);
        return;
      }
      if (workspaceVisible && (activeAccountId === id || activeAccountIds.includes(id))) {
        try {
          updateViewBounds();
          const bounds = view.getBounds();
          if (bounds.width > 0 && bounds.height > 0) view.setBounds({ ...bounds });
          if (typeof view.webContents.invalidate === 'function') view.webContents.invalidate();
          const reattached = reattachWhatsAppViewForCompositor(id, view);
          logger.info('whatsapp_long_url_view_reconciled', { accountId: id, stage: index + 1, reattached });
          void recoverWhatsAppPageAfterLongUrlPaste(id, view, index + 1 === delays.length);
        } catch (error) {
          logger.warn('whatsapp_long_url_view_invalidation_failed', { accountId: id, stage: index + 1, message: String(error?.message || error).slice(0, 200) });
        }
      }
      if (index + 1 < delays.length) refreshAt(index + 1);
      else pasteRefreshTimers.delete(id);
    }, delays[index]);
    timer.unref?.();
    pasteRefreshTimers.set(id, timer);
  };
  refreshAt(0);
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
  clearBlackPaneTimers(id);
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
function scheduleSessionRecovery(accountId, reason = 'load-failed') {
  if (removingAccountIds.has(accountId) || !readAccounts().some((item) => item.id === accountId)) return;
  const prior = sessionRecoveryAttempts.get(accountId);
  if (prior?.timer) clearTimeout(prior.timer);
  const attempts = prior?.attempts || 0;
  const decision = panelPlus.decideSessionRecovery({ reason, attempts, state: sessionStatuses.get(accountId)?.state });
  if (decision.action === 'none') return;
  if (decision.action === 'exhausted' || !canRecover(attempts + 1)) {
    sessionRecoveryAttempts.delete(accountId);
    publishSessionStatus(accountId, 'exhausted', decision.detail || 'Recuperação automática esgotada. Use “Recuperar” no perfil.', true);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('wa-session-error', { accountId, exhausted: true });
    return;
  }
  const nextAttempts = attempts + 1;
  publishSessionStatus(accountId, 'recovering', `${decision.detail} Tentativa ${nextAttempts} de ${panelPlus.RECOVERY_MAX_ATTEMPTS}.`);
  const timer = setTimeout(() => {
    if (removingAccountIds.has(accountId) || !readAccounts().some((item) => item.id === accountId)) { sessionRecoveryAttempts.delete(accountId); return; }
    sessionRecoveryAttempts.set(accountId, { attempts: nextAttempts, timer: null });
    void enqueueSessionRecovery(async () => {
      const view = waViews.get(accountId);
      try {
        if (decision.action === 'recreate-view' || !view || view.webContents.isDestroyed()) {
          // Crash: recria SÓ esta vista; as outras sessões não são tocadas.
          if (view) {
            const poller = sessionStatusPollers.get(accountId);
            if (poller) clearInterval(poller);
            sessionStatusPollers.delete(accountId);
            clearBlackPaneTimers(accountId);
            try { mainWindow?.contentView.removeChildView(view); } catch {}
            try { if (!view.webContents.isDestroyed()) view.webContents.destroy(); } catch {}
            waViews.delete(accountId);
          }
          const reopened = await openWhatsAppView(accountId, WA_URL, activeAccountId === accountId || activeAccountIds.includes(accountId));
          if (!reopened?.ok) throw new Error(reopened?.reason || 'recovery_failed');
        } else {
          await view.webContents.loadURL(WA_URL);
        }
        return { ok: true };
      } catch (error) { publishSessionStatus(accountId, 'error', `Falha na recuperação automática: ${error.message}`, true); scheduleSessionRecovery(accountId, reason); return { ok: false, reason: 'recovery_failed' }; }
    });
  }, decision.delayMs || recoveryDelay(nextAttempts));
  timer.unref?.();
  sessionRecoveryAttempts.set(accountId, { attempts: nextAttempts, timer });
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
  const accountSession = getAccountSession(id);
  await applyAccountProxy(id, accountSession);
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
        session: accountSession,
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
    view.webContents.on('did-finish-load', async () => { sessionRecoveryAttempts.delete(id); updateViewBounds(); const snapshot = pendingSessionStorageSnapshots.get(id); if (snapshot) { pendingSessionStorageSnapshots.delete(id); await applySessionStorageSnapshot(view.webContents, snapshot); } void inspectWhatsAppStatus(id, view); scheduleBlackPaneCheck(id, view, 'load', BLACK_PANE_LOAD_CHECK_DELAY_MS); });
    view.webContents.on('page-title-updated', (_event, title) => {
      touchSessionActivity(id);
      const count = parseTitleUnread(title);
      if (count !== null) updateUnreadCount(id, count);
    });
    view.webContents.on('before-input-event', (event, input) => {
      touchSessionActivity(id);
      // Atalhos do painel dentro do WhatsApp: Ctrl+Shift+F busca global,
      // Ctrl+Shift+R respostas rápidas (o renderer abre a tela/diálogo).
      if (input.type === 'keyDown' && (input.control || input.meta) && input.shift && ['f', 'r'].includes(String(input.key || '').toLowerCase())) {
        event.preventDefault();
        mainWindow?.webContents.send('panel-shortcut', { key: String(input.key).toLowerCase(), accountId: id });
        return;
      }
      const clipboardText = readClipboardTextSafely();
      if (shouldSwitchToDesktopOnUrlPaste(input, clipboardText, viewLayout.mode)) {
        // Ajuste de layout só depois da colagem e da prévia.
        scheduleDesktopLayoutAfterUrlPaste(id, view);
      }
      if (shouldRefreshAfterLongUrlPaste(input, clipboardText)) {
        scheduleWhatsAppViewRefreshAfterLongUrlPaste(id, view);
      } else if (shouldCheckBlankPaneAfterUrlPaste(input, clipboardText)) {
        // URL curta (ex.: Affix, 95 caracteres): não dispara o fluxo de 3
        // etapas, mas a prévia também pode deixar o painel preto — agenda
        // só a verificação do painel.
        scheduleBlackPaneCheck(id, view, 'paste', BLACK_PANE_PASTE_CHECK_DELAY_MS);
      }
    });
    view.webContents.on('context-menu', (_event, params) => {
      const clipboardText = readClipboardTextSafely();
      if (params.isEditable && isLongHttpUrl(clipboardText)) {
        if (viewLayout.mode !== 'desktop') scheduleDesktopLayoutAfterUrlPaste(id, view);
        scheduleWhatsAppViewRefreshAfterLongUrlPaste(id, view);
      } else if (params.isEditable && isHttpUrl(clipboardText)) {
        scheduleBlackPaneCheck(id, view, 'paste', BLACK_PANE_PASTE_CHECK_DELAY_MS);
      }
    });
    view.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return;
      if (isTransientNavigationError(errorCode)) {
        publishSessionStatus(id, 'loading', 'Falha transitória ao carregar o WhatsApp Web; tentando novamente');
        scheduleSessionRecovery(id, 'load-failed');
        return;
      }
      publishSessionStatus(id, 'error', `${errorDescription || 'Falha de rede'} (${errorCode})`, true);
      scheduleSessionRecovery(id, 'load-failed');
    });
    view.webContents.on('render-process-gone', () => {
      publishSessionStatus(id, 'error', 'O processo da sessão caiu; tentando recuperar automaticamente', true);
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('wa-session-error', { accountId: id });
      scheduleSessionRecovery(id, 'crash');
    });
    // Sessão travada (sem resposta) recupera só esta vista, com backoff;
    // se voltar a responder, o estado é republicado pelo health check.
    view.webContents.on('unresponsive', () => {
      publishSessionStatus(id, 'error', 'A sessão travou (sem resposta); recuperação automática agendada', true);
      scheduleSessionRecovery(id, 'unresponsive');
    });
    view.webContents.on('responsive', () => {
      const recovery = sessionRecoveryAttempts.get(id);
      if (recovery?.timer) clearTimeout(recovery.timer);
      sessionRecoveryAttempts.delete(id);
      void inspectWhatsAppStatus(id, view);
    });
    mainWindow.contentView.addChildView(view);
    waViews.set(id, view);
    startSessionStatusPolling(id, view);
    startBlackPaneWatchdog(id, view);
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
  // Ao exibir a sessão, verifica o painel depois da pintura (~1,2 s): o
  // painel pode já nascer preto sem nenhum paste novo.
  if (display) scheduleBlackPaneCheck(id, view, 'visible', BLACK_PANE_VISIBLE_CHECK_DELAY_MS);
  return { ok: true, accountId: id, userAgentVersion: chromeVersion, viewMode: viewLayout.mode };
}
async function openConversationByPhone(accountId, phoneValue, textValue = '') {
  const phone = normalizeBrazilPhone(phoneValue);
  if (!phone) return { ok: false, reason: 'invalid_phone' };
  const account = readAccounts().find((item) => item.id === normalizeId(accountId));
  if (!account) return { ok: false, reason: 'account_not_found' };
  const url = conversationUrl(phone, textValue);
  return { ...(await openWhatsAppView(account.id, url)), phone };
}
// Busca global (0.22.33): lê os chats CARREGADOS de cada sessão aberta
// (lista virtualizada do WhatsApp Web). Sessão não aberta/suspensa não
// é aberta só para buscar; ela volta em `skippedSessions` para a tela
// avisar. Somente leitura: nenhum clique/envio nesta etapa.
async function collectLoadedChats() {
  // Item 6: paralelo com timeout por sessão — sessão travada é pulada,
  // nunca trava a caixa única/busca.
  const accounts = readAccounts();
  const open = [];
  const skippedSessions = [];
  for (const account of accounts) {
    const view = waViews.get(account.id);
    if (!view || view.webContents.isDestroyed() || view.webContents.isLoading()) skippedSessions.push(account.label);
    else open.push({ account, view });
  }
  const { results, skipped } = await panelItems.collectWithTimeout(open, async ({ account, view }) => {
    const chats = await view.webContents.executeJavaScript(chatTools.buildChatListScript());
    return {
      accountId: account.id, accountLabel: account.label,
      sessionState: sessionStatuses.get(account.id)?.state || 'idle',
      chats: Array.isArray(chats) ? chats : []
    };
  }, { timeoutMs: 2500, concurrency: 4 });
  for (const item of skipped) skippedSessions.push(item.item.account.label);
  void writeConversationBackup(results); // item 10, diário, sem travar a tela
  return { sessions: results, skippedSessions };
}
let lastConversationBackupDay = '';
async function writeConversationBackup(sessions) {
  try {
    const backup = panelItems.buildConversationBackup(sessions);
    if (!backup.totalChats) return;
    const day = backup.createdAt.slice(0, 10);
    if (day === lastConversationBackupDay) return;
    lastConversationBackupDay = day;
    const dir = dataPath('conversas-backup');
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(path.join(dir, panelItems.conversationBackupFilename()), JSON.stringify(backup, null, 2), 'utf8');
    const names = await fs.promises.readdir(dir);
    for (const old of panelItems.pruneBackupFiles(names, 30)) await fs.promises.unlink(path.join(dir, old)).catch(() => {});
  } catch (error) { logger.warn('conversation_backup_failed', { error: error?.message || String(error) }); }
}
// Busca ampliada (item 11): nome/telefone/cidade/campanha/status/
// etiqueta/palavra, com vínculo manual enriquecendo cidade/status.
async function searchChatsGlobal(query, filters = {}) {
  const { sessions, skippedSessions } = await collectLoadedChats();
  return {
    ok: true,
    results: panelPlus.searchAllConversations(sessions, String(query || '').slice(0, 120), {
      links: readCrmLinks(),
      accountId: filters?.accountId || '',
      status: filters?.status || '',
      onlyUnread: filters?.onlyUnread === true
    }),
    searchedSessions: sessions.map((item) => item.accountLabel),
    skippedSessions
  };
}
// Caixa única (item 1): não lidas de todas as sessões abertas,
// priorizadas (negociação/lead novo primeiro). Somente leitura.
async function unifiedInbox(filters = {}) {
  const { sessions, skippedSessions } = await collectLoadedChats();
  return {
    ok: true,
    items: panelPlus.buildUnifiedInbox(sessions, {
      links: readCrmLinks(),
      accountId: filters?.accountId || '',
      status: filters?.status || '',
      onlyUnread: filters?.onlyUnread === true
    }),
    searchedSessions: sessions.map((item) => item.accountLabel),
    skippedSessions
  };
}
// Abre o resultado na sessão certa: telefone legível abre pela URL da
// conversa; contato salvo abre clicando na linha observada na busca.
async function openChatFromSearch(accountId, name, phoneValue) {
  const account = readAccounts().find((item) => item.id === normalizeId(accountId));
  if (!account) return { ok: false, reason: 'account_not_found' };
  const phone = crmSync.extractPhoneFromText(phoneValue || name || '');
  if (phone) return openConversationByPhone(account.id, phone);
  const opened = await openWhatsAppView(account.id);
  if (!opened.ok) return opened;
  const view = waViews.get(account.id);
  if (!view || view.webContents.isDestroyed()) return { ok: false, reason: 'session_not_open' };
  try {
    const result = await view.webContents.executeJavaScript(chatTools.buildOpenChatScript(name));
    return result?.ok ? { ok: true, accountId: account.id } : { ok: false, reason: result?.reason || 'chat_not_loaded' };
  } catch { return { ok: false, reason: 'open_failed' }; }
}
// Resposta rápida: insere o template no campo da conversa aberta da
// sessão, SEM enviar. Sem conversa aberta, nada é digitado.
async function insertQuickReply(accountId, text) {
  const account = readAccounts().find((item) => item.id === normalizeId(accountId));
  if (!account) return { ok: false, reason: 'account_not_found' };
  const view = waViews.get(account.id);
  if (!view || view.webContents.isDestroyed()) return { ok: false, reason: 'session_not_open' };
  try {
    const result = await view.webContents.executeJavaScript(chatTools.buildInsertTextScript(text));
    if (result?.ok) { view.webContents.focus(); return { ok: true, accountId: account.id }; }
    return { ok: false, reason: result?.reason || 'insert_failed' };
  } catch { return { ok: false, reason: 'insert_failed' }; }
}
async function restoreSavedSessions() {
  if (!appPreferences.restoreSessionsOnLaunch) return { ok: false, reason: 'restore_disabled', restored: [], failed: [] };
  if (appPreferences.autoSuspendInactive) {
    // B-06: antes retornava silenciosamente; agora registra e devolve o
    // motivo, para o usuário saber por que nada foi restaurado.
    logger.warn('restore_saved_sessions_blocked', { reason: 'auto_suspend_active', accounts: readAccounts().length });
    return { ok: false, reason: 'auto_suspend_active', restored: [], failed: [] };
  }
  // B-06: concorrência limitada a 3 aberturas por vez em vez de sequencial
  // com 500 ms por conta (32 contas ≈ 16 s+). openWhatsAppView(id, WA_URL,
  // false) restaura sem exibir, então o limite de 8 visíveis
  // (MAX_VISIBLE_SESSIONS) não é o gargalo; o limite é de abertura simultânea.
  const summary = await restoreSessionsInBatches(readAccounts(), (account) => openWhatsAppView(account.id, WA_URL, false), 3);
  for (const failure of summary.failed) console.warn(`Não foi possível restaurar a sessão ${failure.id}: ${failure.reason}`);
  return summary;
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
      openExternalUrl(target);
      return { action: 'deny' };
    });
    popupView.webContents.on('will-navigate', (event, target) => {
      if (!allowedNavigation(target, id)) {
        event.preventDefault();
        openExternalUrl(target);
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
// Os limpadores do cofre/backup vivem em `src/backup-format.js` (Fase 4):
// a restauração precisa deles para validar tudo antes de escrever, e os
// testes precisam deles sem o Electron.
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
  // M-03: só domínios whatsapp.com / *.whatsapp.com são aceitos (allowlist
  // em `cleanCookieGroups`, src/backup-format.js). Cookies de outros
  // domínios são rejeitados e contados, nunca gravados.
  const { groups, rejected: rejectedByFormat } = cleanCookieGroups(entries);
  let restored = 0, rejected = rejectedByFormat;
  for (const group of groups) {
    const account = readAccounts().find((item) => item.id === group.accountId);
    if (!account) { rejected += group.cookies.length; continue; }
    const accountSession = getAccountSession(account.id);
    for (const cookie of group.cookies) {
      try {
        await accountSession.cookies.set({ url: `https://${String(cookie.domain).replace(/^\./, '')}${cookie.path || '/'}`, name: cookie.name, value: cookie.value, domain: cookie.domain, path: cookie.path || '/', secure: cookie.secure !== false, httpOnly: Boolean(cookie.httpOnly), expirationDate: cookie.expirationDate, sameSite: cookie.sameSite });
        restored++;
      } catch { rejected++; }
    }
  }
  return { restored, rejected };
}

// Script de despejo do armazenamento do WhatsApp Web (A-05). Devolve o
// localStorage e o CONTEÚDO do IndexedDB (stores e registros, com cotas
// por store/registro); registros não serializáveis em JSON ou grandes
// demais são contados em `skipped` e nunca quebram o despejo. O corte
// final por tamanho (1 MB por conta) é aplicado em `cleanSessionStorageEntry`.
const DUMP_WHATSAPP_STORAGE_SCRIPT = `(async()=>{
  const localStorage = Object.fromEntries(Object.keys(window.localStorage||{}).slice(0,200).map(k=>[k,String(window.localStorage.getItem(k)||'').slice(0,10000)]));
  const indexedDb = [];
  if (window.indexedDB && indexedDB.databases) {
    let databases = [];
    try { databases = await indexedDB.databases(); } catch {}
    for (const info of databases.slice(0,20)) {
      const name = String(info.name||'').slice(0,160);
      if (!name) continue;
      const entry = { name, version: Number(info.version)||1, stores: [], truncated: false };
      let database = null;
      try {
        database = await new Promise((resolve, reject) => { const request = indexedDB.open(name); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(new Error('open_failed')); });
        for (const storeName of Array.from(database.objectStoreNames).slice(0,50)) {
          const store = { name: storeName, records: [], truncated: false, skipped: 0 };
          try {
            const [keys, values] = await Promise.all([
              new Promise((resolve, reject) => { const request = database.transaction(storeName, 'readonly').objectStore(storeName).getAllKeys(null, 501); request.onsuccess = () => resolve(request.result || []); request.onerror = () => reject(new Error('keys_failed')); }),
              new Promise((resolve, reject) => { const request = database.transaction(storeName, 'readonly').objectStore(storeName).getAll(null, 500); request.onsuccess = () => resolve(request.result || []); request.onerror = () => reject(new Error('get_failed')); })
            ]);
            for (let i = 0; i < Math.min(keys.length, 500); i++) {
              let serialized;
              try { serialized = JSON.parse(JSON.stringify(values[i])); } catch { store.skipped++; continue; }
              const text = JSON.stringify(serialized);
              if (text === undefined || text.length > 100000) { store.skipped++; continue; }
              let key = null;
              try { key = JSON.parse(JSON.stringify(keys[i])); } catch { key = null; }
              store.records.push({ key, value: serialized });
            }
            if (keys.length > 500) store.truncated = true;
          } catch { store.skipped++; }
          entry.stores.push(store);
        }
      } catch { entry.truncated = true; }
      finally { try { database && database.close(); } catch {} }
      indexedDb.push(entry);
    }
  }
  return { localStorage, indexedDb };
})()`;

// Script de restauração do armazenamento (A-05). Aplica o localStorage e
// os registros do IndexedDB SOMENTE nos stores que já existem no banco
// atual (não cria stores nem bancos: isso exigiria bump de versão no
// meio de uma sessão ao vivo). Tudo é best-effort, por registro, com
// contagem de aplicados/ignorados — nunca quebra a restauração.
const RESTORE_WHATSAPP_STORAGE_SCRIPT = `(async (snapshot) => {
  let localApplied = 0, localSkipped = 0, idbApplied = 0, idbSkipped = 0;
  for (const [key, value] of Object.entries(snapshot.localStorage || {})) { try { localStorage.setItem(key, value); localApplied++; } catch { localSkipped++; } }
  for (const db of snapshot.indexedDb || []) {
    let database = null;
    try { database = await new Promise((resolve, reject) => { const request = indexedDB.open(db.name); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(new Error('open_failed')); }); }
    catch { idbSkipped += (db.stores || []).reduce((n, s) => n + (s.records || []).length, 0); continue; }
    try {
      for (const store of db.stores || []) {
        if (!database.objectStoreNames.contains(store.name)) { idbSkipped += (store.records || []).length; continue; }
        for (const record of store.records || []) {
          try {
            await new Promise((resolve, reject) => {
              const tx = database.transaction(store.name, 'readwrite');
              const objectStore = tx.objectStore(store.name);
              const useKey = (objectStore.keyPath === null || objectStore.keyPath === undefined) && record.key !== null && record.key !== undefined;
              const request = useKey ? objectStore.put(record.value, record.key) : objectStore.put(record.value);
              request.onsuccess = () => resolve();
              request.onerror = () => reject(new Error('put_failed'));
            });
            idbApplied++;
          } catch { idbSkipped++; }
        }
      }
    } finally { try { database.close(); } catch {} }
  }
  return { localApplied, localSkipped, idbApplied, idbSkipped };
})`;
async function applySessionStorageSnapshot(webContents, snapshot) {
  if (!webContents || webContents.isDestroyed()) return { localApplied: 0, localSkipped: 0, idbApplied: 0, idbSkipped: 0 };
  try {
    const result = await webContents.executeJavaScript(`(${RESTORE_WHATSAPP_STORAGE_SCRIPT})(${JSON.stringify(snapshot)})`);
    return { localApplied: Number(result?.localApplied) || 0, localSkipped: Number(result?.localSkipped) || 0, idbApplied: Number(result?.idbApplied) || 0, idbSkipped: Number(result?.idbSkipped) || 0 };
  } catch { return { localApplied: 0, localSkipped: 0, idbApplied: 0, idbSkipped: 0 }; }
}
// Captura o armazenamento de uma conta SUSPENSA (A-05). Não há API pública
// do Electron para ler localStorage/IndexedDB de uma partição sem carregar
// a origem numa view, então abre-se uma WebContentsView oculta e temporária
// com a partição da conta, carrega-se o WhatsApp Web, despeja-se o
// armazenamento e destrói-se a view. Efeitos colaterais conhecidos: a
// sessão aparece brevemente online e o celular pode exibir a notificação
// "WhatsApp Web está ativo no momento" — por isso só se captura quando a
// conta tem cookies (login plausível) e com orçamento global de tempo.
// Sem cookies não há login a preservar e a captura é pulada.
async function captureSuspendedSessionStorage(accountId) {
  let cookies = [];
  try { cookies = await getAccountSession(accountId).cookies.get({ url: WA_URL }); } catch {}
  if (!cookies.length) return { empty: true, reason: 'no-cookies' };
  const view = new WebContentsView({
    webPreferences: { session: getAccountSession(accountId), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, backgroundThrottling: false }
  });
  try {
    view.webContents.setUserAgent(waUserAgent);
    const loading = view.webContents.loadURL(WA_URL);
    loading.catch(() => {});
    await Promise.race([loading, new Promise((resolve) => setTimeout(resolve, 20000))]);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (view.webContents.isDestroyed()) return null;
    return await view.webContents.executeJavaScript(DUMP_WHATSAPP_STORAGE_SCRIPT);
  } catch { return null; }
  finally { try { view.webContents.destroy(); } catch {} }
}

async function exportWhatsAppStorageSnapshots() {
  const output = [];
  const startedAt = Date.now();
  const SUSPENDED_CAPTURE_BUDGET_MS = 120000;
  for (const account of readAccounts()) {
    const view = waViews.get(account.id);
    if (view && !view.webContents.isDestroyed()) {
      try {
        const raw = await view.webContents.executeJavaScript(DUMP_WHATSAPP_STORAGE_SCRIPT);
        output.push({ ...cleanSessionStorageEntry({ accountId: account.id, ...raw }), capture: 'active' });
      } catch { output.push({ accountId: account.id, localStorage: {}, indexedDb: [], truncated: false, capture: 'failed' }); }
      continue;
    }
    // Sessão suspensa/sem view: tenta a captura temporária (A-05).
    if (Date.now() - startedAt > SUSPENDED_CAPTURE_BUDGET_MS) { output.push({ accountId: account.id, localStorage: {}, indexedDb: [], truncated: false, capture: 'skipped-budget' }); continue; }
    try {
      const captured = await captureSuspendedSessionStorage(account.id);
      if (!captured) { output.push({ accountId: account.id, localStorage: {}, indexedDb: [], truncated: false, capture: 'failed' }); continue; }
      if (captured.empty) { output.push({ accountId: account.id, localStorage: {}, indexedDb: [], truncated: false, capture: 'no-cookies' }); continue; }
      output.push({ ...cleanSessionStorageEntry({ accountId: account.id, ...captured }), capture: 'suspended' });
    } catch { output.push({ accountId: account.id, localStorage: {}, indexedDb: [], truncated: false, capture: 'failed' }); }
  }
  return output;
}
async function restoreWhatsAppStorageSnapshots(entries) {
  const report = { localApplied: 0, localSkipped: 0, idbApplied: 0, idbSkipped: 0, queued: 0 };
  if (!Array.isArray(entries)) return report;
  for (const raw of entries.slice(0, MAX_ACCOUNTS)) {
    const item = cleanSessionStorageEntry(raw);
    if (!item) continue;
    const snapshot = { localStorage: item.localStorage, indexedDb: item.indexedDb };
    const view = waViews.get(item.accountId);
    if (!view || view.webContents.isDestroyed()) {
      // Sem view aberta: o snapshot fica pendente e é aplicado no
      // `did-finish-load` da próxima abertura da sessão (openWhatsAppView).
      pendingSessionStorageSnapshots.set(item.accountId, snapshot);
      report.queued++;
      continue;
    }
    const applied = await applySessionStorageSnapshot(view.webContents, snapshot);
    report.localApplied += applied.localApplied; report.localSkipped += applied.localSkipped;
    report.idbApplied += applied.idbApplied; report.idbSkipped += applied.idbSkipped;
  }
  return report;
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
  // Com o painel bloqueado, o floater não pode exibir títulos de lembretes
  // nem receber dados (Fase 3, A-02).
  if (mainProcessLocked) return;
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
// Esconde/destrói o floater ao engajar o bloqueio (Fase 3, A-02): os títulos
// dos lembretes não podem ficar visíveis com o painel bloqueado.
function hideReminderFloaterForLock() {
  reminderFloaterDismissed = true;
  if (reminderFloaterWindow && !reminderFloaterWindow.isDestroyed()) {
    disposingReminderFloater = true;
    try { reminderFloaterWindow.destroy(); } catch {}
    reminderFloaterWindow = null;
    disposingReminderFloater = false;
  }
  refreshTrayMenu();
}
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
  // Sem o menu padrão do Electron ("File Edit View Window") na janela principal (B-02).
  mainWindow.setMenu(null);
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.webContents.once('did-finish-load', () => {
    if (pendingConversationRequest && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('open-conversation-request', pendingConversationRequest);
      pendingConversationRequest = null;
    }
  });
  mainWindow.once('ready-to-show', () => { mainWindow.show(); updateUnreadBadge(); });
  mainWindow.on('resize', updateViewBounds);
  mainWindow.on('close', (event) => {
    if (appPreferences.closeToTray && !forceQuit) { event.preventDefault(); mainWindow.hide(); }
  });
  mainWindow.on('closed', () => {
    if (memoryGuardTimer) { clearInterval(memoryGuardTimer); memoryGuardTimer = null; }
  for (const timer of sessionStatusPollers.values()) clearInterval(timer);
    sessionStatusPollers.clear();
    for (const timer of blackPaneCheckTimers.values()) clearTimeout(timer);
    blackPaneCheckTimers.clear();
    for (const timer of blackPaneWatchdogTimers.values()) clearInterval(timer);
    blackPaneWatchdogTimers.clear();
    waViews.clear(); popupViews.clear(); activeAccountId = null; activeAccountIds = []; activePopupAccountId = null; mainWindow = null;
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.on('focus', updateUnreadBadge);
}


// ---- Gravação de chamada (0.22.36) ----
// Só a sessão do Painel (defaultSession) ganha loopback: as sessões do
// WhatsApp têm partições próprias e o compartilhamento de tela delas não
// muda. O getDisplayMedia do renderer recebe a própria janela como vídeo
// (descartado) e audio:'loopback' no Windows (voz da outra parte).
let recordingStore = null;
function getRecordingStore() {
  if (!recordingStore) recordingStore = createRecordingStore(dataPath('gravacoes'));
  return recordingStore;
}
function configurePanelMediaCapture() {
  const panelSession = session.defaultSession;
  panelSession.setPermissionRequestHandler((contents, permission, callback) => {
    const isPanel = Boolean(mainWindow && !mainWindow.isDestroyed() && contents === mainWindow.webContents);
    callback(isPanel && ['media', 'display-capture'].includes(permission));
  });
  panelSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['window', 'screen'] });
      const own = sources.find((source) => mainWindow && source.name === mainWindow.getTitle()) || sources[0];
      if (!own) { callback({}); return; }
      callback(process.platform === 'win32' ? { video: own, audio: 'loopback' } : { video: own });
    } catch { callback({}); }
  }, { useSystemPicker: false });
}
ipcMain.handle('recordings:list', withLockGate(() => ({ ok: true, recordings: getRecordingStore().list() })));
ipcMain.handle('recordings:save', withLockGate((_event, input = {}) => {
  const base64 = typeof input?.base64 === 'string' ? input.base64 : '';
  if (!base64 || base64.length > Math.ceil(MAX_RECORDING_BYTES * 1.4)) return { ok: false, reason: 'recording_too_large' };
  let buffer;
  try { buffer = Buffer.from(base64, 'base64'); } catch { return { ok: false, reason: 'invalid_recording' }; }
  const result = getRecordingStore().save({
    buffer,
    sessionLabel: String(input?.sessionLabel || '').slice(0, 80),
    startedAt: String(input?.startedAt || ''),
    durationSec: Number(input?.durationSec),
    extension: String(input?.extension || 'webm'),
    sources: Array.isArray(input?.sources) ? input.sources : []
  });
  if (result.ok) logger.info('recording_saved', { sizeBytes: result.recording.sizeBytes, durationSec: result.recording.durationSec, sources: result.recording.sources });
  return result;
}));
ipcMain.handle('recordings:read', withLockGate((_event, storedName) => {
  const result = getRecordingStore().read(String(storedName || ''));
  if (!result.ok) return result;
  const mime = { webm: 'audio/webm', ogg: 'audio/ogg', mp4: 'audio/mp4', m4a: 'audio/mp4', wav: 'audio/wav' }[result.extension] || 'audio/webm';
  return { ok: true, base64: result.buffer.toString('base64'), mime };
}));
ipcMain.handle('recordings:remove', withLockGate((_event, storedName) => getRecordingStore().remove(String(storedName || ''))));
ipcMain.handle('recordings:open-folder', withLockGate(async () => {
  const folder = getRecordingStore().folder;
  try { fs.mkdirSync(folder, { recursive: true }); } catch { return { ok: false, reason: 'folder_failed' }; }
  const error = await shell.openPath(folder);
  return error ? { ok: false, reason: 'open_failed' } : { ok: true };
}));

ipcMain.handle('app:status', () => ({ version: app.getVersion(), secureStorageAvailable: secureStoreAvailable(), localOnly: true, waUserAgent, chromeVersion, maxAccounts: MAX_ACCOUNTS, maxVisibleSessions: MAX_VISIBLE_SESSIONS, viewLayout: { ...viewLayout }, chromeLayout: { ...chromeLayout }, singleInstanceLock: hasSingleInstanceLock, systemTheme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light', logFilePath: getLogFilePath() }));
ipcMain.handle('google:status', withLockGate(() => googleCalendar.status()));
ipcMain.handle('google:configure', withLockGate((_event, clientId, clientSecret) => googleCalendar.configure(clientId, clientSecret)));
ipcMain.handle('google:connect', withLockGate(() => googleCalendar.connect()));
ipcMain.handle('google:calendars', withLockGate(() => googleCalendar.calendars()));
ipcMain.handle('google:select-calendar', withLockGate((_event, id, name) => googleCalendar.selectCalendar(id, name)));
ipcMain.handle('google:disconnect', withLockGate(() => googleCalendar.disconnect()));
ipcMain.handle('google:sync', withLockGate((_event, item, kind, operation) => googleCalendar.sync(item, kind, operation)));
ipcMain.handle('google:flush', withLockGate(() => googleCalendar.flushQueue()));
ipcMain.handle('google:pull', withLockGate(() => googleCalendar.pull()));
ipcMain.handle('lock:status', () => appLock.status());
ipcMain.handle('lock:engage', () => { mainProcessLocked = true; hideAllViews({ suspend: true }); hideReminderFloaterForLock(); return { ok: true }; });
// Configurar (ou desativar) a senha com o painel bloqueado permitiria trocar
// a senha sem conhecer a atual — por isso o bloqueio barra configure (A-02).
ipcMain.handle('lock:configure', (_event, password) => blockedWhileLocked() || appLock.configure(password));
ipcMain.handle('lock:verify', (_event, password) => { const result = appLock.verify(password); if (result.ok) mainProcessLocked = false; return result; });
ipcMain.handle('app:preferences:load', withLockGate(() => ({ ...appPreferences, platform: process.platform, startupSupported: process.platform === 'win32' && app.isPackaged, updaterSupported: updaterSupported() })));
ipcMain.handle('app:preferences:update', withLockGate((_event, patch) => updatePreferences(patch && typeof patch === 'object' ? patch : {})));
ipcMain.handle('crm:status', withLockGate(() => crmPublicStatus()));
ipcMain.handle('crm:configure', withLockGate((_event, patch = {}) => {
  const config = readCrmConfig();
  if (patch.url !== undefined) {
    const validated = crmSync.validateCrmUrl(patch.url || crmSync.DEFAULT_CRM_URL);
    if (!validated.ok) return { ok: false, reason: validated.reason };
    config.url = validated.url;
  }
  if (patch.enabled !== undefined) config.enabled = patch.enabled === true;
  if (typeof patch.secret === 'string' && patch.secret) {
    if (!secureStoreAvailable()) return { ok: false, reason: 'secure_storage_unavailable' };
    // Segredo só cifrado via safeStorage; nunca texto puro em disco/log.
    config.secretEncrypted = safeStorage.encryptString(patch.secret.slice(0, 500)).toString('base64');
  } else if (patch.secret === null) config.secretEncrypted = '';
  crmConfigCache = config;
  if (!writeCrmConfig()) return { ok: false, reason: 'save_failed' };
  if (config.enabled) scheduleCrmFlush(0);
  return { ok: true, status: crmPublicStatus() };
}));
ipcMain.handle('crm:test', withLockGate(async () => {
  const result = await postCrmPayload({ event: 'ping', type: 'ping', ts: Date.now() });
  crmLastResult = { ok: result.ok, event: 'ping', status: result.status || null, reason: result.reason || '', at: new Date().toISOString() };
  if (result.ok) scheduleCrmFlush(0);
  return { ...result, status: crmPublicStatus() };
}));
// Aba CRM: uma porta só, validada por crm-panel.js no main. O renderer
// nunca vê o segredo nem monta a URL — só pede a ação.
ipcMain.handle('crm:panel', withLockGate((_event, action, input) => callCrmPanel(action, input)));
ipcMain.handle('notifications:set-muted', withLockGate((_event, accountIds) => {
  mutedNotificationAccountIds.clear();
  for (const id of Array.isArray(accountIds) ? accountIds.slice(0, 100) : []) {
    const clean = normalizeId(String(id || ''));
    if (clean) mutedNotificationAccountIds.add(clean);
  }
  return { ok: true, muted: [...mutedNotificationAccountIds] };
}));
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
  const processList = metrics.map((item) => ({ type: item.type, pid: item.pid, memoryMb: Math.round((Number(item.memory?.workingSetSize) || 0) / 1024) }));
  // M-07: atribuição real por conta — pid do renderer de cada view ativa
  // cruzado com as métricas do app. Contas sem view (suspensas) ficam null.
  const viewPids = new Map();
  for (const [accountId, view] of waViews) {
    try {
      if (!view || view.webContents.isDestroyed()) continue;
      const pid = view.webContents.getProcessId();
      if (Number.isFinite(pid) && pid > 0) viewPids.set(accountId, pid);
    } catch {}
  }
  const memoryByAccount = {};
  for (const account of readAccounts()) memoryByAccount[account.id] = null;
  Object.assign(memoryByAccount, attributeMemoryByPid(processList, viewPids));
  return { totalMb: Math.round(total / 1024), processCount: metrics.length, processes: processList, memoryByAccount };
});
ipcMain.handle('accounts:unread', withLockGate(() => Object.fromEntries(readAccounts().map((account) => [account.id, accountUnreadCounts.get(account.id) || 0]))));
ipcMain.handle('accounts:list', withLockGate(() => readAccounts()));
ipcMain.handle('accounts:reorder', withLockGate((_event, requestedOrder) => {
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
}));
ipcMain.handle('accounts:restore-saved', withLockGate(() => restoreSavedSessions()));
ipcMain.handle('accounts:statuses', withLockGate(() => Object.fromEntries(readAccounts().map((account) => [account.id, getSessionStatus(account.id)]))));
ipcMain.handle('accounts:metrics', withLockGate(() => Object.fromEntries(readAccounts().map((account) => [account.id, { ...getMessageStats(account.id), responseTimeMs: sessionResponseTimes.get(account.id) || null, active: waViews.has(account.id) }]))));
ipcMain.handle('accounts:recover', withLockGate(async (_event, accountId) => {
  const id = normalizeId(accountId);
  if (!readAccounts().some((item) => item.id === id)) return { ok: false, reason: 'account_not_found' };
  const prior = sessionRecoveryAttempts.get(id); if (prior?.timer) clearTimeout(prior.timer);
  sessionRecoveryAttempts.delete(id); publishSessionStatus(id, 'loading', 'Recuperação guiada iniciada');
  try { const result = await enqueueSessionRecovery(() => openWhatsAppView(id, WA_URL)); return { ok: Boolean(result?.ok !== false), status: getSessionStatus(id) }; }
  catch (error) { publishSessionStatus(id, 'error', `Falha na recuperação guiada: ${error.message}`, true); return { ok: false, reason: 'recovery_failed' }; }
}));
ipcMain.handle('clipboard:write-text', withLockGate((_event, value) => {
  if (typeof value !== 'string' || value.length > 5000) return { ok: false, reason: 'invalid_text' };
  clipboard.writeText(value);
  return { ok: true };
}));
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
  if (Object.hasOwn(profile, 'proxyUrl')) {
    const proxy = normalizeProxySettings(profile.proxyUrl);
    if (String(profile.proxyUrl || '').trim() && !proxy.url) return { ok: false, reason: 'invalid_proxy' };
    account.proxy = proxy;
  }
  account.updatedAt = new Date().toISOString();
  try { writeAccounts(accounts); } catch { return { ok: false, reason: 'save_failed' }; }
  refreshTrayMenu();
  const view = waViews.get(id);
  if (Object.hasOwn(profile, 'proxyUrl') && view && !view.webContents.isDestroyed()) {
    void applyAccountProxy(id, view.webContents.session).then(() => { try { view.webContents.reload(); } catch {} });
  }
  return { ok: true, account, accounts };
});
ipcMain.handle('accounts:mark-connected', (_event, accountId, connected) => {
  if (blockedWhileLocked()) return blockedWhileLocked();
  const accounts = readAccounts();
  const account = accounts.find((item) => item.id === normalizeId(accountId));
  if (!account) return { ok: false, reason: 'account_not_found' };
  account.connected = Boolean(connected); account.updatedAt = new Date().toISOString(); writeAccounts(accounts);
  return { ok: true, accounts };
});
ipcMain.handle('accounts:update-media-settings', (_event, accountId, value = {}) => {
  if (blockedWhileLocked()) return blockedWhileLocked();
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
ipcMain.handle('accounts:open', withLockGate((_event, accountId) => openWhatsAppView(accountId)));
ipcMain.handle('accounts:open-phone', withLockGate((_event, accountId, phone, text) => openConversationByPhone(accountId, phone, text)));
ipcMain.handle('chats:search', withLockGate((_event, query, filters) => searchChatsGlobal(query, filters && typeof filters === 'object' ? filters : {})));
ipcMain.handle('chats:inbox', withLockGate((_event, filters) => unifiedInbox(filters && typeof filters === 'object' ? filters : {})));
// Vínculo contato salvo <-> ficha CRM (item 8)
ipcMain.handle('crm:links:list', withLockGate(() => ({ ok: true, links: readCrmLinks() })));
ipcMain.handle('crm:links:upsert', withLockGate((_event, input = {}) => {
  const result = panelPlus.upsertLink(readCrmLinks(), input && typeof input === 'object' ? input : {});
  if (!result.ok) return { ok: false, reason: result.reason };
  crmLinksCache = result.links;
  if (!writeCrmLinks()) return { ok: false, reason: 'save_failed' };
  return { ok: true, link: result.link, links: crmLinksCache };
}));
ipcMain.handle('crm:links:remove', withLockGate((_event, input = {}) => {
  const result = panelPlus.removeLink(readCrmLinks(), input?.accountId, input?.chatName);
  crmLinksCache = result.links;
  if (!writeCrmLinks()) return { ok: false, reason: 'save_failed' };
  return { ok: result.ok, links: crmLinksCache };
}));
// Disparo protegido (item 10): o main valida papel do número, estado
// da sessão, não-contatar e confirmação. Nada é enviado aqui: o plano
// só autoriza a fila de aberturas espaçadas no renderer.
ipcMain.handle('batch:guard', withLockGate(() => ({ ok: true, guard: readBatchGuard() })));
ipcMain.handle('batch:guard:update', withLockGate((_event, patch = {}) => {
  const guard = readBatchGuard();
  if (Array.isArray(patch?.doNotContact)) guard.doNotContact = panelPlus.normalizeDoNotContact(patch.doNotContact);
  if (patch?.spacingSeconds !== undefined) guard.spacingSeconds = panelPlus.cleanSpacingSeconds(patch.spacingSeconds);
  batchGuardCache = guard;
  if (!writeBatchGuard()) return { ok: false, reason: 'save_failed' };
  return { ok: true, guard };
}));
ipcMain.handle('batch:plan', withLockGate((_event, input = {}) => {
  const account = readAccounts().find((item) => item.id === normalizeId(input?.accountId));
  if (!account) return { ok: false, reason: 'account_not_found' };
  const guard = readBatchGuard();
  const sessionKind = crmSync.classifySessionStatus(sessionStatuses.get(account.id), account).kind;
  const evaluation = panelPlus.evaluateBatch({
    sessionPhone: crmSync.accountPhone(account) || '',
    sessionKind,
    recipientsText: String(input?.recipientsText || '').slice(0, 20000),
    doNotContact: guard.doNotContact,
    spacingSeconds: input?.spacingSeconds ?? guard.spacingSeconds,
    confirmed: input?.confirmed === true
  });
  logger.info('batch_plan_evaluated', { accountId: account.id, ok: evaluation.ok, allowed: evaluation.allowed.length, excluded: evaluation.excluded.length, blocks: evaluation.blocks.map((b) => b.code) });
  return { ...evaluation, accountId: account.id, accountLabel: account.label, sessionKind };
}));
// Documentos da ficha (item 3): arquivo local validado, sem log de
// conteúdo/nome de cliente; índice só com metadados da ficha.
ipcMain.handle('docs:list', withLockGate((_event, fichaId) => {
  const id = String(fichaId || '').trim().slice(0, 200);
  return { ok: true, documents: readDocumentIndex().filter((item) => !id || item.fichaId === id) };
}));
ipcMain.handle('docs:save', withLockGate(async (_event, input = {}) => {
  const fichaId = String(input?.fichaId || '').trim();
  const tipo = ['lead', 'cliente'].includes(String(input?.tipo || '').toLowerCase()) ? String(input.tipo).toLowerCase() : '';
  if (!fichaId || fichaId.length > 200 || /[\s\u0000-\u001f/\\]/.test(fichaId) || !tipo) return { ok: false, reason: 'invalid_ficha' };
  const base64 = typeof input?.base64 === 'string' ? input.base64 : '';
  if (!base64 || base64.length > Math.ceil(panelPlus.MAX_DOCUMENT_BYTES * 1.4)) return { ok: false, reason: 'document_too_large' };
  let buffer;
  try { buffer = Buffer.from(base64, 'base64'); } catch { return { ok: false, reason: 'invalid_document' }; }
  const validated = panelPlus.validateDocumentFile({ name: input?.name, sizeBytes: buffer.length });
  if (!validated.ok) return { ok: false, reason: validated.reason };
  const safeName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${validated.ext}`;
  const folder = dataPath(path.join('documentos', fichaId));
  try {
    await fs.promises.mkdir(folder, { recursive: true });
    await fs.promises.writeFile(path.join(folder, safeName), buffer, { mode: 0o600 });
  } catch { return { ok: false, reason: 'save_failed' }; }
  const legibility = input?.legibility && typeof input.legibility === 'object'
    ? panelPlus.assessLegibility(input.legibility) : null;
  const record = {
    fichaId, tipo, fileName: validated.name, storedName: safeName,
    checklistId: String(input?.checklistId || '').slice(0, 60),
    sizeBytes: buffer.length, legibility,
    savedAt: new Date().toISOString()
  };
  const index = [...readDocumentIndex(), record];
  if (!writeDocumentIndex(index)) return { ok: false, reason: 'save_failed' };
  logger.info('document_saved', { tipo, ext: validated.ext, sizeBytes: buffer.length, verdict: legibility?.verdict || null });
  return { ok: true, document: record, documents: index.filter((item) => item.fichaId === fichaId) };
}));
ipcMain.handle('chats:open', withLockGate((_event, accountId, name, phone) => openChatFromSearch(accountId, name, phone)));
ipcMain.handle('chats:insert-reply', withLockGate((_event, accountId, text) => insertQuickReply(accountId, text)));
ipcMain.handle('accounts:suspend', withLockGate((_event, accountId) => suspendWhatsAppView(accountId)));
ipcMain.handle('accounts:hide-all', withLockGate(() => hideAllViews()));
ipcMain.handle('layout:set-visible', async (_event, ids = []) => {
  if (blockedWhileLocked()) return blockedWhileLocked();
  const known = new Set(readAccounts().map((account) => account.id));
  const clean = Array.isArray(ids) ? ids.map(normalizeId).filter((id) => id && known.has(id)).slice(0, MAX_VISIBLE_SESSIONS) : [];
  for (const id of clean) await openWhatsAppView(id, WA_URL, false);
  activeAccountIds = clean; activeAccountId = clean[0] || null; workspaceVisible = clean.length > 0; updateViewBounds();
  return { ok: true, accountIds: [...activeAccountIds] };
});
ipcMain.handle('layout:set-zoom', (_event, accountId, value) => {
  if (blockedWhileLocked()) return blockedWhileLocked();
  const id = normalizeId(accountId); const zoom = Number(value);
  if (!id || !Number.isFinite(zoom)) return { ok: false, reason: 'invalid_zoom' };
  viewLayout.zoomByAccount = { ...(viewLayout.zoomByAccount || {}), [id]: Math.max(0.5, Math.min(2, Math.round(zoom * 100) / 100)) };
  const view = waViews.get(id); try { if (view && !view.webContents.isDestroyed()) view.webContents.setZoomFactor(viewLayout.zoomByAccount[id]); } catch {}
  persistLayout(); updateViewBounds(); return { ok: true, zoom: viewLayout.zoomByAccount[id], layout: { ...viewLayout } };
});
ipcMain.handle('layout:set-mode', withLockGate((_event, mode) => {
  const nextMode = ['mobile', 'columns'].includes(mode) ? mode : 'desktop';
  return applyLayout({ mode: nextMode, ...(nextMode === 'mobile' ? { width: 430, height: 680, x: 0.5, y: 0.3 } : {}) });
}));
ipcMain.handle('layout:set-layout', withLockGate((_event, layout) => applyLayout(layout, false)));
ipcMain.handle('layout:save', () => { if (blockedWhileLocked()) return blockedWhileLocked(); persistLayout(); return { ok: true }; });
ipcMain.handle('layout:set-chrome', (_event, layout = {}) => {
  if (blockedWhileLocked()) return blockedWhileLocked();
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
  if (blockedWhileLocked()) return blockedWhileLocked();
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
    clearBlackPaneTimers(id);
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
ipcMain.handle('extensions:install', withLockGate((_event, accountId) => installExtension(normalizeId(accountId))));
ipcMain.handle('extensions:discover', withLockGate((_event, accountId) => discoverBrowserExtensions(normalizeId(accountId))));
ipcMain.handle('extensions:import-discovered', withLockGate((_event, accountId, token) => importDiscoveredExtension(normalizeId(accountId), String(token || '').slice(0, 100))));
ipcMain.handle('extensions:open-popup', withLockGate((_event, accountId, extensionId) => openExtensionPopup(normalizeId(accountId), String(extensionId || '').slice(0, 200))));
ipcMain.handle('extensions:close-popup', (_event, accountId) => { const id = normalizeId(accountId); closeExtensionPopup(id); activePopupAccountId = null; updateViewBounds(); return { ok: true }; });
ipcMain.handle('extensions:close-active-popup', () => { if (activePopupAccountId) closeExtensionPopup(activePopupAccountId); activePopupAccountId = null; updateViewBounds(); return { ok: true }; });
ipcMain.handle('extensions:remove', withLockGate((_event, accountId, extensionId) => removeExtension(normalizeId(accountId), String(extensionId || '').slice(0, 200))));
ipcMain.handle('vault:load', () => {
  if (blockedWhileLocked()) return blockedWhileLocked();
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
ipcMain.handle('tools:lookup-cep', withLockGate(async (_event, value) => {
  const cep = String(value || '').replace(/\D/g, '');
  if (cep.length !== 8) return { ok: false, reason: 'invalid_cep' };
  try {
    const response = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return { ok: false, reason: 'service_unavailable' };
    const data = await response.json();
    if (!data || data.erro) return { ok: false, reason: 'not_found' };
    return { ok: true, address: { logradouro: String(data.logradouro || '').slice(0, 180), complemento: String(data.complemento || '').slice(0, 100), bairro: String(data.bairro || '').slice(0, 100), localidade: String(data.localidade || '').slice(0, 100), uf: String(data.uf || '').slice(0, 2) } };
  } catch { return { ok: false, reason: 'service_unavailable' }; }
}));
ipcMain.handle('tools:open-url', withLockGate(async (_event, value) => {
  const chat = parseWhatsAppChatLink(value); if (chat) { deliverConversationRequest(chat); return { ok: true, conversationSelector: true }; } try { const target = new URL(String(value || '')); if (!['http:', 'https:'].includes(target.protocol)) return { ok: false, reason: 'invalid_url' }; await shell.openExternal(target.toString()); return { ok: true }; } catch { return { ok: false, reason: 'invalid_url' }; }
}));
ipcMain.handle('tools:open-official-site', withLockGate(async (_event, siteId) => {
  if (typeof siteId !== 'string' || !Object.hasOwn(OFFICIAL_SITE_URLS, siteId)) return { ok: false, reason: 'invalid_site' };
  try { await shell.openExternal(OFFICIAL_SITE_URLS[siteId]); return { ok: true }; }
  catch { return { ok: false, reason: 'open_failed' }; }
}));
ipcMain.handle('tools:dial', withLockGate(async (_event, value) => {
  const number = String(value || '').replace(/\D/g, '');
  const national = number.startsWith('55') && [12, 13].includes(number.length) ? number.slice(2) : number;
  if (![10, 11].includes(national.length)) return { ok: false, reason: 'invalid_phone' };
  try { await shell.openExternal(`tel:+55${national}`); return { ok: true }; }
  catch { return { ok: false, reason: 'no_dialer' }; }
}));
ipcMain.handle('tools:import-bookmarks', withLockGate(async () => {
  try {
    const picked = await dialog.showOpenDialog(mainWindow, { title: 'Importar favoritos do navegador', properties: ['openFile'], filters: [{ name: 'Favoritos HTML', extensions: ['html', 'htm'] }] });
    if (picked.canceled || !picked.filePaths?.[0]) return { ok: false, reason: 'cancelled' };
    const filePath = picked.filePaths[0], info = fs.statSync(filePath);
    if (!info.isFile() || info.size > 10 * 1024 * 1024) return { ok: false, reason: 'file_too_large' };
    const content = await runBackupWorker('readText', { filePath });
    return { ok: true, fileName: path.basename(filePath), content };
  } catch { return { ok: false, reason: 'read_failed' }; }
}));
ipcMain.handle('tools:open-text', withLockGate(async () => {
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
}));
ipcMain.handle('tools:save-text', withLockGate(async (_event, titleValue, contentValue) => {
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
}));
ipcMain.handle('reminders:floating:get', (event) => (mainProcessLocked || event.sender!==reminderFloaterWindow?.webContents)?{total:0,items:[]}:floatingReminderPayload());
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
ipcMain.handle('reminders:notify', withLockGate((_event, reminderId) => notifyReminder(String(reminderId || '').slice(0, 80))));
ipcMain.handle('reminders:show', withLockGate(() => { openReminderFloater(); return { ok: true, total: floatingReminderPayload().total }; }));
// Monta o dado do backup v2 (Fase 4). Usado pela exportação manual e pelo
// snapshot pré-restauração (A-04). `payload` traz o estado que só o
// renderer conhece (Links Rápidos, regras, atalhos etc.); o resto vem do
// main/cofre. Contas saem com o registro completo (M-02).
async function buildBackupDataV2(payload = {}) {
  const backup = {
    format: BACKUP_DATA_FORMAT, version: BACKUP_VERSION, createdAt: new Date().toISOString(), appVersion: app.getVersion(),
    accounts: readAccounts().map((account) => { const clean = cleanBackupAccount(account); if (!clean) return null; return { ...clean, connected: Boolean(account.connected), messageStats: getMessageStats(account.id) }; }).filter(Boolean),
    responses: cleanBackupResponses(payload.responses ?? vaultMemory.responses),
    reminders: cleanBackupReminders(payload.reminders ?? vaultMemory.reminders),
    activity: cleanBackupActivity(payload.activity ?? vaultMemory.activity),
    leads: cleanBackupLeads(vaultMemory.leads), notes: cleanBackupNotes(vaultMemory.notes),
    agenda: cleanProductivityItems(payload.agenda ?? vaultMemory.agenda, 500), notifications: cleanProductivityItems(payload.notifications ?? vaultMemory.notifications, 300), diagnostics: cleanProductivityItems(payload.diagnostics ?? vaultMemory.diagnostics, 50),
    contacts: cleanProductivityItems(vaultMemory.contacts, 500), campaigns: cleanProductivityItems(vaultMemory.campaigns, 500),
    webhookUrl: typeof vaultMemory.webhookUrl === 'string' ? vaultMemory.webhookUrl.slice(0, 2048) : '',
    quickLinks: cleanQuickLinks(payload.quickLinks ?? []), quickLinkGroups: cleanQuickLinkGroups(payload.quickLinkGroups ?? []),
    automationRules: cleanAutomationRules(payload.automationRules ?? []), shortcuts: cleanShortcuts(payload.shortcuts ?? {}),
    dashboardHidden: cleanStringList(payload.dashboardHidden ?? [], 100, 80), layoutPresets: cleanLayoutPresets(payload.layoutPresets ?? {}),
    preferences: cleanAppPreferences(appPreferences, appPreferences), layout: cleanViewLayout(viewLayout, viewLayout),
    whatsappSessionCookies: await exportWhatsAppSessionCookies()
  };
  backup.sessionStorage = await exportWhatsAppStorageSnapshots();
  return backup;
}
ipcMain.handle('backup:export', async (_event, payload = {}, passphrase) => {
  if (blockedWhileLocked()) return blockedWhileLocked();
  if (typeof passphrase !== 'string' || passphrase.length < 12 || passphrase.length > 128) return { ok: false, reason: 'weak_passphrase' };
  try {
    const result = await dialog.showSaveDialog(mainWindow, { title: 'Exportar backup do painel', defaultPath: `painel-multisessao-backup-${new Date().toISOString().slice(0, 10)}.json`, filters: [{ name: 'Backup JSON', extensions: ['json'] }] });
    if (result.canceled || !result.filePath) return { ok: false, reason: 'cancelled' };
    const backup = await buildBackupDataV2(payload);
    const envelope = await runBackupWorker('encrypt', { data: backup, passphrase });
    if (Buffer.byteLength(JSON.stringify(envelope), 'utf8') > BACKUP_MAX_ENCRYPTED_BYTES) return { ok: false, reason: 'backup_too_large' };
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
// Snapshot pré-restauração (A-04): grava o estado atual completo como um
// backup v2 cifrado com a MESMA frase secreta da restauração, em
// `restore-snapshot.json` (0o600) dentro de userData. Se a gravação falhar,
// a restauração é abortada — nunca se restaura sem rede de segurança.
// O arquivo é consumido (apagado) pelo `backup:undo-restore`.
async function saveRestoreSnapshot(passphrase, payload) {
  const snapshotData = await buildBackupDataV2(payload);
  const envelope = await runBackupWorker('encrypt', { data: snapshotData, passphrase });
  if (Buffer.byteLength(JSON.stringify(envelope), 'utf8') > BACKUP_MAX_ENCRYPTED_BYTES) throw new Error('snapshot_too_large');
  const target = dataPath(BACKUP_SNAPSHOT_FILE), tmp = `${target}.tmp-${process.pid}-${crypto.randomUUID()}`;
  try {
    await fs.promises.writeFile(tmp, JSON.stringify(envelope, null, 2), { mode: 0o600, flag: 'wx' });
    await fs.promises.rename(tmp, target);
  } catch (error) {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
  return { createdAt: snapshotData.createdAt };
}
// Aplica um backup decifrado (v1 ou v2) de forma atômica (A-04):
// 1. valida TUDO (formato, versão, contas, limite) antes de escrever;
// 2. grava o snapshot prévio (quando `createSnapshot`);
// 3. aplica cofre + contas + preferências + layout; se qualquer etapa do
//    núcleo falhar, reverte para o estado anterior e informa `rolledBack`;
// 4. cookies e armazenamento da sessão são best-effort DEPOIS do núcleo:
//    uma falha ali não corrompe os dados — no pior caso, a sessão pede
//    novo QR Code. Seções ausentes no backup preservam o estado atual.
async function applyNormalizedBackup(backup, { createSnapshot = false, passphrase = null, payload = {} } = {}) {
  const normalized = normalizeBackupData(backup);
  const merged = mergeBackupAccounts(readAccounts(), normalized.accounts, MAX_ACCOUNTS);
  let snapshotInfo = null;
  if (createSnapshot) {
    try { snapshotInfo = await saveRestoreSnapshot(passphrase, payload); }
    catch (error) { return { ok: false, reason: 'snapshot_failed', detail: String(error?.message || error).slice(0, 200) }; }
  }
  const current = vaultMemory;
  const previousVault = JSON.parse(JSON.stringify(current));
  const previousAccounts = JSON.parse(JSON.stringify(readAccounts()));
  const previousPreferences = { ...appPreferences };
  const previousLayout = JSON.parse(JSON.stringify(viewLayout));
  const newVault = {
    contacts: normalized.contacts ?? (Array.isArray(current.contacts) ? current.contacts : []),
    campaigns: normalized.campaigns ?? (Array.isArray(current.campaigns) ? current.campaigns : []),
    webhookUrl: normalized.webhookUrl ?? (typeof current.webhookUrl === 'string' ? current.webhookUrl : ''),
    responses: normalized.responses ?? cleanBackupResponses(current.responses),
    reminders: normalized.reminders ?? cleanBackupReminders(current.reminders),
    activity: normalized.activity ?? cleanBackupActivity(current.activity),
    leads: normalized.leads ?? cleanBackupLeads(current.leads),
    notes: normalized.notes ?? cleanBackupNotes(current.notes),
    agenda: normalized.agenda ?? cleanProductivityItems(current.agenda, 500),
    notifications: normalized.notifications ?? cleanProductivityItems(current.notifications, 300),
    diagnostics: normalized.diagnostics ?? cleanProductivityItems(current.diagnostics, 50)
  };
  const rollback = async () => {
    let rolledBack = true;
    try { const restored = await writeVault(previousVault); if (!restored.ok) rolledBack = false; } catch { rolledBack = false; }
    if (!writeAccountsNow(previousAccounts)) rolledBack = false;
    appPreferences = previousPreferences; writeAppPreferences();
    viewLayout = previousLayout; persistLayout(); updateViewBounds();
    return rolledBack;
  };
  try {
    const savedVault = await writeVaultFromExplicitRestore(newVault);
    if (!savedVault.ok) return savedVault;
    if (!writeAccountsNow(merged.accounts)) {
      const rolledBack = await rollback();
      return { ok: false, reason: 'account_store_failed', rolledBack };
    }
    if (normalized.preferences) {
      const appliedPrefs = applyRestoredPreferences(normalized.preferences);
      if (!appliedPrefs.ok) { const rolledBack = await rollback(); return { ok: false, reason: appliedPrefs.reason, rolledBack }; }
    }
    if (normalized.layout) { viewLayout = cleanViewLayout(normalized.layout, viewLayout); persistLayout(); updateViewBounds(); }
  } catch (error) {
    const rolledBack = await rollback();
    return { ok: false, reason: error.message || 'restore_failed', rolledBack };
  }
  const cookies = await restoreWhatsAppSessionCookies(normalized.whatsappSessionCookies);
  const storage = await restoreWhatsAppStorageSnapshots(normalized.sessionStorage);
  refreshTrayMenu();
  return {
    ok: true, snapshot: snapshotInfo,
    accounts: readAccounts(),
    responses: newVault.responses, reminders: newVault.reminders, activity: newVault.activity,
    leads: newVault.leads, notes: newVault.notes, agenda: newVault.agenda, notifications: newVault.notifications, diagnostics: newVault.diagnostics,
    contacts: newVault.contacts, campaigns: newVault.campaigns, webhookUrl: newVault.webhookUrl,
    quickLinks: normalized.quickLinks, quickLinkGroups: normalized.quickLinkGroups,
    automationRules: normalized.automationRules, shortcuts: normalized.shortcuts,
    dashboardHidden: normalized.dashboardHidden, layoutPresets: normalized.layoutPresets,
    preferences: normalized.preferences ? { ...appPreferences } : null,
    layout: normalized.layout ? { ...viewLayout } : null,
    cookiesRestored: cookies.restored, cookiesRejected: cookies.rejected + normalized.cookiesRejected,
    storage
  };
}
ipcMain.handle('backup:restore', async (_event, passphrase, payload = {}) => {
  if (blockedWhileLocked()) return blockedWhileLocked();
  if (typeof passphrase !== 'string' || passphrase.length < 12 || passphrase.length > 128) return { ok: false, reason: 'weak_passphrase' };
  try {
    const picked = await dialog.showOpenDialog(mainWindow, { title: 'Selecionar backup', properties: ['openFile'], filters: [{ name: 'Backup JSON', extensions: ['json'] }] });
    if (picked.canceled || !picked.filePaths?.[0]) return { ok: false, reason: 'cancelled' };
    const info = await fs.promises.stat(picked.filePaths[0]);
    if (info.size > BACKUP_MAX_ENCRYPTED_BYTES) return { ok: false, reason: 'backup_too_large' };
    const envelope = JSON.parse(await fs.promises.readFile(picked.filePaths[0], 'utf8'));
    const backup = await runBackupWorker('decrypt', { envelope, passphrase });
    // Validação completa ANTES de qualquer escrita ou diálogo: formato,
    // versão, contas e limite. Um backup inválido nunca chega a tocar os dados.
    let normalized;
    try {
      normalized = normalizeBackupData(backup);
      mergeBackupAccounts(readAccounts(), normalized.accounts, MAX_ACCOUNTS);
    } catch (error) { return { ok: false, reason: error.message || 'invalid_backup' }; }
    const leadsCount = normalized.leads?.length ?? vaultMemory.leads.length;
    const responsesCount = normalized.responses?.length ?? vaultMemory.responses.length;
    const remindersCount = normalized.reminders?.length ?? vaultMemory.reminders.length;
    const notesCount = normalized.notes?.length ?? vaultMemory.notes.length;
    const answer = await dialog.showMessageBox(mainWindow, {
      type: 'warning', title: 'Restaurar backup',
      message: `O backup contém ${normalized.accounts.length} perfil(is), ${leadsCount} lead(s), ${responsesCount} resposta(s), ${remindersCount} lembrete(s) e ${notesCount} anotação(ões).`,
      detail: 'A restauração mescla perfis pelo identificador e substitui leads, anotações, respostas, lembretes, histórico, Links Rápidos, regras de automação e preferências. Antes de aplicar, o estado atual é salvo automaticamente como snapshot cifrado — use "Desfazer última restauração" em Configurações para voltar. Cookies fora de *.whatsapp.com são ignorados. O IndexedDB é restaurado quando possível; se alguma sessão não recuperar o login, pareie novamente com QR Code. Se o cofre atual estiver ilegível, o arquivo original será arquivado antes da recuperação.',
      buttons: ['Cancelar', 'Restaurar'], defaultId: 0, cancelId: 0
    });
    if (answer.response !== 1) return { ok: false, reason: 'cancelled' };
    return applyNormalizedBackup(backup, { createSnapshot: true, passphrase, payload });
  } catch (error) { return { ok: false, reason: error.message || 'invalid_backup' }; }
});
ipcMain.handle('backup:undo-restore', async (_event, passphrase) => {
  if (blockedWhileLocked()) return blockedWhileLocked();
  if (typeof passphrase !== 'string' || passphrase.length < 12 || passphrase.length > 128) return { ok: false, reason: 'weak_passphrase' };
  try {
    const snapshotPath = dataPath(BACKUP_SNAPSHOT_FILE);
    let envelope;
    try { envelope = JSON.parse(await fs.promises.readFile(snapshotPath, 'utf8')); }
    catch { return { ok: false, reason: 'no_snapshot' }; }
    const backup = await runBackupWorker('decrypt', { envelope, passphrase });
    const result = await applyNormalizedBackup(backup, { createSnapshot: false });
    if (result.ok) await fs.promises.rm(snapshotPath, { force: true }).catch(() => {});
    return { ...result, undone: result.ok === true };
  } catch (error) { return { ok: false, reason: error.message || 'invalid_backup' }; }
});
ipcMain.handle('backup:snapshot-status', async () => {
  if (blockedWhileLocked()) return blockedWhileLocked();
  try {
    const info = await fs.promises.stat(dataPath(BACKUP_SNAPSHOT_FILE));
    return { ok: true, hasSnapshot: true, createdAt: info.mtime.toISOString(), size: info.size };
  } catch { return { ok: true, hasSnapshot: false, createdAt: null, size: 0 }; }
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
  configurePanelMediaCapture();
  createMainWindow();
  for (let index = 1; index <= 8; index++) {
    globalShortcut.register(`CommandOrControl+${index}`, () => mainWindow?.webContents.send('global-shortcut', { key: String(index) }));
  }
  globalShortcut.register('CommandOrControl+K', () => mainWindow?.webContents.send('global-shortcut', { key: 'k' }));
  nativeTheme.on('updated', () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('system-theme', nativeTheme.shouldUseDarkColors ? 'dark' : 'light'); });
  startMemoryGuard();
  startIdleGuard();
  ensureTray();
  syncReminderFloater();
  app.on('activate', () => { if (!mainWindow || mainWindow.isDestroyed()) createMainWindow(); else showMainWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin' && !appPreferences.closeToTray) app.quit(); });
app.on('before-quit', (event) => {
  if (appQuitting) return;
  // B-07: aguardar o flush de accounts.json antes de sair. Antes o flush
  // era disparado sem await: uma saída dentro da janela do
  // debounce (120 ms) podia perder a última alteração de contas. O
  // preventDefault + app.quit() é o padrão do Electron para quit
  // assíncrono; a flag appQuitting evita o loop (o segundo before-quit
  // retorna imediatamente). O flush tem teto de 2 s para a saída nunca
  // travar se o disco falhar (a cadeia do flush já engole erros).
  // Alternativa considerada e descartada: escrita síncrona do snapshot
  // pendente no before-quit — bloquearia a saída em I/O de disco, e o
  // flush assíncrono já existe e é reutilizado aqui.
  event.preventDefault();
  appQuitting = true;
  const flushTimeout = new Promise((resolve) => setTimeout(resolve, 2000));
  Promise.race([flushAccountsWrites(), flushTimeout]).catch(() => {}).finally(() => {
    try { cleanupBeforeQuit(); } catch (error) { console.error('Falha na limpeza antes de sair:', error?.message || error); }
    app.quit();
  });
});
function cleanupBeforeQuit() {
  forceQuit = true;
  try { globalShortcut.unregisterAll(); } catch {}
  if(reminderFloaterWindow&&!reminderFloaterWindow.isDestroyed()){disposingReminderFloater=true;reminderFloaterWindow.destroy();reminderFloaterWindow=null;}
  if (powerSaveBlockerId !== null) { try { powerSaveBlocker.stop(powerSaveBlockerId); } catch {} powerSaveBlockerId = null; }
  for (const record of sessionRecoveryAttempts.values()) if (record?.timer) clearTimeout(record.timer);
  for (const timer of pasteLayoutTimers.values()) clearTimeout(timer);
  pasteLayoutTimers.clear();
  for (const timer of pasteRefreshTimers.values()) clearTimeout(timer);
  pasteRefreshTimers.clear();
  for (const timer of blackPaneCheckTimers.values()) clearTimeout(timer);
  blackPaneCheckTimers.clear();
  for (const timer of blackPaneWatchdogTimers.values()) clearInterval(timer);
  blackPaneWatchdogTimers.clear();
  if (memoryGuardTimer) { clearInterval(memoryGuardTimer); memoryGuardTimer = null; }
  if (idleGuardTimer) { clearInterval(idleGuardTimer); idleGuardTimer = null; }
  for (const timer of sessionStatusPollers.values()) clearInterval(timer);
}
