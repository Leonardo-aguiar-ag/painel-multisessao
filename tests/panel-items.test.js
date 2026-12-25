'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const items = require('../src/panel-items');

test('item2: lead SM1/RMKT1 vira alerta prioritário, conversa comum não', () => {
  const lead = items.classifyLeadAlert({ accountId: 'a1', contact: 'Junior', message: 'Quero simular (RMKT1)' });
  assert.equal(lead.isLead, true); assert.equal(lead.campaign, 'RMKT1');
  assert.equal(lead.priority, 'high'); assert.match(lead.title, /Lead novo RMKT1/);
  const comum = items.classifyLeadAlert({ contact: 'Mãe', message: 'oi' });
  assert.equal(comum.isLead, false); assert.equal(comum.priority, 'normal');
});

test('item3: etiqueta automática só completa o que falta, sem inventar campanha', () => {
  const r = items.desiredLabels(['SM1'], 'simulação SM1');
  assert.deepEqual(r.missing, ['Cliente Tráfego pago', 'Atendimento']);
  assert.equal(items.desiredLabels([], 'oi, quero preço').campaign, '');
  assert.deepEqual(items.desiredLabels(['Cliente Tráfego pago', 'NT1', 'Atendimento'], '').missing, []);
});

test('item6: sessão travada não trava a caixa única (timeout + paralelo)', async () => {
  const started = Date.now();
  const { results, skipped } = await items.collectWithTimeout(['a', 'travada', 'b'], async (id) => {
    if (id === 'travada') return new Promise(() => {});
    return id.toUpperCase();
  }, { timeoutMs: 150, concurrency: 3 });
  assert.deepEqual(results.sort(), ['A', 'B']);
  assert.equal(skipped.length, 1); assert.equal(skipped[0].reason, 'timeout');
  assert.ok(Date.now() - started < 1500);
});

test('item9: aviso só na queda conectado->QR, com dedupe', () => {
  const now = 10000000;
  assert.ok(items.sessionDropAlert({ previousState: 'connected', state: 'qr', accountLabel: '2666', now }));
  assert.equal(items.sessionDropAlert({ previousState: 'qr', state: 'qr', now }), null);
  assert.equal(items.sessionDropAlert({ previousState: 'connected', state: 'connected', now }), null);
  assert.equal(items.sessionDropAlert({ previousState: 'connected', state: 'error', now, lastAlertAt: now - 1000 }), null);
});

test('item5: diagnóstico de gravação honesto', () => {
  const ok = items.recordingDiagnostics({ platform: 'win32', hasMediaRecorder: true, mime: 'audio/webm', micPermission: 'granted' });
  assert.equal(ok.ready, true); assert.match(ok.manualTest, /Windows/);
  assert.equal(items.recordingDiagnostics({ platform: 'linux' }).ready, false);
});

test('item10: backup de conversas sanitizado + retenção', () => {
  const backup = items.buildConversationBackup([{ accountId: 'a', accountLabel: '2666', chats: [
    { name: 'Junior', preview: 'simular RMKT1', labels: [], unread: true }, { name: '' }
  ] }], new Date('2026-12-25T20:00:00Z'));
  assert.equal(backup.totalChats, 1);
  assert.equal(backup.sessions[0].chats[0].campaign, 'RMKT1');
  assert.equal(items.conversationBackupFilename(new Date('2026-12-25T20:00:00Z')), 'conversas-2026-12-25.json');
  const names = Array.from({ length: 35 }, (_, i) => `conversas-2026-11-${String(i + 1).padStart(2, '0')}.json`);
  assert.equal(items.pruneBackupFiles(names, 30).length, 5);
});
