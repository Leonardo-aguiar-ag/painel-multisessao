const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createGoogleCalendar, createPkceVerifier, createPkceChallenge, createOAuthAuthorizationUrl } = require('../src/google-calendar');

test('PKCE gera verifier e challenge válidos', () => {
  const verifier = createPkceVerifier();
  const challenge = createPkceChallenge(verifier);
  assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.match(challenge, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(verifier, challenge);
});

test('o challenge PKCE é determinístico para o mesmo verifier', () => {
  const verifier = 'a'.repeat(43);
  assert.equal(createPkceChallenge(verifier), createPkceChallenge(verifier));
});

test('PKCE usa challenge diferente do verifier', () => {
  const verifier = createPkceVerifier();
  assert.equal(createPkceChallenge(verifier).length, 43);
});

test('OAuth gera URL com state, PKCE e permissões do Google Agenda', () => {
  const url = new URL(createOAuthAuthorizationUrl({ clientId: 'client.apps.googleusercontent.com', redirectUri: 'http://127.0.0.1:1234/oauth2callback', state: 'state-123', challenge: 'challenge-123' }));
  assert.equal(url.hostname, 'accounts.google.com');
  assert.equal(url.searchParams.get('state'), 'state-123');
  assert.equal(url.searchParams.get('code_challenge'), 'challenge-123');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.match(url.searchParams.get('scope'), /calendar\.events/);
});

// ---- Testes da Fase 3 (A-03, M-05) com HTTP mockado -----------------------
// O request real é substituído por requestImpl e o backoff por sleepImpl, para
// os testes não esperarem 1 s/4 s/16 s de verdade. Nenhum dado real é usado.

function httpError(statusCode, bodyReason) {
  const reason = { 401: 'google_unauthorized', 429: 'google_rate_limited', 410: 'google_sync_token_expired', 500: 'google_server_error' }[statusCode]
    || (statusCode === 403 && bodyReason === 'rateLimitExceeded' ? 'google_rate_limited' : statusCode === 403 ? 'google_forbidden' : 'google_error');
  const error = new Error(`google_http_${statusCode}`);
  error.statusCode = statusCode; error.bodyReason = bodyReason || null; error.reason = reason;
  return error;
}

function gEvent(id, painelId) {
  return {
    id, status: 'confirmed', summary: 'Compromisso de teste',
    start: { dateTime: '2026-12-09T10:00:00.000Z' },
    extendedProperties: { private: { painelId, painelTipo: 'reminder', painelPriority: 'normal', painelType: 'retorno', painelLeadId: '', painelAccountId: '', painelNote: '' } }
  };
}

function makeCalendar(script, seed = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-gcal-'));
  const app = { getPath: () => dir };
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: value => Buffer.from(value, 'utf8'),
    decryptString: value => Buffer.from(value).toString('utf8')
  };
  const state = {
    clientId: 'cid', clientSecret: 'csec',
    tokens: { access_token: 'at', refresh_token: 'rt', expires_at: Date.now() + 3600e3 },
    calendarId: 'primary', calendarName: 'Principal',
    syncToken: seed.syncToken ?? null, queue: seed.queue ?? [], lastSyncAt: null
  };
  fs.writeFileSync(path.join(dir, 'google-calendar.bin'), JSON.stringify(state));
  const calls = [];
  const delays = [];
  const queue = [...script];
  const requestImpl = async (method, url, body) => {
    calls.push({ method, url, body });
    const next = queue.shift();
    if (next instanceof Error) throw next;
    if (typeof next === 'function') return next({ method, url, body });
    return next;
  };
  const cal = createGoogleCalendar({
    app, safeStorage, shell: { openExternal: async () => ({}) },
    requestImpl, sleepImpl: async (ms) => { delays.push(ms); }
  });
  return { dir, cal, calls, delays, readState: () => JSON.parse(fs.readFileSync(path.join(dir, 'google-calendar.bin'), 'utf8')) };
}

function item(id) { return { id, title: `Item ${id}`, at: '2026-12-09T10:00:00.000Z', type: 'retorno', priority: 'normal' }; }

test('pull() percorre nextPageToken e só salva o syncToken no fim', async () => {
  const { dir, cal, calls, readState } = makeCalendar([
    { items: [gEvent('gev-1', 'a')], nextPageToken: 'p2' },
    { items: [gEvent('gev-2', 'b')], nextSyncToken: 'tok2' }
  ], { syncToken: 'tok1' });
  const out = await cal.pull();
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((e) => e.id), ['a', 'b']);
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /syncToken=tok1/);
  assert.match(calls[1].url, /pageToken=p2/);
  assert.equal(readState().syncToken, 'tok2');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('pull() no 410 faz UMA nova tentativa sem syncToken e recupera', async () => {
  const { dir, cal, calls, readState } = makeCalendar([
    httpError(410),
    { items: [gEvent('gev-1', 'a')], nextSyncToken: 'tok9' }
  ], { syncToken: 'velho' });
  const out = await cal.pull();
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'a');
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /syncToken=velho/);
  assert.ok(!calls[1].url.includes('syncToken='), 'a retentativa não usa syncToken');
  assert.match(calls[1].url, /timeMin=/);
  assert.equal(readState().syncToken, 'tok9');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('pull() com 410 persistente retorna erro estruturado sem recursão', async () => {
  const { dir, cal, calls } = makeCalendar([httpError(410), httpError(410)], { syncToken: 'velho' });
  const out = await cal.pull();
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'google_sync_token_expired');
  assert.equal(out.statusCode, 410);
  assert.equal(calls.length, 2, 'exatamente 2 chamadas: original + 1 retentativa');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('pull() no 401 limpa os tokens, preserva o syncToken e sinaliza reautenticar', async () => {
  const { dir, cal, readState } = makeCalendar([httpError(401)], { syncToken: 'sync-antigo' });
  const out = await cal.pull();
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'google_unauthorized');
  assert.equal(out.statusCode, 401);
  assert.equal(readState().tokens, null);
  assert.equal(readState().syncToken, 'sync-antigo', '401 não invalida o syncToken (só o 410 invalida)');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('pull() no 429 espera 1 s e recupera na segunda tentativa', async () => {
  const { dir, cal, calls, delays } = makeCalendar([
    httpError(429),
    { items: [], nextSyncToken: 't' }
  ]);
  const out = await cal.pull();
  assert.deepEqual(out, []);
  assert.equal(calls.length, 2);
  assert.deepEqual(delays, [1000]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('pull() com 429 persistente desiste após 4 tentativas (1 s, 4 s, 16 s)', async () => {
  const { dir, cal, calls, delays } = makeCalendar([
    httpError(429), httpError(429), httpError(429), httpError(429)
  ]);
  const out = await cal.pull();
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'google_rate_limited');
  assert.equal(out.statusCode, 429);
  assert.equal(calls.length, 4);
  assert.deepEqual(delays, [1000, 4000, 16000]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('sync() no 401 não enfileira e limpa os tokens', async () => {
  const { dir, cal, readState } = makeCalendar([httpError(401)]);
  const out = await cal.sync(item('a'), 'reminder');
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'google_unauthorized');
  assert.equal(out.permanent, true);
  assert.equal(readState().queue.length, 0);
  assert.equal(readState().tokens, null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('sync() com erro transitório enfileira o item', async () => {
  const { dir, cal, calls, delays, readState } = makeCalendar([
    httpError(500), httpError(500), httpError(500), httpError(500)
  ]);
  const out = await cal.sync(item('a'), 'reminder');
  assert.equal(out.ok, false);
  assert.equal(out.queued, true);
  assert.equal(out.reason, 'google_sync_queued');
  assert.equal(calls.length, 4, 'o backoff tentou 4 vezes antes de enfileirar');
  assert.deepEqual(delays, [1000, 4000, 16000]);
  assert.equal(readState().queue.length, 1);
  assert.equal(readState().queue[0].item.id, 'a');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('flushQueue() pula a falha permanente e continua nos demais itens', async () => {
  const queue = [
    { item: item('a'), kind: 'reminder', operation: 'upsert', attempts: 0, queuedAt: new Date().toISOString() },
    { item: item('b'), kind: 'reminder', operation: 'upsert', attempts: 0, queuedAt: new Date().toISOString() }
  ];
  const { dir, cal, readState } = makeCalendar([
    ({ body }) => {
      const parsed = typeof body === 'string' ? JSON.parse(body) : body;
      const painelId = parsed.extendedProperties.private.painelId;
      if (painelId === 'a') throw httpError(403, 'insufficientPermissions');
      return { id: `gev-${painelId}` };
    },
    ({ body }) => {
      const parsed = typeof body === 'string' ? JSON.parse(body) : body;
      const painelId = parsed.extendedProperties.private.painelId;
      if (painelId === 'a') throw httpError(403, 'insufficientPermissions');
      return { id: `gev-${painelId}` };
    }
  ], { queue });
  const out = await cal.flushQueue();
  assert.equal(out.flushFailed.length, 1);
  assert.equal(out.flushFailed[0].id, 'a');
  assert.equal(out.flushFailed[0].reason, 'google_forbidden');
  assert.equal(readState().queue.length, 0, 'o item permanente sai da fila e o item bom é sincronizado');
  assert.equal(out.pendingSync, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('flushQueue() mantém o item transitório (tentativas+1) e o retenta depois', async () => {
  const queue = [
    { item: item('a'), kind: 'reminder', operation: 'upsert', attempts: 0, queuedAt: new Date().toISOString() },
    { item: item('b'), kind: 'reminder', operation: 'upsert', attempts: 0, queuedAt: new Date().toISOString() }
  ];
  const calls = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-gcal-'));
  const app = { getPath: () => dir };
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: value => Buffer.from(value, 'utf8'),
    decryptString: value => Buffer.from(value).toString('utf8')
  };
  fs.writeFileSync(path.join(dir, 'google-calendar.bin'), JSON.stringify({
    clientId: 'cid', clientSecret: 'csec',
    tokens: { access_token: 'at', refresh_token: 'rt', expires_at: Date.now() + 3600e3 },
    calendarId: 'primary', calendarName: 'Principal', syncToken: null, queue, lastSyncAt: null
  }));
  let firstPass = true;
  const cal = createGoogleCalendar({
    app, safeStorage, shell: { openExternal: async () => ({}) },
    requestImpl: async (method, url, body) => {
      calls.push(body);
      const parsed = typeof body === 'string' ? JSON.parse(body) : body;
      const painelId = parsed.extendedProperties.private.painelId;
      if (painelId === 'a' && firstPass) throw httpError(500);
      return { id: `gev-${painelId}` };
    },
    sleepImpl: async () => {}
  });
  const out = await cal.flushQueue();
  assert.equal(out.flushFailed, undefined, 'falha transitória não é registrada como falha permanente');
  const state = JSON.parse(fs.readFileSync(path.join(dir, 'google-calendar.bin'), 'utf8'));
  assert.equal(state.queue.length, 1);
  assert.equal(state.queue[0].item.id, 'a');
  assert.equal(state.queue[0].attempts, 1);
  firstPass = false;
  await cal.flushQueue();
  const state2 = JSON.parse(fs.readFileSync(path.join(dir, 'google-calendar.bin'), 'utf8'));
  assert.equal(state2.queue.length, 0, 'na segunda passada o item é sincronizado');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('calendars() percorre nextPageToken', async () => {
  const { dir, cal } = makeCalendar([
    { items: [{ id: 'c1', summary: 'Pessoal', primary: true }], nextPageToken: 'p2' },
    { items: [{ id: 'c2', summary: 'Trabalho' }] }
  ]);
  const out = await cal.calendars();
  assert.deepEqual(out.map((c) => c.id), ['c1', 'c2']);
  fs.rmSync(dir, { recursive: true, force: true });
});
