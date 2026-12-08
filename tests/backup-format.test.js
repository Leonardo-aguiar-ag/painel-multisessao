const test = require('node:test');
const assert = require('node:assert/strict');
const format = require('../src/backup-format');

const UUID = '11111111-2222-3333-4444-555555555555';
const UUID2 = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

test('allowlist de cookies aceita só whatsapp.com e subdomínios', () => {
  assert.equal(format.isAllowedBackupCookieDomain('whatsapp.com'), true);
  assert.equal(format.isAllowedBackupCookieDomain('.whatsapp.com'), true);
  assert.equal(format.isAllowedBackupCookieDomain('web.whatsapp.com'), true);
  assert.equal(format.isAllowedBackupCookieDomain('.web.whatsapp.com'), true);
  assert.equal(format.isAllowedBackupCookieDomain('WHATSAPP.COM'), true);
  assert.equal(format.isAllowedBackupCookieDomain('whatsapp.com.evil.com'), false);
  assert.equal(format.isAllowedBackupCookieDomain('evilwhatsapp.com'), false);
  assert.equal(format.isAllowedBackupCookieDomain('notwhatsapp.com'), false);
  assert.equal(format.isAllowedBackupCookieDomain('facebook.com'), false);
  assert.equal(format.isAllowedBackupCookieDomain(''), false);
  assert.equal(format.isAllowedBackupCookieDomain(null), false);
  assert.equal(format.isAllowedBackupCookieDomain(123), false);
});

test('cleanCookieGroups rejeita cookies fora da allowlist e conta rejeitados', () => {
  const { groups, rejected } = format.cleanCookieGroups([
    { accountId: UUID, cookies: [
      { name: 'wa', value: '1', domain: 'web.whatsapp.com', path: '/' },
      { name: 'evil', value: '2', domain: 'evil.com', path: '/' },
      { name: 'sneaky', value: '3', domain: 'whatsapp.com.evil.com', path: '/' },
      { name: '', value: '4', domain: 'web.whatsapp.com', path: '/' }
    ] },
    { accountId: 'invalido', cookies: [{ name: 'x', value: 'y', domain: 'web.whatsapp.com' }] },
    { accountId: UUID2, cookies: 'nao-e-array' }
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].accountId, UUID);
  assert.deepEqual(groups[0].cookies.map((cookie) => cookie.name), ['wa']);
  assert.equal(rejected, 3);
});

test('cleanBackupAccount preserva registro completo e remove caminho de extensão', () => {
  const account = format.cleanBackupAccount({
    id: UUID, label: ' Vendas ', createdAt: '2026-12-01T00:00:00.000Z', connected: true,
    tags: ['a', 'b', 'a', 'x'.repeat(40)], hiddenInSidebar: true,
    mediaSettings: { microphone: true, camera: 'sim', audioOutputEnabled: false },
    extensions: [{ id: 'ext-1', name: 'Extensão', path: 'C:\\Users\\x\\extensao' }, { id: '', name: 'sem-id' }],
    messageStats: { received: 5, sent: 3, observedAt: '2026-12-08T00:00:00.000Z', source: 'teste' }
  });
  assert.equal(account.id, UUID);
  assert.equal(account.label, 'Vendas');
  assert.equal(account.connected, false);
  assert.deepEqual(account.tags, ['a', 'b', 'x'.repeat(24)]);
  assert.equal(account.hiddenInSidebar, true);
  assert.deepEqual(account.mediaSettings, { microphone: true, camera: false, allowSpeakerSelection: false, audioOutputEnabled: false });
  assert.deepEqual(account.extensions, [{ id: 'ext-1', name: 'Extensão' }]);
  assert.equal(account.messageStats.received, 5);
  assert.equal(format.cleanBackupAccount({ id: 'curto', label: 'X' }), null);
  assert.equal(format.cleanBackupAccount({ id: UUID, label: '   ' }), null);
});

test('mergeBackupAccounts atualiza existentes, adiciona novas e preserva connected', () => {
  const existing = [{ id: UUID, label: 'Antigo', connected: true, tags: ['velha'], extensions: [{ id: 'e1', name: 'E1', path: 'C:\\x' }], customField: 'mantem' }];
  const imported = [
    { id: UUID, label: 'Novo nome', tags: ['nova'], hiddenInSidebar: true, mediaSettings: { microphone: true }, extensions: [{ id: 'e2', name: 'E2' }] },
    { id: UUID2, label: 'Segunda', createdAt: '2026-12-02T00:00:00.000Z' }
  ];
  const { accounts, added, updated } = format.mergeBackupAccounts(existing, imported, 32);
  assert.equal(accounts.length, 2);
  assert.equal(added, 1);
  assert.equal(updated, 1);
  const first = accounts.find((account) => account.id === UUID);
  assert.equal(first.label, 'Novo nome');
  assert.equal(first.connected, true);
  assert.equal(first.customField, 'mantem');
  assert.deepEqual(first.tags, ['nova']);
  assert.deepEqual(first.extensions, [{ id: 'e2', name: 'E2' }]);
  assert.equal(first.mediaSettings.microphone, true);
  const second = accounts.find((account) => account.id === UUID2);
  assert.equal(second.connected, false);
  assert.deepEqual(second.extensions, []);
  assert.throws(() => format.mergeBackupAccounts([], [{ id: UUID, label: 'A' }, { id: UUID2, label: 'B' }], 1), /account_limit_conflict/);
});

test('cleanQuickLinks, regras de automação e atalhos respeitam limites e formas', () => {
  const links = format.cleanQuickLinks([
    { id: 'l1', name: ' Painel ', url: 'https://exemplo.test', group: 'Trabalho', category: 'Site', pinned: true, order: 2 },
    { id: 'l2', name: '', url: 'https://exemplo.test' },
    { id: 'l3', name: 'Sem URL', url: '' }
  ]);
  assert.equal(links.length, 1);
  assert.equal(links[0].name, 'Painel');
  assert.deepEqual(format.cleanQuickLinkGroups(['A', 'B', 'A', '', 123]), ['A', 'B', '123']);
  const rules = format.cleanAutomationRules([
    { id: 'r1', keyword: ' orçamento ', tags: ['Prioridade', 'Prioridade'], createTask: true },
    { id: 'r2', keyword: '   ' },
    { id: 'r3', keyword: 'x'.repeat(100) }
  ]);
  assert.equal(rules.length, 2);
  assert.equal(rules[0].keyword, 'orçamento');
  assert.deepEqual(rules[0].tags, ['Prioridade']);
  assert.equal(format.cleanShortcuts({ openAgenda: 'Ctrl+Alt+A', unknownKey: 'X', undo: '  ' }).openAgenda, 'Ctrl+Alt+A');
  assert.deepEqual(Object.keys(format.cleanShortcuts({ unknownKey: 'X' })), []);
  assert.deepEqual(format.cleanShortcuts(null), {});
  const presets = format.cleanLayoutPresets({ Vendas: { mode: 'columns', width: 500, visibleAccountIds: [UUID, 'invalido'] }, Ruim: 'nao-e-objeto' });
  assert.equal(presets.Vendas.mode, 'columns');
  assert.deepEqual(presets.Vendas.visibleAccountIds, [UUID]);
  assert.equal(presets.Ruim, undefined);
});

test('cleanSessionStorageEntry aplica cotas do IndexedDB e marca truncamento', () => {
  const big = 'x'.repeat(200 * 1024);
  const entry = format.cleanSessionStorageEntry({
    accountId: UUID,
    localStorage: { token: 'abc', grande: 'y'.repeat(20000) },
    indexedDb: [
      { name: 'wawc', version: 3, stores: [
        { name: 's1', records: [{ key: 1, value: { a: 1 } }, { key: 2, value: big }, { key: 3, value: { b: 2 } }] },
        { name: 's2', records: Array.from({ length: 600 }, (_, i) => ({ key: i, value: i })) }
      ] },
      { name: 'inventario-antigo', version: 1 }
    ]
  });
  assert.equal(entry.localStorage.token, 'abc');
  assert.equal(entry.localStorage.grande.length, 10000);
  assert.equal(entry.indexedDb.length, 2);
  assert.equal(entry.indexedDb[0].stores[0].records.length, 2);
  assert.equal(entry.indexedDb[0].stores[0].skipped, 1);
  assert.equal(entry.indexedDb[0].stores[1].records.length, 500);
  assert.equal(entry.indexedDb[0].stores[1].truncated, true);
  assert.deepEqual(entry.indexedDb[1].stores, []);
  assert.equal(format.cleanSessionStorageEntry({ accountId: 'invalido', localStorage: {} }), null);
});

test('normalizeBackupData aceita v1 com defaults e v2 completo; rejeita inválidos', () => {
  const v1 = format.normalizeBackupData({ format: 'painel-multisessao-backup-data', version: 1, accounts: [{ id: UUID, label: 'A' }] });
  assert.equal(v1.sourceVersion, 1);
  assert.equal(v1.version, 2);
  assert.equal(v1.quickLinks, null);
  assert.equal(v1.preferences, null);
  assert.equal(v1.contacts, null);
  assert.equal(v1.webhookUrl, null);
  assert.deepEqual(v1.sessionStorage, []);
  assert.equal(v1.accounts[0].label, 'A');
  const v2 = format.normalizeBackupData({
    format: 'painel-multisessao-backup-data', version: 2, createdAt: '2026-12-08T00:00:00.000Z', appVersion: '0.22.13',
    accounts: [{ id: UUID, label: 'A' }],
    responses: [{ title: 'Oi', body: 'Olá' }],
    quickLinks: [{ id: 'l1', name: 'Site', url: 'https://exemplo.test' }],
    automationRules: [{ keyword: 'orcamento' }],
    shortcuts: { openAgenda: 'Ctrl+Alt+A' },
    dashboardHidden: ['w1'],
    layoutPresets: {},
    preferences: { memoryLimitMb: 2048, updateFeed: 'https://exemplo.test/feed' },
    layout: { mode: 'columns', width: 500 },
    contacts: [{ name: 'Legado' }],
    webhookUrl: 'https://exemplo.test/hook',
    whatsappSessionCookies: [{ accountId: UUID, cookies: [{ name: 'c', value: 'v', domain: 'evil.com' }] }],
    sessionStorage: [{ accountId: UUID, localStorage: { a: 'b' }, indexedDb: [{ name: 'wawc', version: 1, stores: [] }] }]
  });
  assert.equal(v2.sourceVersion, 2);
  assert.equal(v2.responses.length, 1);
  assert.equal(v2.quickLinks.length, 1);
  assert.equal(v2.automationRules.length, 1);
  assert.equal(v2.shortcuts.openAgenda, 'Ctrl+Alt+A');
  assert.equal(v2.preferences.memoryLimitMb, 2048);
  assert.equal(v2.layout.mode, 'columns');
  assert.equal(v2.contacts.length, 1);
  assert.equal(v2.webhookUrl, 'https://exemplo.test/hook');
  assert.equal(v2.cookiesRejected, 1);
  assert.deepEqual(v2.whatsappSessionCookies, [{ accountId: UUID, cookies: [] }]);
  assert.equal(v2.sessionStorage.length, 1);
  assert.throws(() => format.normalizeBackupData({ format: 'outro', version: 2, accounts: [] }), /invalid_backup/);
  assert.throws(() => format.normalizeBackupData({ format: 'painel-multisessao-backup-data', version: 3, accounts: [] }), /invalid_backup/);
  assert.throws(() => format.normalizeBackupData({ format: 'painel-multisessao-backup-data', version: 2 }), /invalid_backup/);
  assert.throws(() => format.normalizeBackupData(null), /invalid_backup/);
});

test('limpadores do cofre mantêm as regras anteriores', () => {
  assert.deepEqual(format.cleanBackupResponses([{ title: 'T', body: 'B' }, { title: '', body: 'B' }]).length, 1);
  assert.deepEqual(format.cleanBackupLeads([{ name: 'Fulano', cpf: '123' }])[0].stage, 'Novo');
  assert.deepEqual(format.cleanProductivityItems([{ a: 'x'.repeat(700), b: 1 }], 10)[0].a.length, 600);
  assert.deepEqual(format.cleanBackupNotes([{ title: 'N', body: 'x' }]).length, 1);
});
