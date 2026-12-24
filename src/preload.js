const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('panelApi', {
  status: () => ipcRenderer.invoke('app:status'),
  preferences: {
    load: () => ipcRenderer.invoke('app:preferences:load'),
    update: (patch) => ipcRenderer.invoke('app:preferences:update', patch)
  },
  memory: () => ipcRenderer.invoke('app:memory'),
  metrics: () => ipcRenderer.invoke('app:metrics'),
  media: { systemStatus: () => ipcRenderer.invoke('media:system-status') },
  theme: { set: (theme) => ipcRenderer.invoke('theme:set', theme) },
  accounts: {
    list: () => ipcRenderer.invoke('accounts:list'),
    reorder: (orderedIds) => ipcRenderer.invoke('accounts:reorder', orderedIds),
    restoreSaved: () => ipcRenderer.invoke('accounts:restore-saved'),
    statuses: () => ipcRenderer.invoke('accounts:statuses'),
    metrics: () => ipcRenderer.invoke('accounts:metrics'),
    recover: (id) => ipcRenderer.invoke('accounts:recover', id),
    unread: () => ipcRenderer.invoke('accounts:unread'),
    add: (label) => ipcRenderer.invoke('accounts:add', label),
    updateProfile: (id, profile) => ipcRenderer.invoke('accounts:update-profile', id, profile),
    markConnected: (id, connected) => ipcRenderer.invoke('accounts:mark-connected', id, connected),
    updateMediaSettings: (id, settings) => ipcRenderer.invoke('accounts:update-media-settings', id, settings),
    open: (id) => ipcRenderer.invoke('accounts:open', id),
    openPhone: (id, phone, text) => ipcRenderer.invoke('accounts:open-phone', id, phone, text),
    suspend: (id) => ipcRenderer.invoke('accounts:suspend', id),
    hideAll: () => ipcRenderer.invoke('accounts:hide-all'),
    remove: (id) => ipcRenderer.invoke('accounts:remove', id)
  },
  layout: {
    setMode: (mode) => ipcRenderer.invoke('layout:set-mode', mode),
    setLayout: (layout) => ipcRenderer.invoke('layout:set-layout', layout),
    save: () => ipcRenderer.invoke('layout:save'),
    setChrome: (layout) => ipcRenderer.invoke('layout:set-chrome', layout),
    setVisible: (ids) => ipcRenderer.invoke('layout:set-visible', ids),
    setZoom: (accountId, value) => ipcRenderer.invoke('layout:set-zoom', accountId, value)
  },
  extensions: {
    install: (accountId) => ipcRenderer.invoke('extensions:install', accountId),
    discover: (accountId) => ipcRenderer.invoke('extensions:discover', accountId),
    importDiscovered: (accountId, token) => ipcRenderer.invoke('extensions:import-discovered', accountId, token),
    openPopup: (accountId, extensionId) => ipcRenderer.invoke('extensions:open-popup', accountId, extensionId),
    closePopup: (accountId) => ipcRenderer.invoke('extensions:close-popup', accountId),
    closeActivePopup: () => ipcRenderer.invoke('extensions:close-active-popup'),
    remove: (accountId, extensionId) => ipcRenderer.invoke('extensions:remove', accountId, extensionId)
  },
  chats: {
    search: (query, filters) => ipcRenderer.invoke('chats:search', query, filters || {}),
    inbox: (filters) => ipcRenderer.invoke('chats:inbox', filters || {}),
    open: (accountId, name, phone) => ipcRenderer.invoke('chats:open', accountId, name, phone),
    insertReply: (accountId, text) => ipcRenderer.invoke('chats:insert-reply', accountId, text)
  },
  crm: {
    status: () => ipcRenderer.invoke('crm:status'),
    configure: (patch) => ipcRenderer.invoke('crm:configure', patch),
    test: () => ipcRenderer.invoke('crm:test'),
    // Aba CRM (0.22.34): o main valida, busca com o segredo e devolve só a
    // resposta sanitizada. Nenhum método aqui recebe ou expõe o segredo.
    buscar: (q) => ipcRenderer.invoke('crm:panel', 'buscar', { q }),
    ficha: (input) => ipcRenderer.invoke('crm:panel', 'ficha', input || {}),
    atualizarStatus: (input) => ipcRenderer.invoke('crm:panel', 'status', input || {}),
    adicionarNota: (input) => ipcRenderer.invoke('crm:panel', 'nota', input || {}),
    criarTarefa: (input) => ipcRenderer.invoke('crm:panel', 'tarefa', input || {}),
    criarLead: (input) => ipcRenderer.invoke('crm:panel', 'criar', input || {}),
    links: {
      list: () => ipcRenderer.invoke('crm:links:list'),
      upsert: (input) => ipcRenderer.invoke('crm:links:upsert', input || {}),
      remove: (input) => ipcRenderer.invoke('crm:links:remove', input || {})
    }
  },
  batch: {
    guard: () => ipcRenderer.invoke('batch:guard'),
    updateGuard: (patch) => ipcRenderer.invoke('batch:guard:update', patch || {}),
    plan: (input) => ipcRenderer.invoke('batch:plan', input || {})
  },
  docs: {
    list: (fichaId) => ipcRenderer.invoke('docs:list', fichaId || ''),
    save: (input) => ipcRenderer.invoke('docs:save', input || {})
  },
  recordings: {
    list: () => ipcRenderer.invoke('recordings:list'),
    save: (input) => ipcRenderer.invoke('recordings:save', input || {}),
    read: (storedName) => ipcRenderer.invoke('recordings:read', storedName),
    remove: (storedName) => ipcRenderer.invoke('recordings:remove', storedName),
    openFolder: () => ipcRenderer.invoke('recordings:open-folder')
  },
  notifications: { setMuted: (accountIds) => ipcRenderer.invoke('notifications:set-muted', accountIds) },
  clipboard: { writeText: (text) => ipcRenderer.invoke('clipboard:write-text', text) },
  vault: {
    load: () => ipcRenderer.invoke('vault:load'),
    save: (value) => ipcRenderer.invoke('vault:save', value)
  },
  backup: {
    export: (value, passphrase) => ipcRenderer.invoke('backup:export', value, passphrase),
    restore: (passphrase, value) => ipcRenderer.invoke('backup:restore', passphrase, value),
    undoRestore: (passphrase) => ipcRenderer.invoke('backup:undo-restore', passphrase),
    snapshotStatus: () => ipcRenderer.invoke('backup:snapshot-status')
  },
  lock: { engage: () => ipcRenderer.invoke('lock:engage'), status: () => ipcRenderer.invoke('lock:status'), configure: (password) => ipcRenderer.invoke('lock:configure', password), verify: (password) => ipcRenderer.invoke('lock:verify', password) },
  reminders: { notify: (id) => ipcRenderer.invoke('reminders:notify', id), show: () => ipcRenderer.invoke('reminders:show') },
  google: { status: () => ipcRenderer.invoke('google:status'), configure: (id, secret) => ipcRenderer.invoke('google:configure', id, secret), connect: () => ipcRenderer.invoke('google:connect'), calendars: () => ipcRenderer.invoke('google:calendars'), selectCalendar: (id, name) => ipcRenderer.invoke('google:select-calendar', id, name), disconnect: () => ipcRenderer.invoke('google:disconnect'), sync: (item, kind, operation) => ipcRenderer.invoke('google:sync', item, kind, operation), flush: () => ipcRenderer.invoke('google:flush'), pull: () => ipcRenderer.invoke('google:pull') },
  tools: {
    lookupCep: (cep) => ipcRenderer.invoke('tools:lookup-cep', cep),
    openOfficialSite: (siteId) => ipcRenderer.invoke('tools:open-official-site', siteId),
    openUrl: (url) => ipcRenderer.invoke('tools:open-url', url),
    dial: (phone) => ipcRenderer.invoke('tools:dial', phone),
    openText: () => ipcRenderer.invoke('tools:open-text'),
    importBookmarks: () => ipcRenderer.invoke('tools:import-bookmarks'),
    saveText: (title, content) => ipcRenderer.invoke('tools:save-text', title, content)
  },
  updates: {
    check: () => ipcRenderer.invoke('updates:check'),
    download: () => ipcRenderer.invoke('updates:download'),
    install: () => ipcRenderer.invoke('updates:install')
  },
  onSessionStatus: (callback) => subscribe('session-status', callback),
  onMetrics: (callback) => subscribe('app-metrics', callback),
  onSessionMetrics: (callback) => subscribe('session-metrics', callback),
  onSessionAlertOpen: (callback) => subscribe('session-alert-open', callback),
  onExtensionLoadError: (callback) => subscribe('extension-load-error', callback),
  onSessionError: (callback) => subscribe('wa-session-error', callback),
  onUnreadCount: (callback) => subscribe('unread-count', callback),
  onUnreadOpen: (callback) => subscribe('unread-open', callback),
  onWhatsAppNotification: (callback) => subscribe('whatsapp-notification', callback),
  onReminderOpen: (callback) => subscribe('reminder-open', callback),
  onOpenConversationRequest: (callback) => subscribe('open-conversation-request', callback),
  onCrmConversationContext: (callback) => subscribe('crm-conversation-context', callback),
  onReminderCommand: (callback) => subscribe('reminder-command', callback),
  onUpdateEvent: (callback) => subscribe('updates:event', callback),
  onLayoutUpdated: (callback) => subscribe('layout-updated', callback),
  onMemoryGuard: (callback) => subscribe('memory-guard', callback),
  onGlobalShortcut: (callback) => subscribe('global-shortcut', callback),
  onPanelShortcut: (callback) => subscribe('panel-shortcut', callback),
  onSystemTheme: (callback) => subscribe('system-theme', callback)
});
