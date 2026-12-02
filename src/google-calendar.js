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
function createGoogleCalendar({ app, safeStorage, shell }) {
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
        let data = ''; res.setEncoding('utf8'); res.on('data', chunk => data += chunk); res.on('end', () => { let parsed; try { parsed = data ? JSON.parse(data) : {}; } catch { parsed = { raw: data }; } if (res.statusCode >= 200 && res.statusCode < 300) resolve(parsed); else { const error = new Error(parsed.error?.message || parsed.error_description || `google_http_${res.statusCode}`); error.statusCode = res.statusCode; reject(error); } });
      }); req.on('error', reject); req.setTimeout(20000, () => req.destroy(new Error('google_timeout'))); if (payload) req.write(payload); req.end();
    });
  }
  function status() { const s = load(); return { configured: Boolean(s.clientId && s.clientSecret), connected: Boolean(s.tokens?.access_token), calendarId: s.calendarId || 'primary', calendarName: s.calendarName || 'Principal', pendingSync: s.queue.length, lastSyncAt: s.lastSyncAt }; }
  function configure(clientId, clientSecret) { if (!String(clientId || '').trim() || !String(clientSecret || '').trim()) return { ok: false, reason: 'missing_credentials' }; return save({ clientId: String(clientId).trim().slice(0, 300), clientSecret: String(clientSecret).trim().slice(0, 300) }); }
  async function refresh() {
    const s = load(); if (!s.tokens?.refresh_token) throw new Error('google_not_connected');
    const form = new URLSearchParams({ client_id: s.clientId, client_secret: s.clientSecret, refresh_token: s.tokens.refresh_token, grant_type: 'refresh_token' });
    const next = await request('POST', 'https://oauth2.googleapis.com/token', form.toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
    save({ tokens: { ...s.tokens, ...next, expires_at: Date.now() + Number(next.expires_in || 3600) * 1000 } }); return next.access_token;
  }
  async function accessToken() { const s = load(); if (!s.tokens?.access_token) throw new Error('google_not_connected'); return s.tokens.expires_at && Date.now() > s.tokens.expires_at - 60000 ? refresh() : s.tokens.access_token; }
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
  async function calendars() { const token = await accessToken(); const out = await request('GET', 'https://www.googleapis.com/calendar/v3/users/me/calendarList', null, { Authorization: `Bearer ${token}` }); return (out.items || []).map(x => ({ id: x.id, name: x.summary || x.id, primary: Boolean(x.primary) })); }
  async function selectCalendar(id, name) { return save({ calendarId: String(id || 'primary').slice(0, 300), calendarName: String(name || id || 'Principal').slice(0, 200), syncToken: null }); }
  function eventFor(item, kind) { const start = new Date(item.at), end = new Date(start.getTime() + 30 * 60000), prefix = item.completed || item.status === 'completed' ? '[Concluído] ' : ''; return { summary: `${prefix}${item.title || 'Compromisso'}`.slice(0, 200), description: `${kind === 'reminder' ? 'Lembrete' : 'Agenda comercial'}\n${item.note || item.description || ''}`.slice(0, 1000), start: { dateTime: start.toISOString() }, end: { dateTime: end.toISOString() }, reminders: { useDefault: true }, extendedProperties: { private: { painelId: String(item.id), painelTipo: kind, painelPriority: String(item.priority || ''), painelType: String(item.type || ''), painelLeadId: String(item.leadId || ''), painelAccountId: String(item.accountId || ''), painelNote: String(item.note || item.description || '').slice(0, 500) } } }; }
  async function syncNow(item, kind, operation = 'upsert') {
    const token = await accessToken(), s = load(), calendar = encodeURIComponent(s.calendarId || 'primary'), googleId = item.googleEventId;
    if (operation === 'delete') { if (!googleId) return { ok: true, skipped: true }; try { await request('DELETE', `https://www.googleapis.com/calendar/v3/calendars/${calendar}/events/${encodeURIComponent(googleId)}`, null, { Authorization: `Bearer ${token}` }); } catch (e) { if (![404, 410].includes(e.statusCode)) throw e; } return { ok: true, deleted: true }; }
    const event = eventFor(item, kind); let out;
    if (googleId) { try { out = await request('PUT', `https://www.googleapis.com/calendar/v3/calendars/${calendar}/events/${encodeURIComponent(googleId)}`, event, { Authorization: `Bearer ${token}` }); } catch (e) { if (![404, 410].includes(e.statusCode)) throw e; } }
    if (!out) out = await request('POST', `https://www.googleapis.com/calendar/v3/calendars/${calendar}/events`, event, { Authorization: `Bearer ${token}` });
    return { ok: true, googleEventId: out.id, htmlLink: out.htmlLink };
  }
  function enqueue(item, kind, operation) { const s = load(); const key = `${kind}:${item.id}`; save({ queue: [...s.queue.filter(q => `${q.kind}:${q.item?.id}` !== key), { item: { ...item }, kind, operation, queuedAt: new Date().toISOString() }] }); return { ok: false, queued: true, reason: 'google_sync_queued', pendingSync: load().queue.length }; }
  async function sync(item, kind, operation = 'upsert') { if (!item?.id) return { ok: false, reason: 'invalid_item' }; try { return await syncNow(item, kind, operation); } catch (error) { return enqueue(item, kind, operation); } }
  async function flushQueue() { if (flushing || !load().queue.length) return status(); flushing = true; try { while (load().queue.length) { const current = load().queue[0]; try { const result = await syncNow(current.item, current.kind, current.operation); if (!result.ok) break; save({ queue: load().queue.slice(1) }); } catch { break; } } } finally { flushing = false; } return status(); }
  async function pull() {
    const s = load(), token = await accessToken(), calendar = encodeURIComponent(s.calendarId || 'primary'), params = new URLSearchParams({ maxResults: '250', showDeleted: 'true', singleEvents: 'false' });
    if (s.syncToken) params.set('syncToken', s.syncToken); else { const from = new Date(Date.now() - 90 * 86400000); params.set('timeMin', from.toISOString()); }
    let out; try { out = await request('GET', `https://www.googleapis.com/calendar/v3/calendars/${calendar}/events?${params}`, null, { Authorization: `Bearer ${token}` }); } catch (e) { if (e.statusCode === 410) { save({ syncToken: null }); return pull(); } throw e; }
    save({ syncToken: out.nextSyncToken || s.syncToken, lastSyncAt: new Date().toISOString() });
    return (out.items || []).filter(e => e.extendedProperties?.private?.painelId).map(e => ({ googleEventId: e.id, id: e.extendedProperties.private.painelId, kind: e.extendedProperties.private.painelTipo, status: e.status, title: e.summary?.replace(/^\[Concluído\] /, '') || '', description: e.description || '', at: e.start?.dateTime || e.start?.date, priority: e.extendedProperties.private.painelPriority || '', type: e.extendedProperties.private.painelType || '', leadId: e.extendedProperties.private.painelLeadId || '', accountId: e.extendedProperties.private.painelAccountId || '', note: e.extendedProperties.private.painelNote || e.description || '' }));
  }
  function disconnect() { return save({ tokens: null, calendarId: 'primary', calendarName: 'Principal', syncToken: null, queue: [] }); }
  return { status, configure, connect, calendars, selectCalendar, sync, flushQueue, pull, disconnect, createPkceChallenge, createOAuthAuthorizationUrl };
}
module.exports = { createGoogleCalendar, createPkceVerifier, createPkceChallenge, createOAuthAuthorizationUrl };
