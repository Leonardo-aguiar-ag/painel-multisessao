const test = require('node:test');
const assert = require('node:assert/strict');
const { applyRules, searchAll, summarizeDashboard, stabilityAlerts, memoryLeakSignal } = require('../src/operations-core.js');

test('automação aplica etiquetas e cria tarefa quando a mensagem corresponde', () => {
  const result = applyRules([{ keyword: 'orçamento', tags: ['prioridade'], createTask: true }], { contact: 'Ana', message: 'Gostaria de orçamento' });
  assert.deepEqual(result.tags, ['prioridade']);
  assert.equal(result.automationTask, true);
});

test('automação não dispara com palavra ausente e limita etiquetas', () => {
  const result = applyRules([{ keyword: 'urgente', tags: ['nova'] }], { message: 'Olá', tags: ['existente'] });
  assert.deepEqual(result.tags, ['existente']);
  assert.equal(result.automationTask, undefined);
});

test('busca global encontra telefone, nota, tarefa e mensagem da Inbox', () => {
  const common = { accounts: [], leads: [{ name: 'Maria', phone: '11999999999', stage: 'Novo' }], notes: [{ title: 'Contrato', body: 'Enviar contrato' }], tasks: [{ title: 'Retornar ligação', description: 'Enviar contrato para Maria' }], notifications: [{ contact: 'João', message: 'Preciso de contrato', accountLabel: 'Vendas' }] };
  assert.equal(searchAll({ query: '11999999999', ...common })[0].type, 'Lead');
  assert.equal(searchAll({ query: 'contrato', ...common }).length, 3);
});

test('dashboard calcula conversão, atrasos e leads sem retorno', () => {
  const result = summarizeDashboard({ now: Date.parse('2026-01-10T12:00:00Z'), leads: [{ id: '1', stage: 'Concluído', responsible: 'Ana' }, { id: '2', stage: 'Em contato', responsible: 'Ana' }, { id: '3', stage: 'Novo' }], tasks: [{ id: 't1', leadId: '2', status: 'pending', at: '2026-01-11T12:00:00Z' }, { id: 't2', status: 'pending', at: '2026-01-01T12:00:00Z' }], notifications: [{ read: false, archived: false }], messageStats: { a: { received: 4, sent: 2 } } });
  assert.equal(result.conversionRate, 33.3);
  assert.equal(result.overdueTasks, 1);
  assert.equal(result.leadsWithoutReturn, 1);
  assert.equal(result.sessions[0].total, 6);
});

test('estabilidade alerta reconexão repetida e sessão sem atualização', () => {
  const alerts = stabilityAlerts({ now: Date.parse('2026-01-10T12:00:00Z'), accounts: [{ id: 'a', label: 'Vendas' }], sessionStatuses: { a: { state: 'loading', attempts: 3, updatedAt: '2026-01-10T10:00:00Z' } } });
  assert.deepEqual(alerts.map((item) => item.code), ['reconnect-loop', 'stale-session']);
});

test('memória sinaliza crescimento monotônico relevante', () => {
  assert.equal(memoryLeakSignal([{ totalMb: 400 }, { totalMb: 470 }, { totalMb: 550 }], 100).signal, true);
  assert.equal(memoryLeakSignal([{ totalMb: 400 }, { totalMb: 380 }, { totalMb: 550 }], 100).signal, false);
});
