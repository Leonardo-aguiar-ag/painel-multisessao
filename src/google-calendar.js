const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { URL, URLSearchParams } = require('node:url');

function base64url(value) { return Buffer.from(value).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, ''); }
function createPkceVerifier() { return base64url(crypto.randomBytes(32)); }
function createPkceChallenge(verifier) { return base64url(crypto.createHash('sha256').update(verifier).digest()); }

function createOAuthAuthorizationUrl({ clientId, redirectUri, state, challenge }) {
  const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  auth.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly', access_type: 'offline', prompt: 'consent', state, code_challenge: challenge, code_challenge_method: 'S256' }).toString();
  return auth.toString();
}

// Limites da Fase 3 (A-03, M-05).
const MAX_PULL_PAGES = 10;
const MAX_CALENDAR_PAGES = 5;
const MAX_QUEUE_ATTEMPTS = 3;
// Backoff exponencial limitado: até 4 tentativas por chamada (1 s, 4 s, 16 s
// de espera entre elas). Só para erros transitórios (429, 5xx e 403 de
// rate limit); erros permanentes nunca entram no retry.
const GOOGLE_MAX_ATTEMPTS = 4;
const BACKOFF_DELAYS_MS = [1000, 4000, 16000];

// Mapeia o erro HTTP para um motivo estruturado, usado pelo renderer e pelos
// testes para decidir entre "reautenticar", "tentar depois" e "desistir".
// Política de 401 (integração Fase 3 + Fase 6): um 401 limpa SÓ os tokens —
// o syncToken sobrevive à reautenticação (só o 410 o invalida, cf. RFC do
// sync incremental do Google); apagá-lo forçaria um full sync de 90 dias
// a cada reconexão.
function reasonForStatus(statusCode, bodyReason) {
  if (statusCode === 401) return 'google_unauthorized';
  if (statusCode === 429) return 'google_rate_limited';
  if (statusCode === 403) return (bodyReason === 'rateLimitExceeded' || bodyReason === 'userRateLimitExceeded') ? 'google_rate_limited' : 'google_forbidden';
  if (statusCode === 410) return 'google_sync_token_expired';
  if (statusCode === 400) return 'google_bad_request';
  if (statusCode >= 500) return 'google_server_error';
  if (statusCode) return 'google_error';
  return 'google_network_error';
}
function isRetryableStatus(statusCode, bodyReason) {
  if (statusCode === 429) return true;
  if (statusCode === 403) return bodyReason === 'rateLimitExceeded' || bodyReason === 'userRateLimitExceeded';
  if (statusCode >= 500) return true;
  return false;
}
// Erro permanente: não adianta enfileirar nem tentar de novo (ex.: token
// revogado, credencial sem permissão, requisição inválida).
function isPermanentError(error) {
  if (!error) return false;
  if (error.statusCode === 401 || error.statusCode === 400) return true;
  if (error.statusCode === 403) return !isRetryableStatus(403, error.bodyReason);
  return false;
}
function googleFailure(error) {
  return { ok: false, reason: error?.reason || reasonForStatus(error?.statusCode, error?.bodyReason), statusCode: error?.statusCode || null };
}

function createGoogleCalendar({ app, safeStorage, shell, requestImpl, sleepImpl }) {
  const file = () => path.join(app.getPath('userData'), 'google-calendar.bin');
  let memory = null;
  let authServer = null;
  let authTimeout = null;
  let flushing = false;

  function blank() { return { clientId: '', clientSecret: '', tokens: null, calendarId: 'primary', calendarName: 'Principal', syncToken: null, queue: [], lastSyncAt: null }; }
  function available() { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } }
  function load() {
    if (memory) return memory;
    try {
      if (!available()) return (memory = blank());
      memory = { ...blank(), ...JSON.parse(safeStorage.decryptString(fs.readFileSync(file()))) };
      if (!Array.isArray(memory.queue)) memory.queue = [];
    } catch { memory = blank(); }
    return memory;
  }
  function save(value) {
    memory = { ...load(), ...value, queue: Array.isArray(value?.queue ?? load().queue) ? (value?.queue ?? load().queue).slice(-200) : [] };
    if (!available()) return { ok: false, reason: 'secure_storage_unavailable' };
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    const target = file(), temp = `${target}.tmp`;
    fs.writeFileSync(temp, safeStorage.encryptString(JSON.stringify(memory)), { mode: 0o600 }); fs.renameSync(temp, target); return { ok: true };
  }
  function request(method, url, body, headers = {}) {
    return new Promise((resolve, reject) => {
      const target = new URL(url), payload = body == null ? null : typeof body === 'string' ? body : JSON.stringify(body);
      const req = https.request({ hostname: target.hostname, path: `${target.pathname}${target.search}`, method, headers: { ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}), ...headers } }, res => {
        let data = ''; res.setEncoding('utf8'); res.on('data', chunk => data += chunk); res.on('end', () => { let parsed; try { parsed = data ? JSON.parse(data) : {}; } catch { parsed = { raw: data }; } if (res.statusCode >= 200 && res.statusCode < 300) resolve(parsed); else { const error = new Error(parsed.error?.message || parsed.error_description || `google_http_${res.statusCode}`); error.statusCode = res.statusCode; error.bodyReason = parsed.error?.errors?.[0]?.reason || null; error.reason = reasonForStatus(res.statusCode, error.bodyReason); reject(error); } });
      });
      req.on('error', (error) => { error.reason = error.reason || 'google_network_error'; reject(error); });
      req.setTimeout(20000, () => req.destroy(Object.assign(new Error('google_timeout'), { reason: 'google_timeout' })));
      if (payload) req.write(payload); req.end();
    });
  }
  const httpRequest = typeof requestImpl === 'function' ? requestImpl : request;
  const sleep = typeof sleepImpl === 'function' ? sleepImpl : ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  function isRetryableError(method, error) {
    if (error.statusCode) return isRetryableStatus(error.statusCode, error.bodyReason);
    // Erro de rede/timeout sem resposta HTTP: só métodos idempotentes são
    // repetidos — um POST repetido após falha de rede poderia duplicar o evento.
    return method !== 'POST';
  }
  async function requestWithRetry(method, url, body, headers = {}) {
    let lastError;
    for (let attempt = 0; attempt < GOOGLE_MAX_ATTEMPTS; attempt++) {
      try { return await httpRequest(method, url, body, headers); }
      catch (error) {
        lastError = error;
        if (!isRetryableError(method, error) || attempt === GOOGLE_MAX_ATTEMPTS - 1) break;
        await sleep(BACKOFF_DELAYS_MS[attempt] ?? BACKOFF_DELAYS_MS[BACKOFF_DELAYS_MS.length - 1]);
      }
    }
    throw lastError;
  }
  function status() { const s = load(); return { configured: Boolean(s.clientId && s.clientSecret), connected: Boolean(s.tokens?.access_token), calendarId: s.calendarId || 'primary', calendarName: s.calendarName || 'Principal', pendingSync: s.queue.length, lastSyncAt: s.lastSyncAt }; }
  function configure(clientId, clientSecret) { if (!String(clientId || '').trim() || !String(clientSecret || '').trim()) return { ok: false, reason: 'missing_credentials' }; return save({ clientId: String(clientId).trim().slice(0, 300), clientSecret: String(clientSecret).trim().slice(0, 300) }); }
  async function refresh() {
    const s = load(); if (!s.tokens?.refresh_token) throw Object.assign(new Error('google_not_connected'), { reason: 'google_not_connected' });
    const form = new URLSearchParams({ client_id: s.clientId, client_secret: s.clientSecret, refresh_token: s.tokens.refresh_token, grant_type: 'refresh_token' });
    let next;
    try { next = await requestWithRetry('POST', 'https://oauth2.googleapis.com/token', form.toString(), { 'Content-Type': 'application/x-www-form-urlencoded' }); }
    catch (error) {
      // Refresh recusado (ex.: refresh token revogado): os tokens não valem
      // mais — limpar e sinalizar "reautenticar" em vez de tentar para sempre.
      if (error.statusCode === 401 || error.statusCode === 400) save({ tokens: null });
      throw error;
    }
    save({ tokens: { ...s.tokens, ...next, expires_at: Date.now() + Number(next.expires_in || 3600) * 1000 } }); return next.access_token;
  }
  async function accessToken() { const s = load(); if (!s.tokens?.access_token) throw Object.assign(new Error('google_not_connected'), { reason: 'google_not_connected' }); return s.tokens.expires_at && Date.now() > s.tokens.expires_at - 60000 ? refresh() : s.tokens.access_token; }
  async function connect() {
    const s = load(); if (!s.clientId || !s.clientSecret) return { ok: false, reason: 'missing_credentials' }; if (authServer) return { ok: false, reason: 'auth_in_progress' };
    const state = crypto.randomBytes(24).toString('hex'), verifier = createPkceVerifier(), challenge = createPkceChallenge(verifier);
    authServer = http.createServer(async (req, res) => {
      try {
        const u = new URL(req.url, 'http://127.0.0.1'); if (u.pathname !== '/oauth2callback' || u.searchParams.get('state') !== state) { res.writeHead(400); res.end('Solicitação inválida.'); return; }
        const code = u.searchParams.get('code'); if (!code) throw new Error(u.searchParams.get('error') || 'google_authorization_denied');
        const redirect = `http://127.0.0.1:${authServer.address().port}/oauth2callback`;
        const form = new URLSearchParams({ code, client_id: s.clientId, client_secret: s.clientSecret, code_verifier: verifier, redirect_uri: redirect, grant_type: 'authorization_code' });
        const token = await request('POST', 'https://oauth2.googleapis.com/token', form.toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
        save({ tokens: { ...token, expires_at: Date.now() + Number(token.expires_in || 3600) * 1000 }, syncToken: null });
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<h2>Google conectado</h2><p>Você pode fechar esta janela e voltar ao Painel Multi-sessão.</p>');
      } catch (error) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(`Falha na autorização: ${error.message}`); }
      finally { if (authTimeout) { clearTimeout(authTimeout); authTimeout = null; } setTimeout(() => { authServer?.close(); authServer = null; }, 500); }
    });
    await new Promise((resolve, reject) => { authServer.once('error', reject); authServer.listen(0, '127.0.0.1', resolve); });
    authTimeout = setTimeout(() => { authServer?.close(); authServer = null; authTimeout = null; }, 5 * 60 * 1000); authTimeout.unref?.();
    const redirect = `http://127.0.0.1:${authServer.address().port}/oauth2callback`;
    await shell.openExternal(createOAuthAuthorizationUrl({ clientId: s.clientId, redirectUri: redirect, state, challenge })); return { ok: true };
  }
  async function calendars() {
    const token = await accessToken();
    const out = [];
    let pageToken = null;
    for (let page = 0; page < MAX_CALENDAR_PAGES; page++) {
      const url = new URL('https://www.googleapis.com/calendar/v3/users/me/calendarList');
      url.searchParams.set('maxResults', '250');
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      let res;
      try { res = await requestWithRetry('GET', url.toString(), null, { Authorization: `Bearer ${token}` }); }
      catch (error) { if (error.statusCode === 401) save({ tokens: null }); throw error; }
      out.push(...(res.items || []));
      pageToken = res.nextPageToken || null;
      if (!pageToken) break;
    }
    return out.map(x => ({ id: x.id, name: x.summary || x.id, primary: Boolean(x.primary) }));
  }
  async function selectCalendar(id, name) { return save({ calendarId: String(id || 'primary').slice(0, 300), calendarName: String(name || id || 'Principal').slice(0, 200), syncToken: null }); }
  function eventFor(item, kind) { const start = new Date(item.at), end = new Date(start.getTime() + 30 * 60000), prefix = item.completed || item.status === 'completed' ? '[Concluído] ' : ''; return { summary: `${prefix}${item.title || 'Compromisso'}`.slice(0, 200), description: `${kind === 'reminder' ? 'Lembrete' : 'Agenda comercial'}\n${item.note || item.description || ''}`.slice(0, 1000), start: { dateTime: start.toISOString() }, end: { dateTime: end.toISOString() }, reminders: { useDefault: true }, extendedProperties: { private: { painelId: String(item.id), painelTipo: kind, painelPriority: String(item.priority || ''), painelType: String(item.type || ''), painelLeadId: String(item.leadId || ''), painelAccountId: String(item.accountId || ''), painelNote: String(item.note || item.description || '').slice(0, 500) } } }; }
  async function syncNow(item, kind, operation = 'upsert', options = {}) {
    const token = await accessToken(), s = load(), calendar = encodeURIComponent(s.calendarId || 'primary'), googleId = item.googleEventId;
    const useRetry = options.retries !== false;
    const call = (method, url, body) => useRetry ? requestWithRetry(method, url, body, { Authorization: `Bearer ${token}` }) : httpRequest(method, url, body, { Authorization: `Bearer ${token}` });
    if (operation === 'delete') { if (!googleId) return { ok: true, skipped: true }; try { await call('DELETE', `https://www.googleapis.com/calendar/v3/calendars/${calendar}/events/${encodeURIComponent(googleId)}`, null); } catch (e) { if (![404, 410].includes(e.statusCode)) throw e; } return { ok: true, deleted: true }; }
    const event = eventFor(item, kind); let out;
    if (googleId) { try { out = await call('PUT', `https://www.googleapis.com/calendar/v3/calendars/${calendar}/events/${encodeURIComponent(googleId)}`, event); } catch (e) { if (![404, 410].includes(e.statusCode)) throw e; } }
    if (!out) out = await call('POST', `https://www.googleapis.com/calendar/v3/calendars/${calendar}/events`, event);
    return { ok: true, googleEventId: out.id, htmlLink: out.htmlLink };
  }
  function enqueue(item, kind, operation) {
    const s = load(); const key = `${kind}:${item.id}`;
    const previous = s.queue.find(q => `${q.kind}:${q.item?.id}` === key);
    const attempts = Number(previous?.attempts) || 0;
    save({ queue: [...s.queue.filter(q => `${q.kind}:${q.item?.id}` !== key), { item: { ...item }, kind, operation, attempts, queuedAt: new Date().toISOString() }] });
    return { ok: false, queued: true, reason: 'google_sync_queued', pendingSync: load().queue.length };
  }
  async function sync(item, kind, operation = 'upsert') {
    if (!item?.id) return { ok: false, reason: 'invalid_item' };
    try { return await syncNow(item, kind, operation); }
    catch (error) {
      // Erro permanente (401/403 sem rate limit/400): não enfileirar — o item
      // ficaria "na fila" para sempre sem aviso. Erro transitório: enfileirar.
      if (isPermanentError(error)) {
        if (error.statusCode === 401) save({ tokens: null });
        return { ok: false, reason: error.reason || reasonForStatus(error.statusCode, error.bodyReason), permanent: true };
      }
      return enqueue(item, kind, operation);
    }
  }
  async function flushQueue() {
    if (flushing || !load().queue.length) return status();
    flushing = true;
    const failed = [];
    try {
      // Foto da fila no início: cada item é tentado no máximo uma vez por
      // flush — falha permanente (ou tentativas esgotadas) remove o item e
      // registra; falha transitória mantém o item (com tentativas+1) e o
      // flush CONTINUA nos demais, sem travar a fila inteira (M-05).
      const snapshot = load().queue.slice();
      const remaining = [];
      for (const current of snapshot) {
        const attempts = (Number(current.attempts) || 0) + 1;
        try {
          const result = await syncNow(current.item, current.kind, current.operation, { retries: false });
          if (!result.ok) failed.push({ id: current.item?.id, kind: current.kind, reason: 'google_sync_failed', attempts });
        } catch (error) {
          if (isPermanentError(error) || attempts >= MAX_QUEUE_ATTEMPTS) {
            if (error.statusCode === 401) save({ tokens: null });
            failed.push({ id: current.item?.id, kind: current.kind, reason: error.reason || reasonForStatus(error.statusCode, error.bodyReason), attempts });
          } else {
            remaining.push({ ...current, attempts });
          }
        }
      }
      // Itens enfileirados durante o flush (fora da foto) são preservados.
      const fresh = load().queue.filter(q => !snapshot.some(snap => `${snap.kind}:${snap.item?.id}` === `${q.kind}:${q.item?.id}`));
      save({ queue: [...remaining, ...fresh] });
    } finally { flushing = false; }
    const out = status();
    if (failed.length) out.flushFailed = failed;
    return out;
  }
  async function pull() {
    let token;
    try { token = await accessToken(); }
    catch (error) { if (error.statusCode === 401) save({ tokens: null }); return googleFailure(error); }
    const s = load(), calendar = encodeURIComponent(s.calendarId || 'primary');
    let syncToken = s.syncToken;
    let pageToken = null;
    let retried410 = false;
    let page = 0;
    const items = [];
    let nextSyncToken = null;
    // Paginação: percorre nextPageToken (limite de páginas) e só salva o
    // nextSyncToken quando TODAS as páginas foram consumidas — acima de 250
    // eventos, o restante não é mais descartado em silêncio.
    while (page < MAX_PULL_PAGES) {
      const params = new URLSearchParams({ maxResults: '250', showDeleted: 'true', singleEvents: 'false' });
      if (syncToken) params.set('syncToken', syncToken); else { const from = new Date(Date.now() - 90 * 86400000); params.set('timeMin', from.toISOString()); }
      if (pageToken) params.set('pageToken', pageToken);
      let out;
      try { out = await requestWithRetry('GET', `https://www.googleapis.com/calendar/v3/calendars/${calendar}/events?${params}`, null, { Authorization: `Bearer ${token}` }); }
      catch (error) {
        // 410 (syncToken inválido): UMA nova tentativa com syncToken null,
        // sem recursão. Se persistir, erro estruturado.
        if (error.statusCode === 410 && !retried410) {
          retried410 = true; syncToken = null; pageToken = null; page = 0; items.length = 0; nextSyncToken = null;
          save({ syncToken: null });
          continue;
        }
        if (error.statusCode === 401) save({ tokens: null });
        return googleFailure(error);
      }
      items.push(...(out.items || []));
      nextSyncToken = out.nextSyncToken || nextSyncToken;
      pageToken = out.nextPageToken || null;
      page++;
      if (!pageToken) break;
    }
    if (pageToken) return { ok: false, reason: 'google_too_many_events' };
    save({ syncToken: nextSyncToken || s.syncToken, lastSyncAt: new Date().toISOString() });
    return items.filter(e => e.extendedProperties?.private?.painelId).map(e => ({ googleEventId: e.id, id: e.extendedProperties.private.painelId, kind: e.extendedProperties.private.painelTipo, status: e.status, title: e.summary?.replace(/^\[Concluído\] /, '') || '', description: e.description || '', at: e.start?.dateTime || e.start?.date, priority: e.extendedProperties.private.painelPriority || '', type: e.extendedProperties.private.painelType || '', leadId: e.extendedProperties.private.painelLeadId || '', accountId: e.extendedProperties.private.painelAccountId || '', note: e.extendedProperties.private.painelNote || e.description || '' }));
  }
  function disconnect() { return save({ tokens: null, calendarId: 'primary', calendarName: 'Principal', syncToken: null, queue: [] }); }
  return { status, configure, connect, calendars, selectCalendar, sync, flushQueue, pull, disconnect, createPkceChallenge, createOAuthAuthorizationUrl };
}
module.exports = { createGoogleCalendar, createPkceVerifier, createPkceChallenge, createOAuthAuthorizationUrl, MAX_PULL_PAGES, MAX_CALENDAR_PAGES, MAX_QUEUE_ATTEMPTS, GOOGLE_MAX_ATTEMPTS, BACKOFF_DELAYS_MS };
