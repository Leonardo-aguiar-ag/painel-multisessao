'use strict';
const MAX_RECOVERY_ATTEMPTS = 5;
function recoveryDelay(attempt) { return Math.min(1500 * Math.max(1, Number(attempt) || 1), 7500); }
function canRecover(attempt) { return Number(attempt) <= MAX_RECOVERY_ATTEMPTS; }
function isTransientNavigationError(errorCode) { return Number(errorCode) === -2; }
function safeReadClipboardText(readText) {
  try {
    if (typeof readText !== 'function') return '';
    const value = readText();
    return typeof value === 'string' ? value : '';
  } catch { return ''; }
}
function isLikelyBlankFrame(frame = {}) {
  const width = Number(frame.width), height = Number(frame.height), pixels = frame.pixels;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 16 || height < 16 || !pixels || pixels.length < 4) return false;
  const stride = Math.max(4, Math.floor(Math.sqrt((width * height) / 4096)) * 4);
  let sampled = 0, dark = 0, brightnessTotal = 0;
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const offset = (y * width + x) * 4;
      const blue = pixels[offset], green = pixels[offset + 1], red = pixels[offset + 2], alpha = pixels[offset + 3];
      if (alpha === 0) continue;
      const brightness = (red + green + blue) / 3;
      sampled++;
      brightnessTotal += brightness;
      if (brightness <= 18) dark++;
    }
  }
  if (!sampled) return false;
  return dark / sampled >= 0.985 && brightnessTotal / sampled <= 18;
}
const LONG_URL_REFRESH_THRESHOLD = 100;
function isLongHttpUrl(value, minimumLength = LONG_URL_REFRESH_THRESHOLD) {
  const candidate = String(value || '').trim();
  if (candidate.length < Math.max(1, Number(minimumLength) || LONG_URL_REFRESH_THRESHOLD)) return false;
  try { const parsed = new URL(candidate); return parsed.protocol === 'http:' || parsed.protocol === 'https:'; }
  catch { return false; }
}
function shouldRefreshAfterLongUrlPaste(input = {}, clipboardText = '') {
  return isUrlPasteShortcut(input, clipboardText) && isLongHttpUrl(clipboardText);
}
function isUrlPasteShortcut(input = {}, clipboardText = '') {
  const key = String(input.key || '').toLowerCase();
  const paste = input.type === 'keyDown' && key === 'v' && (input.control || input.meta) && !input.alt && !input.shift;
  return paste && /^https?:\/\/\S+$/i.test(String(clipboardText).trim());
}
// Decide se colar uma URL deve trocar a vista para o modo computador.
// A troca em si é agendada fora do evento de colar (ver main.js): o resize
// síncrono no meio da colagem pode disputar com a geração da prévia de link
// do WhatsApp Web.
function shouldSwitchToDesktopOnUrlPaste(input = {}, clipboardText = '', mode = '') {
  return isUrlPasteShortcut(input, clipboardText) && String(mode) !== 'desktop';
}
// Atribuição de memória por conta (M-07): cruza o pid do renderer de cada
// WebContentsView com `app.getAppMetrics()` (que traz pid +
// memory.workingSetSize). Dois WebContents podem compartilhar o mesmo
// processo renderer (Chromium): nesse caso o valor é dividido entre as
// contas e marcado como compartilhado — nunca atribuído integralmente a
// cada uma. Conta sem view (suspensa) ou sem métrica correspondente
// devolve null ("—" na interface).
function attributeMemoryByPid(metrics, viewPids) {
  const memoryByPid = new Map();
  for (const metric of Array.isArray(metrics) ? metrics : []) {
    const pid = Number(metric?.pid);
    const memoryMb = Number(metric?.memoryMb);
    if (!Number.isFinite(pid) || pid <= 0 || !Number.isFinite(memoryMb) || memoryMb < 0) continue;
    memoryByPid.set(pid, memoryMb);
  }
  const entries = viewPids instanceof Map ? [...viewPids.entries()] : Object.entries(viewPids || {});
  const ownersByPid = new Map();
  for (const [accountId, pidRaw] of entries) {
    const pid = Number(pidRaw);
    if (!accountId || !Number.isFinite(pid) || pid <= 0) continue;
    if (!ownersByPid.has(pid)) ownersByPid.set(pid, []);
    ownersByPid.get(pid).push(String(accountId));
  }
  const result = {};
  for (const [accountId, pidRaw] of entries) {
    const id = String(accountId);
    const pid = Number(pidRaw);
    if (!Number.isFinite(pid) || pid <= 0 || !memoryByPid.has(pid)) { result[id] = null; continue; }
    const owners = ownersByPid.get(pid);
    const totalMb = memoryByPid.get(pid);
    if (owners.length === 1) result[id] = { memoryMb: Math.round(totalMb), shared: false, sharedWith: [] };
    else result[id] = { memoryMb: Math.round(totalMb / owners.length), shared: true, sharedWith: owners.filter((other) => other !== id) };
  }
  return result;
}
// Seletores do WhatsApp Web usados pelo health check (M-07). Centralizados
// aqui para não ficarem espalhados dentro da string de executeJavaScript
// em main.js: qualquer mudança de DOM do WhatsApp Web se resolve num só
// lugar. O fallback por texto visível continua existindo para o QR
// (detecção por innerText dentro do script gerado abaixo).
const WA_HEALTH_SELECTORS = Object.freeze({
  chatList: Object.freeze(['[data-testid="chat-list"]', '#pane-side', '[aria-label*="chat list" i]']),
  messageIn: Object.freeze(['[data-testid="msg-container"] .message-in', '.message-in']),
  messageOut: Object.freeze(['[data-testid="msg-container"] .message-out', '.message-out']),
  cellFrame: Object.freeze(['[data-testid="cell-frame-container"]', '[role="listitem"]']),
  unreadBadge: Object.freeze(['[aria-label*="unread" i]', '[data-testid*="unread" i]', 'span[title^="Unread" i]']),
  unreadRowText: Object.freeze(['span[dir="auto"]', 'span[title]', 'div[dir="auto"]']),
});
function buildWhatsAppHealthCheckScript() {
  const selectors = JSON.stringify(WA_HEALTH_SELECTORS);
  return `(() => {
    const S = ${selectors};
    const text = (document.body?.innerText || '').slice(0, 3000).toLowerCase();
    const qrText = /(scan to log in|scan the qr|scan qr code|link with phone number|escaneie o qr|escaneie o código qr|ler o qr|vincular com número)/i.test(text);
    const qrCanvas = [...document.querySelectorAll('canvas')].some((canvas) => { const r = canvas.getBoundingClientRect(); return r.width >= 100 && r.height >= 100; });
    const visible = (element) => { if (!element) return false; const r = element.getBoundingClientRect(); const s = getComputedStyle(element); return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; };
    const chatList = S.chatList.some((sel) => [...document.querySelectorAll(sel)].some(visible));
    const received = document.querySelectorAll(S.messageIn.join(', ')).length;
    const sent = document.querySelectorAll(S.messageOut.join(', ')).length;
    const unreadChats = [...document.querySelectorAll(S.cellFrame.join(', '))].map((row) => {
      const unread = row.querySelector(S.unreadBadge.join(', '));
      if (!unread) return null;
      const texts = [...row.querySelectorAll(S.unreadRowText.join(', '))].map((node) => (node.getAttribute('title') || node.textContent || '').trim()).filter(Boolean);
      return { contact: texts[0] || 'Conversa WhatsApp', message: texts.slice(-1)[0] || 'Nova mensagem recebida', unread: unread.getAttribute('aria-label') || unread.textContent || 'não lida' };
    }).filter(Boolean).slice(0, 5);
    return { qr: qrCanvas && qrText, chatList, messageStats: { received, sent }, unreadChats };
  })()`;
}
function decideWhatsAppHealth(detected) {
  if (detected?.qr) return 'qr';
  if (detected?.chatList) return 'connected';
  return 'ready';
}
// Restauração de sessões em paralelo limitado (B-06): abre até
// `concurrency` contas por vez (padrão 3) e devolve o resumo
// {ok, restored, failed: [{id, reason}]}. openFn recebe a conta e devolve
// {ok, reason?} (ou rejeita); nenhuma falha individual aborta as demais.
async function restoreSessionsInBatches(accounts, openFn, concurrency = 3) {
  const list = Array.isArray(accounts) ? accounts : [];
  const size = Math.max(1, Math.floor(Number(concurrency)) || 3);
  const restored = [];
  const failed = [];
  for (let i = 0; i < list.length; i += size) {
    const batch = list.slice(i, i + size);
    const results = await Promise.allSettled(batch.map((account) => openFn(account)));
    results.forEach((result, index) => {
      const account = batch[index];
      if (result.status === 'fulfilled' && result.value?.ok === true) restored.push(account.id);
      else {
        const reason = result.status === 'rejected'
          ? String(result.reason?.message || result.reason || 'unknown').slice(0, 300)
          : String(result.value?.reason || 'unknown').slice(0, 300);
        failed.push({ id: account.id, reason });
      }
    });
  }
  return { ok: failed.length === 0, restored, failed };
}
module.exports = { MAX_RECOVERY_ATTEMPTS, recoveryDelay, canRecover, isTransientNavigationError, safeReadClipboardText, isLikelyBlankFrame, LONG_URL_REFRESH_THRESHOLD, isLongHttpUrl, shouldRefreshAfterLongUrlPaste, isUrlPasteShortcut, shouldSwitchToDesktopOnUrlPaste, attributeMemoryByPid, WA_HEALTH_SELECTORS, buildWhatsAppHealthCheckScript, decideWhatsAppHealth, restoreSessionsInBatches };
