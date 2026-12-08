const test = require('node:test');
const assert = require('node:assert/strict');
const format = require('../src/backup-format');

const UUID = '11111111-2222-3333-4444-555555555555';
const UUID2 = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
// O plano de restauração (normalize + merge + limpeza de cookies) é puro:
// ele valida TUDO antes de qualquer escrita no cofre/accounts.json. Estes
// testes cobrem esse contrato — a aplicação em si vive no main (Electron)
// e é verificada manualmente no app. Nenhum dado real é usado.
function buildRestorePlan(backup, existingAccounts, maxAccounts = 32) {
  const normalized = format.normalizeBackupData(backup);
  const merged = format.mergeBackupAccounts(existingAccounts, normalized.accounts, maxAccounts);
  const cookies = format.cleanCookieGroups(backup.whatsappSessionCookies);
  return { normalized, merged, cookies };
}
test('plano de restauração v2 é validado por inteiro antes de aplicar', () => {
  const backup = {
    format: 'painel-multisessao-backup-data', version: 2,
    accounts: [{ id: UUID, label: 'Vendas', tags: ['a'] }],
    responses: [{ title: 'Oi', body: 'Olá' }],
    quickLinks: [{ id: 'l1', name: 'Site', url: 'https://exemplo.test' }],
    whatsappSessionCookies: [{ accountId: UUID, cookies: [{ name: 'c', value: 'v', domain: 'web.whatsapp.com', path: '/' }] }],
    sessionStorage: [{ accountId: UUID, localStorage: { a: 'b' }, indexedDb: [{ name: 'wawc', version: 1, stores: [] }] }]
  };
  const plan = buildRestorePlan(backup, [{ id: UUID, label: 'Antigo', connected: true }]);
  assert.equal(plan.merged.accounts.length, 1);
  assert.equal(plan.merged.accounts[0].label, 'Vendas');
  assert.equal(plan.merged.accounts[0].connected, true);
  assert.equal(plan.normalized.quickLinks.length, 1);
  assert.equal(plan.cookies.groups[0].cookies.length, 1);
  assert.equal(plan.cookies.rejected, 0);
  assert.equal(plan.normalized.sessionStorage[0].localStorage.a, 'b');
});
test('plano v1 é aceito e preserva o que o v1 não continha', () => {
  const plan = buildRestorePlan(
    { format: 'painel-multisessao-backup-data', version: 1, accounts: [{ id: UUID, label: 'A' }] },
    []
  );
  assert.equal(plan.normalized.sourceVersion, 1);
  assert.equal(plan.normalized.quickLinks, null);
  assert.equal(plan.normalized.preferences, null);
  assert.equal(plan.normalized.contacts, null);
  assert.equal(plan.merged.added, 1);
});
test('plano inválido falha antes de qualquer escrita (nada é aplicado)', () => {
  const existing = [{ id: UUID, label: 'Atual' }];
  assert.throws(() => buildRestorePlan({ format: 'outro', version: 2, accounts: [] }, existing), /invalid_backup/);
  assert.throws(() => buildRestorePlan({ format: 'painel-multisessao-backup-data', version: 9, accounts: [] }, existing), /invalid_backup/);
  assert.throws(() => buildRestorePlan({ format: 'painel-multisessao-backup-data', version: 2 }, existing), /invalid_backup/);
  // Limite de perfis também é validado no plano, não no meio da escrita.
  assert.throws(() => buildRestorePlan(
    { format: 'painel-multisessao-backup-data', version: 2, accounts: [{ id: UUID, label: 'A' }, { id: UUID2, label: 'B' }] },
    [{ id: UUID, label: 'Atual' }], 1
  ), /account_limit_conflict/);
  // O estado existente não foi tocado pela tentativa.
  assert.deepEqual(existing, [{ id: UUID, label: 'Atual' }]);
});
test('plano rejeita cookies fora da allowlist sem tocar nos válidos', () => {
  const plan = buildRestorePlan(
    { format: 'painel-multisessao-backup-data', version: 2, accounts: [{ id: UUID, label: 'A' }],
      whatsappSessionCookies: [{ accountId: UUID, cookies: [
        { name: 'ok', value: '1', domain: 'web.whatsapp.com' },
        { name: 'ruim', value: '2', domain: 'attacker.test' }
      ] }] },
    []
  );
  assert.equal(plan.cookies.groups[0].cookies.length, 1);
  assert.equal(plan.cookies.groups[0].cookies[0].name, 'ok');
  assert.equal(plan.cookies.rejected, 1);
});
