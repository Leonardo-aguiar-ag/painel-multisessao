/**
 * Testes de ESPECIFICAÇÃO de src/google-calendar.js (A-03/M-05, Fase 3.3).
 *
 * Estes testes descrevem o comportamento especificado no diagnóstico
 * (docs/auditoria-diagnostico.md, §6 Fase 3.3) e ainda NÃO implementado
 * neste clone — a Fase 3 o implementa em paralelo em outro clone. Até a
 * integração, estes testes FALHAM de propósito e funcionam como detector.
 *
 * Contrato especificado (e assumido aqui):
 *   - pull() percorre `nextPageToken` em loop, acumula os itens de TODAS as
 *     páginas e só então salva `nextSyncToken`.
 *   - Erro 410: UMA única nova tentativa com `syncToken: null`; se persistir,
 *     retorna erro estruturado (sem recursão).
 *   - 401/403/429/5xx: erro estruturado `{ ok: false, reason: ... }` em vez
 *     de enfileirar silenciosamente; 429/5xx com backoff exponencial
 *     limitado (ex. do diagnóstico: 3 tentativas, 1 s → 4 s → 16 s).
 *   - Sucesso de pull(): `{ ok: true, items: [...] }` (o teste aceita
 *     também o array puro legado como `items`, para não travar a Fase 3
 *     no formato de sucesso — o que é exigido é o formato do ERRO).
 *   - Reasons nomeados no diagnóstico: 'google_unauthorized' (401) e
 *     'google_rate_limited' (429). Para 5xx, exige-se apenas `reason`
 *     string não vazia (o nome exato fica a critério da Fase 3).
 *   - sync() com erro permanente (401) NÃO enfileira: `pendingSync`
 *     continua 0. Erro transitório com backoff esgotado (429/5xx) É
 *     enfileirado para o flushQueue retentar depois (limitado a 3
 *     tentativas, depois vai para flushFailed) — o item não pode ser
 *     perdido. (Realinhado na integração: o teste original esperava erro
 *     estruturado sem fila para o 429 esgotado; a fila com retry limitado
 *     é o comportamento desenhado da Fase 3 e preserva a sincronização.)
 *   - Backoff: exige-se apenas que exista algum atraso entre tentativas
 *     (tempo simulado >= 250 ms para 2 tentativas), sem fixar a base —
 *     o diagnóstico dá 1 s → 4 s → 16 s como exemplo.
 *
 * HTTP é mockado (patch de `https.request`); a API real do Google nunca é
 * chamada. O avanço do tempo usa `t.mock.timers` (setTimeout, Date e
 * timers/promises são todos avançados por `tick`), então os testes rodam
 * em milissegundos de tempo real mesmo com backoff de segundos.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { EventEmitter } = require('node:events');
const { createGoogleCalendar } = require('../src/google-calendar');

const identityStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value) => Buffer.from(value, 'utf8'),
  decryptString: (value) => Buffer.from(value).toString('utf8'),
};

function makeCalendar(dir, { syncToken = null } = {}) {
  const state = {
    clientId: 'id-teste.apps.googleusercontent.com',
    clientSecret: 'segredo-teste',
    tokens: { access_token: 'tok-teste', refresh_token: 'ref-teste', expires_at: Date.now() + 3600_000 },
    calendarId: 'primary',
    calendarName: 'Principal',
    syncToken,
    queue: [],
    lastSyncAt: null,
  };
  fs.writeFileSync(path.join(dir, 'google-calendar.bin'), JSON.stringify(state));
  return createGoogleCalendar({ app: { getPath: () => dir }, safeStorage: identityStorage, shell: {} });
}

function readState(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'google-calendar.bin'), 'utf8'));
}

function gEvent(id, painelId, extra = {}) {
  return {
    id,
    summary: extra.summary || `Evento ${id}`,
    status: extra.status || 'confirmed',
    start: { dateTime: extra.at || '2026-12-09T10:00:00-03:00' },
    extendedProperties: {
      private: {
        painelId,
        painelTipo: extra.kind || 'reminder',
        painelPriority: 'normal',
        painelType: 'follow-up',
        painelLeadId: '',
        painelAccountId: '',
        painelNote: '',
      },
    },
  };
}

/** Mock de https.request: cada chamada consome a próxima resposta do roteiro. */
function installHttpsMock(script) {
  const original = https.request;
  const calls = [];
  let dead = false;
  https.request = (options, callback) => {
    if (dead) {
      // Teste encerrado (ex.: pull() em loop por 410 sem limite): devolve um
      // request que nunca responde, para a cadeia órfã travar sem rede e sem
      // contaminar o mock do teste seguinte.
      const stub = new EventEmitter();
      stub.setTimeout = () => stub;
      stub.write = () => true;
      stub.destroy = () => {};
      stub.end = () => stub;
      return stub;
    }
    const callIndex = calls.length;
    calls.push({ method: options.method || 'GET', path: options.path || '', url: `https://${options.hostname}${options.path || ''}` });
    const req = new EventEmitter();
    req.setTimeout = () => req;
    req.write = () => true;
    req.destroy = () => {};
    req.end = () => {
      const scripted = typeof script === 'function' ? script(callIndex, calls[callIndex]) : script[Math.min(callIndex, script.length - 1)];
      const fakeRes = new EventEmitter();
      fakeRes.statusCode = scripted.status;
      fakeRes.setEncoding = () => {};
      process.nextTick(() => {
        if (dead) return;
        callback(fakeRes);
        process.nextTick(() => {
          if (dead) return;
          if (scripted.body !== undefined) fakeRes.emit('data', JSON.stringify(scripted.body));
          fakeRes.emit('end');
        });
      });
      return req;
    };
    return req;
  };
  return { calls, kill: () => { dead = true; }, restore: () => { https.request = original; } };
}

/**
 * Executa `fn()` (que devolve a promise da operação) avançando relógios
 * mockados em passos de 50 ms simulados até concluir ou esgotar o teto.
 * Devolve { settled, value, error, simulatedMs, requests } sem travar:
 * se a implementação entrar em loop (ex.: recursão de 410 sem limite),
 * o teto estoura e o teste falha com o nº de requisições feitas.
 */
async function runWithMockTimers(t, fn, { maxSimMs = 120000, stepMs = 50 } = {}) {
  t.mock.timers.enable();
  const startedSim = Date.now();
  let settled = false;
  let value;
  let error;
  Promise.resolve()
    .then(fn)
    .then((v) => { settled = true; value = v; }, (e) => { settled = true; error = e; });
  let simulatedMs = 0;
  try {
    for (let elapsed = 0; elapsed < maxSimMs && !settled; elapsed += stepMs) {
      t.mock.timers.tick(stepMs);
      for (let i = 0; i < 5; i++) await new Promise((resolve) => process.nextTick(resolve));
    }
  } finally {
    simulatedMs = Date.now() - startedSim;
    t.mock.timers.reset();
  }
  return { settled, value, error, simulatedMs };
}

/** Normaliza o retorno de pull(): array legado ou { ok: true, items }. */
function pullItems(result) {
  if (Array.isArray(result)) return result;
  if (result && result.ok === true && Array.isArray(result.items)) return result.items;
  assert.fail(`pull() deveria devolver os itens (array ou { ok: true, items }); recebido: ${JSON.stringify(result)}`);
  return [];
}

function setup(t, script, { syncToken = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-gcal-'));
  const mock = installHttpsMock(script);
  const calendar = makeCalendar(dir, { syncToken });
  t.after(() => {
    mock.kill(); // trava cadeias órfãs (ex.: retry infinito de 410) antes de restaurar
    mock.restore();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, mock, calendar };
}

test('pull acumula itens de todas as páginas e só então salva nextSyncToken', async (t) => {
  const { dir, mock, calendar } = setup(t, [
    { status: 200, body: { items: [gEvent('g1', 'p1')], nextPageToken: 'tok-2' } },
    { status: 200, body: { items: [gEvent('g2', 'p2')], nextSyncToken: 'sync-final' } },
  ]);
  const run = await runWithMockTimers(t, () => calendar.pull());
  assert.equal(run.settled, true, 'pull() não concluiu');
  assert.equal(run.error, undefined, `pull() lançou: ${run.error?.message}`);
  const items = pullItems(run.value);
  assert.deepEqual(items.map((i) => i.id).sort(), ['p1', 'p2']);
  assert.equal(mock.calls.length, 2, `esperava 2 requisições (2 páginas), feitas: ${mock.calls.length}`);
  assert.ok(mock.calls[1].path.includes('pageToken=tok-2'), `2ª página sem pageToken: ${mock.calls[1].path}`);
  assert.ok(mock.calls[0].path.includes('maxResults=250'), '1ª página sem maxResults=250');
  assert.equal(readState(dir).syncToken, 'sync-final', 'nextSyncToken só deve ser salvo após a última página');
});

test('pull com 410 persistente faz no máximo uma nova tentativa e retorna erro estruturado', async (t) => {
  const { mock, calendar } = setup(t, () => ({ status: 410, body: { error: { message: 'Sync token expired' } } }), { syncToken: 'sync-antigo' });
  const run = await runWithMockTimers(t, () => calendar.pull());
  assert.equal(run.settled, true, `pull() não concluiu: 410 gerou ${mock.calls.length} requisições sem parar (recursão sem limite?)`);
  assert.equal(run.error, undefined, `pull() lançou em vez de retornar erro estruturado: ${run.error?.message}`);
  assert.ok(mock.calls.length <= 2, `410 deveria gerar no máximo 2 requisições (1 + 1 retry), gerou ${mock.calls.length}`);
  assert.equal(run.value?.ok, false);
  assert.match(String(run.value?.reason || ''), /410|sync|expired/i, `reason deveria indicar sync expirado: ${JSON.stringify(run.value)}`);
});

test('pull com 410 se recupera com uma nova tentativa (syncToken limpo) e continua', async (t) => {
  const { dir, mock, calendar } = setup(t, [
    { status: 410, body: { error: { message: 'Sync token expired' } } },
    { status: 200, body: { items: [gEvent('g1', 'p1')], nextSyncToken: 'sync-novo' } },
  ], { syncToken: 'sync-antigo' });
  const run = await runWithMockTimers(t, () => calendar.pull());
  assert.equal(run.settled, true, 'pull() não concluiu');
  assert.equal(run.error, undefined, `pull() lançou: ${run.error?.message}`);
  const items = pullItems(run.value);
  assert.deepEqual(items.map((i) => i.id), ['p1']);
  assert.equal(mock.calls.length, 2, `esperava 2 requisições (410 + retry), feitas: ${mock.calls.length}`);
  assert.ok(!mock.calls[1].path.includes('syncToken='), `retry deveria limpar o syncToken: ${mock.calls[1].path}`);
  assert.ok(mock.calls[1].path.includes('timeMin='), `retry deveria usar timeMin: ${mock.calls[1].path}`);
  assert.equal(readState(dir).syncToken, 'sync-novo');
});

test('pull com 401 retorna erro estruturado sem retry e sem alterar o syncToken', async (t) => {
  const { dir, mock, calendar } = setup(t, () => ({ status: 401, body: { error: { message: 'Invalid Credentials' } } }), { syncToken: 'sync-antigo' });
  const run = await runWithMockTimers(t, () => calendar.pull());
  assert.equal(run.settled, true, 'pull() não concluiu');
  assert.equal(run.error, undefined, `pull() lançou em vez de retornar erro estruturado: ${run.error?.message}`);
  assert.equal(mock.calls.length, 1, `401 não deve gerar retry, gerou ${mock.calls.length} requisições`);
  assert.deepEqual({ ok: run.value?.ok, reason: run.value?.reason }, { ok: false, reason: 'google_unauthorized' });
  assert.equal(readState(dir).syncToken, 'sync-antigo', '401 não deve sobrescrever o syncToken salvo');
  assert.equal(calendar.status().pendingSync, 0, '401 não deve enfileirar nada');
});

test('pull com 429 persistente usa backoff, limita tentativas e retorna erro estruturado', async (t) => {
  const { mock, calendar } = setup(t, () => ({ status: 429, body: { error: { message: 'Rate Limit Exceeded' } } }));
  const run = await runWithMockTimers(t, () => calendar.pull());
  assert.equal(run.settled, true, `pull() não concluiu com 429 persistente (${mock.calls.length} requisições)`);
  assert.equal(run.error, undefined, `pull() lançou em vez de retornar erro estruturado: ${run.error?.message}`);
  assert.ok(mock.calls.length <= 4, `429 deveria gerar no máximo 4 requisições (1 + 3 retries), gerou ${mock.calls.length}`);
  assert.deepEqual({ ok: run.value?.ok, reason: run.value?.reason }, { ok: false, reason: 'google_rate_limited' });
  assert.ok(run.simulatedMs >= 250, `backoff ausente: tentativas sem atraso (tempo simulado ${run.simulatedMs} ms)`);
});

test('pull com 429 transitório se recupera com backoff', async (t) => {
  const { mock, calendar } = setup(t, [
    { status: 429, body: { error: { message: 'Rate Limit Exceeded' } } },
    { status: 429, body: { error: { message: 'Rate Limit Exceeded' } } },
    { status: 200, body: { items: [gEvent('g1', 'p1')], nextSyncToken: 'sync-x' } },
  ]);
  const run = await runWithMockTimers(t, () => calendar.pull());
  assert.equal(run.settled, true, 'pull() não concluiu');
  assert.equal(run.error, undefined, `pull() lançou: ${run.error?.message}`);
  const items = pullItems(run.value);
  assert.deepEqual(items.map((i) => i.id), ['p1']);
  assert.equal(mock.calls.length, 3, `esperava 3 requisições (429, 429, 200), feitas: ${mock.calls.length}`);
  assert.ok(run.simulatedMs >= 250, `backoff ausente: recuperação sem atraso (tempo simulado ${run.simulatedMs} ms)`);
});

test('pull com 500 persistente limita tentativas e retorna erro estruturado', async (t) => {
  const { mock, calendar } = setup(t, () => ({ status: 500, body: { error: { message: 'Backend Error' } } }));
  const run = await runWithMockTimers(t, () => calendar.pull());
  assert.equal(run.settled, true, `pull() não concluiu com 500 persistente (${mock.calls.length} requisições)`);
  assert.equal(run.error, undefined, `pull() lançou em vez de retornar erro estruturado: ${run.error?.message}`);
  assert.ok(mock.calls.length <= 4, `500 deveria gerar no máximo 4 requisições (1 + 3 retries), gerou ${mock.calls.length}`);
  assert.equal(run.value?.ok, false);
  assert.equal(typeof run.value?.reason, 'string');
  assert.ok(run.value.reason.length > 0, 'erro estruturado precisa de reason');
});

test('sync com 401 não enfileira e retorna erro estruturado', async (t) => {
  const { mock, calendar } = setup(t, () => ({ status: 401, body: { error: { message: 'Invalid Credentials' } } }));
  const item = { id: 'item-1', title: 'Ligar para Ana', at: new Date().toISOString() };
  const run = await runWithMockTimers(t, () => calendar.sync(item, 'reminder'));
  assert.equal(run.settled, true, 'sync() não concluiu');
  assert.equal(run.error, undefined, `sync() lançou: ${run.error?.message}`);
  assert.deepEqual({ ok: run.value?.ok, reason: run.value?.reason }, { ok: false, reason: 'google_unauthorized' });
  assert.equal(mock.calls.length, 1, `401 não deve gerar retry, gerou ${mock.calls.length} requisições`);
  assert.equal(calendar.status().pendingSync, 0, '401 (token revogado) não pode virar item enfileirado');
});

test('sync com 429 esgotado enfileira para nova tentativa (não perde o item)', async (t) => {
  const { mock, calendar } = setup(t, () => ({ status: 429, body: { error: { message: 'Rate Limit Exceeded' } } }));
  const item = { id: 'item-2', title: 'Ligar para Beto', at: new Date().toISOString() };
  const run = await runWithMockTimers(t, () => calendar.sync(item, 'reminder'));
  assert.equal(run.settled, true, 'sync() não concluiu');
  assert.equal(run.error, undefined, `sync() lançou: ${run.error?.message}`);
  // Erro transitório com backoff esgotado vai para a fila (flushQueue
  // retenta até 3 vezes, depois registra flushFailed) em vez de ser
  // descartado com um erro — só o erro permanente retorna sem enfileirar.
  assert.deepEqual({ ok: run.value?.ok, queued: run.value?.queued, reason: run.value?.reason }, { ok: false, queued: true, reason: 'google_sync_queued' });
  assert.ok(mock.calls.length <= 4, `429 deveria gerar no máximo 4 requisições, gerou ${mock.calls.length}`);
  assert.equal(calendar.status().pendingSync, 1, '429 esgotado deve deixar o item na fila para retentar depois');
  assert.ok(run.simulatedMs >= 250, `backoff ausente: tentativas sem atraso (tempo simulado ${run.simulatedMs} ms)`);
});

test('sync com 500 transitório se recupera com backoff e não enfileira', async (t) => {
  const { mock, calendar } = setup(t, [
    { status: 500, body: { error: { message: 'Backend Error' } } },
    { status: 200, body: { id: 'g-ev-1', htmlLink: 'https://calendar.google.com/event?eid=g-ev-1' } },
  ]);
  const item = { id: 'item-3', title: 'Ligar para Carla', at: new Date().toISOString() };
  const run = await runWithMockTimers(t, () => calendar.sync(item, 'reminder'));
  assert.equal(run.settled, true, 'sync() não concluiu');
  assert.equal(run.error, undefined, `sync() lançou: ${run.error?.message}`);
  assert.equal(run.value?.ok, true);
  assert.equal(run.value?.googleEventId, 'g-ev-1');
  assert.equal(mock.calls.length, 2, `esperava 2 requisições (500, 200), feitas: ${mock.calls.length}`);
  assert.equal(calendar.status().pendingSync, 0, 'sync recuperado não deve deixar item na fila');
});
