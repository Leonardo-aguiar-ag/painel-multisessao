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
// Amostragem de escuridão de um frame capturado (BGRA, como devolve
// NativeImage.toBitmap()). `region` restringe a amostragem a um retângulo
// em pixels; sem região, amostra o frame inteiro. Devolve null quando o
// frame ou a região são inválidos/pequenos demais para amostrar.
// `uniformRatio` é a fração de pixels amostrados com brilho a até ±8 da
// média da região: um painel que só pintou o fundo é quase 100% uniforme,
// enquanto uma conversa normal (cabeçalho + bolhas + caixa de texto) espalha
// o brilho e fica bem abaixo disso.
const BLANK_FRAME_DARK_BRIGHTNESS = 18;
const BLANK_FRAME_DARK_RATIO = 0.985;
const BLANK_PANE_UNIFORM_BAND = 8;
// Faixa do painel "preto" fotografado no print de 09/12/2026 (0.22.23): o
// painel da conversa é uniformemente #1d1f1e, brilho médio ~30 — acima do
// limiar 18 do detector de preto puro, mas acima também do fundo pintado
// normal do tema escuro (#0b141a, brilho ~19). A faixa (22, 40] separa os
// dois: o fundo normal não entra, o painel quebrado entra.
const BLANK_PANE_UNIFORM_BRIGHTNESS_MIN = 22;
const BLANK_PANE_UNIFORM_BRIGHTNESS_MAX = 40;
// 0,90 separa o painel quebrado real (0,94 medido no print, com uma coluna
// de scrollbar na borda direita) de uma conversa vazia normal (0,84: o
// cabeçalho e a caixa de texto quebram a uniformidade). O teste de
// cabeçalho/rodapé abaixo é o segundo filtro para esse caso.
const BLANK_PANE_UNIFORM_RATIO = 0.90;
function sampleFrameDarkness(frame = {}, region = null) {
  const width = Number(frame.width), height = Number(frame.height), pixels = frame.pixels;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 16 || height < 16 || !pixels || pixels.length < 4) return null;
  const startX = region ? Math.max(0, Math.floor(Number(region.x) || 0)) : 0;
  const startY = region ? Math.max(0, Math.floor(Number(region.y) || 0)) : 0;
  const endX = region ? Math.min(width, startX + Math.max(0, Math.floor(Number(region.width) || 0))) : width;
  const endY = region ? Math.min(height, startY + Math.max(0, Math.floor(Number(region.height) || 0))) : height;
  const regionWidth = endX - startX, regionHeight = endY - startY;
  if (regionWidth < 16 || regionHeight < 16) return null;
  const stride = Math.max(4, Math.floor(Math.sqrt((regionWidth * regionHeight) / 4096)) * 4);
  let sampled = 0, dark = 0, brightnessTotal = 0;
  const brightnessValues = [];
  for (let y = startY; y < endY; y += stride) {
    for (let x = startX; x < endX; x += stride) {
      const offset = (y * width + x) * 4;
      const blue = pixels[offset], green = pixels[offset + 1], red = pixels[offset + 2], alpha = pixels[offset + 3];
      if (alpha === 0) continue;
      const brightness = (red + green + blue) / 3;
      sampled++;
      brightnessTotal += brightness;
      brightnessValues.push(brightness);
      if (brightness <= BLANK_FRAME_DARK_BRIGHTNESS) dark++;
    }
  }
  if (!sampled) return null;
  const meanBrightness = brightnessTotal / sampled;
  let withinBand = 0;
  for (const value of brightnessValues) if (Math.abs(value - meanBrightness) <= BLANK_PANE_UNIFORM_BAND) withinBand++;
  return { darkRatio: dark / sampled, meanBrightness, uniformRatio: withinBand / sampled };
}
function isLikelyBlankFrame(frame = {}) {
  const stats = sampleFrameDarkness(frame);
  if (!stats) return false;
  return stats.darkRatio >= BLANK_FRAME_DARK_RATIO && stats.meanBrightness <= BLANK_FRAME_DARK_BRIGHTNESS;
}
// Painel da conversa preto com a lista visível (o estado do print de
// 09/12/2026, 0.22.22): a lista (esquerda) prova que a página está viva,
// e a conversa (direita) está só com o fundo preto. O teste de frame
// inteiro não enxerga esse estado porque a lista derruba a proporção de
// pixels escuros; este teste cobre exatamente essa metade. A guarda
// "lista viva" evita recarregar uma página que está toda escura por outro
// motivo (ex.: ainda carregando) — esse caso fica com o teste de frame
// inteiro. O fundo pintado do tema escuro (#0b141a, brilho ~19) fica acima
// do limiar 18 e não dispara falso positivo.
// O print da 0.22.23 mostrou uma segunda forma do mesmo estado: o painel
// não é preto puro (0,0,0) e sim uniformemente #1d1f1e (brilho ~30), sem
// cabeçalho, mensagens ou caixa de digitação. O detector de preto puro não
// enxerga esse tom, então a região também é considerada vazia quando é
// quase toda uniforme e o brilho médio cai na faixa (22, 40] — acima do
// fundo normal #0b141a (~19) e abaixo de qualquer conversa com conteúdo,
// que espalha o brilho (cabeçalho, bolhas, caixa de texto) e derruba a
// uniformidade. Uma conversa vazia normal (só cabeçalho + fundo + caixa de
// texto) chega a ~0,84 de uniformidade; o filtro de cabeçalho/rodapé
// abaixo é o que a separa do painel quebrado, que não tem nem essas faixas.
function conversationPaneHasChrome(frame = {}, regionMean = 0) {
  const width = Number(frame.width), height = Number(frame.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 16 || height < 16) return false;
  const x = Math.floor(width * 0.4);
  const regionWidth = width - x;
  const stripHeight = Math.max(16, Math.floor(height * 0.08));
  const topStats = sampleFrameDarkness(frame, { x, y: 0, width: regionWidth, height: stripHeight });
  const bottomStats = sampleFrameDarkness(frame, { x, y: height - stripHeight, width: regionWidth, height: stripHeight });
  if (!topStats || !bottomStats) return false;
  return Math.abs(topStats.meanBrightness - regionMean) > BLANK_PANE_UNIFORM_BAND
    || Math.abs(bottomStats.meanBrightness - regionMean) > BLANK_PANE_UNIFORM_BAND;
}
function analyzeConversationPane(frame = {}) {
  const width = Number(frame.width), height = Number(frame.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 16 || height < 16) return null;
  const listStats = sampleFrameDarkness(frame, { x: 0, y: 0, width: Math.floor(width * 0.35), height });
  const conversationStats = sampleFrameDarkness(frame, { x: Math.floor(width * 0.4), y: 0, width: width - Math.floor(width * 0.4), height });
  if (!listStats || !conversationStats) return null;
  // "Lista viva" = a lista tem conteúdo de verdade: pixels claros ou
  // variação de brilho (texto, avatares, linhas). Uma lista uniformemente
  // cinza-escura não está viva — é o mesmo fundo sem pintar — então não
  // basta `darkRatio < 0,5`, que um cinza uniforme também satisfaz.
  const listAlive = listStats.darkRatio < 0.5 && (listStats.meanBrightness > BLANK_PANE_UNIFORM_BRIGHTNESS_MAX || listStats.uniformRatio < BLANK_PANE_UNIFORM_RATIO);
  const conversationBlank = conversationStats.darkRatio >= BLANK_FRAME_DARK_RATIO && conversationStats.meanBrightness <= BLANK_FRAME_DARK_BRIGHTNESS;
  const conversationUniformBlank = conversationStats.meanBrightness > BLANK_PANE_UNIFORM_BRIGHTNESS_MIN
    && conversationStats.meanBrightness <= BLANK_PANE_UNIFORM_BRIGHTNESS_MAX
    && conversationStats.uniformRatio >= BLANK_PANE_UNIFORM_RATIO
    && !conversationPaneHasChrome(frame, conversationStats.meanBrightness);
  const blank = conversationBlank || conversationUniformBlank;
  return { listAlive, blank, kind: !blank ? null : (conversationBlank ? 'black' : 'uniform-dark'), listStats, conversationStats };
}
function isConversationPaneBlank(frame = {}) {
  const analysis = analyzeConversationPane(frame);
  return Boolean(analysis && analysis.listAlive && analysis.blank);
}
// Qual forma de vazio a região da conversa tem: 'black' (preto puro),
// 'uniform-dark' (fundo cinza-escuro uniforme, print da 0.22.23) ou null.
// Serve para registrar no log qual detector disparou.
function describeConversationBlank(frame = {}) {
  const analysis = analyzeConversationPane(frame);
  return analysis && analysis.listAlive && analysis.blank ? analysis.kind : null;
}
// Comparação exata de limites de vista: a reconciliação periódica só deve
// reaplicar limites que realmente mudaram, para não cutucar a superfície
// nativa com setBounds/setZoomFactor idênticos a cada 500 ms.
function boundsEqual(a = {}, b = {}) {
  return Number(a.x) === Number(b.x) && Number(a.y) === Number(b.y) && Number(a.width) === Number(b.width) && Number(a.height) === Number(b.height);
}
const LONG_URL_REFRESH_THRESHOLD = 100;
function isHttpUrl(value) {
  return /^https?:\/\/\S+$/i.test(String(value || '').trim());
}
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
  return paste && isHttpUrl(clipboardText);
}
// Verificação de painel preto após colar QUALQUER URL http(s) — sem o
// limiar de 100 caracteres. O comprimento era um proxy para "link que gera
// prévia", mas a URL da Affix (95 caracteres, com path e UUID) também gera
// prévia e dispara o bug do compositor; com o limiar, a pipeline de
// recuperação da 0.22.23 nunca chegava a engajar para ela. O fluxo completo
// de 3 etapas continua reservado às URLs longas (shouldRefresh...).
function shouldCheckBlankPaneAfterUrlPaste(input = {}, clipboardText = '') {
  return isUrlPasteShortcut(input, clipboardText);
}
// Trava contra loop de reload do painel preto: no máximo 3 reloads em 10
// minutos por conta. O `sessionRecoveryAttempts` do main.js é zerado a cada
// `did-finish-load`, então não serve de limite aqui — um reload que volta
// preto entraria em loop. As funções são puras (recebem o histórico de
// timestamps e o instante) para serem testáveis sem o processo Electron.
const BLANK_PANE_MAX_RELOADS = 3;
const BLANK_PANE_RELOAD_WINDOW_MS = 10 * 60 * 1000;
function shouldReloadBlankPane(reloadTimestamps = [], now = Date.now()) {
  const windowStart = Number(now) - BLANK_PANE_RELOAD_WINDOW_MS;
  const recent = (Array.isArray(reloadTimestamps) ? reloadTimestamps : []).filter((ts) => Number(ts) > windowStart);
  return recent.length < BLANK_PANE_MAX_RELOADS;
}
function recordBlankPaneReload(reloadTimestamps = [], now = Date.now()) {
  const windowStart = Number(now) - BLANK_PANE_RELOAD_WINDOW_MS;
  const recent = (Array.isArray(reloadTimestamps) ? reloadTimestamps : []).filter((ts) => Number(ts) > windowStart);
  return [...recent, Number(now)];
}
// Máquina de estados da recuperação do painel preto, usada pelo main.js:
// painel ok -> 'ok'; preto -> 'repaint' (tentar repintura leve primeiro);
// repintura resolveu -> 'repainted'; continua preto -> 'reload' se a trava
// permitir, senão 'exhausted'.
function decideBlankPaneAction({ blank = false, blankAfterRepaint = null, reloadAllowed = false } = {}) {
  if (!blank) return 'ok';
  if (blankAfterRepaint === false) return 'repainted';
  if (blankAfterRepaint === true) return reloadAllowed ? 'reload' : 'exhausted';
  return 'repaint';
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
module.exports = { MAX_RECOVERY_ATTEMPTS, recoveryDelay, canRecover, isTransientNavigationError, safeReadClipboardText, sampleFrameDarkness, isLikelyBlankFrame, isConversationPaneBlank, describeConversationBlank, BLANK_PANE_UNIFORM_BRIGHTNESS_MIN, BLANK_PANE_UNIFORM_BRIGHTNESS_MAX, BLANK_PANE_UNIFORM_RATIO, boundsEqual, LONG_URL_REFRESH_THRESHOLD, isHttpUrl, isLongHttpUrl, shouldRefreshAfterLongUrlPaste, shouldCheckBlankPaneAfterUrlPaste, isUrlPasteShortcut, shouldSwitchToDesktopOnUrlPaste, BLANK_PANE_MAX_RELOADS, BLANK_PANE_RELOAD_WINDOW_MS, shouldReloadBlankPane, recordBlankPaneReload, decideBlankPaneAction, attributeMemoryByPid, WA_HEALTH_SELECTORS, buildWhatsAppHealthCheckScript, decideWhatsAppHealth, restoreSessionsInBatches };
