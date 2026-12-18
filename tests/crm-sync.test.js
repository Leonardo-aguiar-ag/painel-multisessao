const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crm = require('../src/crm-sync');

test('status da sessão: verde conectado, amarelo QR, vermelho restrito/desconectado', () => {
  assert.deepEqual(crm.classifySessionStatus({ state: 'connected' }),
    { kind: 'connected', color: 'green', label: 'Conectado', enabled: true });
  assert.equal(crm.classifySessionStatus({ state: 'qr' }).color, 'yellow');
  assert.equal(crm.classifySessionStatus({ state: 'qr' }).enabled, false);
  assert.equal(crm.classifySessionStatus({ state: 'error', detail: 'número restrito' }).kind, 'restricted');
  assert.equal(crm.classifySessionStatus({ state: 'error', detail: 'número restrito' }).color, 'red');
  assert.equal(crm.classifySessionStatus({ state: 'idle' }).enabled, false);
  assert.equal(crm.classifySessionStatus(undefined).color, 'red');
});

test('seletor: prefer ordena primeiro, depois último usado, depois conectadas', () => {
  const accounts = [
    { id: 'a', label: 'Atendimento (11) 93415-2666' },
    { id: 'b', label: 'Disparo (11) 94287-6740' },
    { id: 'c', label: 'Pessoal' }
  ];
  const statuses = { a: { state: 'connected' }, b: { state: 'connected' }, c: { state: 'qr' } };
  const ordered = crm.orderAccountsForSelector(accounts, statuses, { prefer: '5511942876740', lastUsedAccountId: 'a' });
  assert.deepEqual(ordered.map((item) => item.account.id), ['b', 'a', 'c']);
  assert.equal(ordered[0].isPrefer, true);
  assert.equal(ordered[1].isLastUsed, true);
  assert.equal(crm.connectedAccounts(accounts, statuses).length, 2);
  assert.equal(crm.connectedAccounts(accounts, { a: { state: 'connected' } }).length, 1);
});

test('telefone só de texto legível, nunca inventado', () => {
  assert.equal(crm.extractPhoneFromText('+55 11 96477-8885'), '5511964778885');
  assert.equal(crm.extractPhoneFromText('Maria (11) 96477-8885'), '5511964778885');
  assert.equal(crm.extractPhoneFromText('Maria Silva'), null);
  assert.equal(crm.extractPhoneFromText('Pedido 12345678901'), null);
  assert.equal(crm.accountPhone({ label: 'Sem número' }), null);
});

test('etiqueta vira status/campanha; desconhecida não inventa', () => {
  assert.equal(crm.mapStatusFromLabels(['Cliente Tráfego pago', 'Em Negociação']), 'Em Negociação');
  assert.equal(crm.mapStatusFromLabels(['Negociacao']), 'Em Negociação');
  assert.equal(crm.mapStatusFromLabels(['Perfil Inválido']), 'Perfil Inválido');
  assert.equal(crm.mapStatusFromLabels(['VIP']), '');
  assert.equal(crm.detectCampaign(['SM1'], ''), 'SM1');
  assert.equal(crm.detectCampaign([], 'Olá! Quero simular. (OF1)'), 'OF1');
  assert.equal(crm.detectCampaign([], 'sem código'), '');
});

test('evento do contrato: campos, preview truncado, sem telefone = null', () => {
  const event = crm.buildCrmEvent({
    event: 'message_new', phone: '(11) 96477-8885', name: 'Lead',
    sessionPhone: '5511934152666', sessionLabel: 'Atendimento',
    labels: ['Cliente Tráfego pago', 'Em Atendimento', 'LEAD1'],
    lastMessagePreview: 'x'.repeat(400), ts: 123
  });
  assert.equal(event.phone, '5511964778885');
  assert.equal(event.campaign, 'LEAD1');
  assert.equal(event.status, 'Em Atendimento');
  assert.equal(event.lastMessagePreview.length, crm.MAX_PREVIEW);
  assert.equal(event.ts, 123);
  assert.equal(crm.buildCrmEvent({ event: 'message_new', phone: 'Maria' }), null);
  assert.equal(crm.buildCrmEvent({ event: 'outro', phone: '11964778885' }), null);
  for (const type of ['label_status', 'history', 'followup_due']) {
    assert.equal(crm.buildCrmEvent({ event: type, phone: '11964778885' }).event, type);
  }
});

test('dedupe/throttle e fila offline com retry limitado', () => {
  const seen = new Map();
  const event = crm.buildCrmEvent({ event: 'message_new', phone: '11964778885', lastMessagePreview: 'oi' });
  assert.equal(crm.shouldSendEvent(seen, event, 1000), true);
  assert.equal(crm.shouldSendEvent(seen, event, 2000), false);
  assert.equal(crm.shouldSendEvent(seen, event, 1000 + 11 * 60 * 1000), true);

  let queue = crm.enqueueEvent([], event);
  queue = crm.enqueueEvent(queue, event); // duplicado na fila não entra
  assert.equal(queue.length, 1);
  queue = crm.applySendResult(queue, false, 0);
  assert.equal(queue[0].attempts, 1);
  assert.ok(queue[0].nextAttemptAt > 0);
  assert.equal(crm.applySendResult(queue, true).length, 0);
  let exhausted = [{ event, attempts: crm.MAX_ATTEMPTS - 1, nextAttemptAt: 0 }];
  assert.equal(crm.applySendResult(exhausted, false).length, 0);
  assert.ok(crm.retryDelayMs(99) <= 5 * 60 * 1000);
});

test('followup_due: 2h30 em Negociação, direção segura, uma vez', () => {
  const now = 10 * 60 * 60 * 1000;
  const base = { labels: ['Em Negociação'], lastDirection: 'out', lastOutAt: now - crm.FOLLOWUP_AFTER_MS, lastInAt: 0, followupSentFor: 0, now };
  assert.equal(crm.shouldEmitFollowup(base), true);
  assert.equal(crm.shouldEmitFollowup({ ...base, lastOutAt: now - 60 * 1000 }), false);
  assert.equal(crm.shouldEmitFollowup({ ...base, labels: ['Em Atendimento'] }), false);
  assert.equal(crm.shouldEmitFollowup({ ...base, lastDirection: 'unknown' }), false);
  assert.equal(crm.shouldEmitFollowup({ ...base, lastInAt: now - 1000 }), false);
  assert.equal(crm.shouldEmitFollowup({ ...base, followupSentFor: base.lastOutAt }), false);
});

test('URL do CRM exige HTTPS sem credencial; padrão é o endpoint combinado', () => {
  assert.equal(crm.DEFAULT_CRM_URL, 'https://crm-recuperacao.vercel.app/api/meta-alerts?action=painel-sync');
  assert.equal(crm.validateCrmUrl(crm.DEFAULT_CRM_URL).ok, true);
  assert.equal(crm.validateCrmUrl('http://exemplo.com/x').ok, false);
  assert.equal(crm.validateCrmUrl('https://user:pass@exemplo.com/x').ok, false);
});

test('notificação respeita silencioso e limita rajada por sessão', () => {
  assert.equal(crm.shouldNotifyNewMessage({ muted: true, lastNotifiedAt: 0, now: 999999 }), false);
  assert.equal(crm.shouldNotifyNewMessage({ muted: false, lastNotifiedAt: 1000, now: 2000 }), false);
  assert.equal(crm.shouldNotifyNewMessage({ muted: false, lastNotifiedAt: 0, now: 999999 }), true);
});

test('observer é somente leitura e main/renderer estão ligados', () => {
  const script = crm.buildWhatsAppObserverScript();
  assert.doesNotMatch(script, /\.click\(|dispatchEvent|innerHTML\s*=/);
  assert.match(script, /cell-frame-container/);
  const root = path.join(__dirname, '..');
  const main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'src/renderer.js'), 'utf8');
  const preload = fs.readFileSync(path.join(root, 'src/preload.js'), 'utf8');
  assert.match(main, /x-painel-secret/);
  assert.match(main, /safeStorage\.encryptString\(patch\.secret/);
  assert.doesNotMatch(main, /logger\.\w+\([^)]*secret/i);
  assert.match(main, /observeChatsForCrm/);
  assert.match(main, /mutedNotificationAccountIds/);
  assert.match(preload, /crm:status/);
  assert.match(renderer, /Integração CRM/);
  assert.match(renderer, /session-status-dot status-/);
  assert.match(renderer, /connected\.length === 1/);
  assert.match(renderer, /Último usado/);
});
