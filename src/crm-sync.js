'use strict';
// Integração Painel -> CRM (0.22.32): lógica pura, sem Electron/DOM, para
// ser testável e reutilizada no main (require) e no renderer (window.crmSync).
// Nada aqui envia mensagem no WhatsApp nem inventa telefone/etiqueta: só
// normaliza o que foi observado com segurança no DOM/título da sessão.
(() => {
  const DEFAULT_CRM_URL = 'https://crm-recuperacao.vercel.app/api/meta-alerts?action=painel-sync';
  const CAMPAIGNS = Object.freeze(['SM1', 'OF1', 'LEAD1', 'SITE1', 'RMKT1', 'NT1']);
  const EVENT_TYPES = Object.freeze(['message_new', 'label_status', 'history', 'followup_due']);
  const FOLLOWUP_AFTER_MS = 2.5 * 60 * 60 * 1000; // 2h30 sem resposta
  const MAX_PREVIEW = 240;
  const MAX_QUEUE = 200;
  const MAX_ATTEMPTS = 8;

  function normalizeBrazilPhone(value) {
    const input = String(value || '').trim();
    if (!input || !/^[+\d\s().-]+$/.test(input)) return null;
    let digits = input.replace(/\D/g, '');
    if (digits.startsWith('55') && [12, 13].includes(digits.length)) digits = digits.slice(2);
    if (![10, 11].includes(digits.length)) return null;
    const ddd = Number(digits.slice(0, 2));
    if (ddd < 11 || ddd > 99) return null;
    return `55${digits}`;
  }

  // Telefone só é extraído de texto que é/tem um número formatado legível
  // (nome de contato não salvo, rótulo do perfil "… (11) 93415-2666").
  // Sequência solta de dígitos em nome qualquer NÃO vira telefone.
  function extractPhoneFromText(value) {
    const text = String(value || '').trim();
    if (!text) return null;
    const whole = normalizeBrazilPhone(text);
    if (whole) return whole;
    const match = text.match(/\+?55[\s().-]*\(?\d{2}\)?[\s.-]*9?\d{4}[\s.-]*\d{4}/)
      || text.match(/\(\d{2}\)\s*9?\d{4}[\s.-]*\d{4}/);
    return match ? normalizeBrazilPhone(match[0]) : null;
  }

  function accountPhone(account) {
    if (!account || typeof account !== 'object') return null;
    return normalizeBrazilPhone(account.phone || account.number || '')
      || extractPhoneFromText(account.label || '');
  }

  // Status da sessão para o seletor: conectado=verde/habilitado,
  // QR/carregando=amarelo, restrito/desconectado/erro=vermelho.
  // Não conectada nunca é clicável no seletor (aviso no lugar).
  function classifySessionStatus(status, account) {
    const state = String(status?.state || '').toLowerCase();
    const detail = String(status?.detail || '');
    if (state === 'connected') return { kind: 'connected', color: 'green', label: 'Conectado', enabled: true };
    if (state === 'qr') return { kind: 'qr', color: 'yellow', label: 'Aguardando QR', enabled: false };
    if (state === 'loading' || state === 'ready') return { kind: 'loading', color: 'yellow', label: 'Conectando…', enabled: false };
    if (/restrit|banid|bloquead/i.test(detail)) return { kind: 'restricted', color: 'red', label: 'Restrito', enabled: false };
    if (state === 'error') return { kind: 'error', color: 'red', label: 'Desconectado (erro)', enabled: false };
    if (state === 'suspended') return { kind: 'disconnected', color: 'red', label: 'Suspenso', enabled: false };
    void account;
    return { kind: 'disconnected', color: 'red', label: 'Desconectado', enabled: false };
  }

  // Ordem do seletor: preferido do CRM (&prefer=) primeiro, depois o
  // último usado, depois conectadas, preservando a ordem original no resto.
  function orderAccountsForSelector(accounts, statuses, options = {}) {
    const list = Array.isArray(accounts) ? accounts : [];
    const prefer = normalizeBrazilPhone(options.prefer || '');
    const lastUsedId = String(options.lastUsedAccountId || '');
    const lastUsedPhone = normalizeBrazilPhone(options.lastUsedPhone || '');
    return list.map((account, index) => {
      const phone = accountPhone(account);
      const status = classifySessionStatus(statuses?.[account.id], account);
      return {
        account, index, phone, status,
        isPrefer: Boolean(prefer && phone === prefer),
        isLastUsed: Boolean((lastUsedId && account.id === lastUsedId) || (lastUsedPhone && phone === lastUsedPhone))
      };
    }).sort((a, b) => (Number(b.isPrefer) - Number(a.isPrefer))
      || (Number(b.isLastUsed) - Number(a.isLastUsed))
      || (Number(b.status.enabled) - Number(a.status.enabled))
      || (a.index - b.index));
  }

  function connectedAccounts(accounts, statuses) {
    return (Array.isArray(accounts) ? accounts : [])
      .filter((account) => classifySessionStatus(statuses?.[account.id], account).enabled);
  }

  const stripAccents = (value) => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

  // Etiquetas de status conhecidas -> status do CRM. Etiqueta fora da
  // lista não vira status (fica só em `labels`, como observada).
  const STATUS_BY_LABEL = Object.freeze({
    'em atendimento': 'Em Atendimento',
    'atendimento': 'Em Atendimento',
    'em negociacao': 'Em Negociação',
    'negociacao': 'Em Negociação',
    'convertido': 'Convertido',
    'convertida': 'Convertido',
    'perfil invalido': 'Perfil Inválido',
    'sem interesse': 'Perfil Inválido'
  });
  const KNOWN_LABELS = Object.freeze([
    'Cliente Tráfego pago', 'Em Atendimento', 'Em Negociação', 'Negociação',
    'Convertido', 'Perfil Inválido', ...CAMPAIGNS
  ]);

  function cleanLabels(labels) {
    const seen = new Set();
    const out = [];
    for (const raw of Array.isArray(labels) ? labels : []) {
      const label = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (!label || seen.has(stripAccents(label))) continue;
      seen.add(stripAccents(label));
      out.push(label);
      if (out.length >= 12) break;
    }
    return out;
  }

  function mapStatusFromLabels(labels) {
    for (const label of cleanLabels(labels)) {
      const mapped = STATUS_BY_LABEL[stripAccents(label)];
      if (mapped) return mapped;
    }
    return '';
  }

  function detectCampaign(labels, preview) {
    for (const label of cleanLabels(labels)) {
      const upper = label.toUpperCase();
      if (CAMPAIGNS.includes(upper)) return upper;
    }
    const match = String(preview || '').match(/\b(SM1|OF1|LEAD1|SITE1|RMKT1|NT1)\b/i);
    return match ? match[1].toUpperCase() : '';
  }

  function truncatePreview(value) {
    return String(value || '').replace(/\s+/g, ' ').trim().slice(0, MAX_PREVIEW);
  }

  // Monta o evento do contrato com o CRM. Sem telefone válido não há
  // evento (null): o painel não inventa número de contato salvo.
  function buildCrmEvent(input = {}) {
    const event = String(input.event || input.type || '');
    if (!EVENT_TYPES.includes(event)) return null;
    const phone = normalizeBrazilPhone(input.phone || '');
    if (!phone) return null;
    const labels = cleanLabels(input.labels);
    const preview = truncatePreview(input.lastMessagePreview ?? input.preview ?? '');
    const ts = Number.isFinite(Number(input.ts)) && Number(input.ts) > 0 ? Number(input.ts) : Date.now();
    return {
      event,
      type: event,
      phone,
      name: String(input.name || '').replace(/\s+/g, ' ').trim().slice(0, 120),
      sessionPhone: normalizeBrazilPhone(input.sessionPhone || '') || '',
      sessionLabel: String(input.sessionLabel || '').replace(/\s+/g, ' ').trim().slice(0, 80),
      labels,
      campaign: detectCampaign(labels, preview) || (CAMPAIGNS.includes(String(input.campaign || '').toUpperCase()) ? String(input.campaign).toUpperCase() : ''),
      status: mapStatusFromLabels(labels) || String(input.status || '').slice(0, 40),
      lastMessagePreview: preview,
      ts
    };
  }

  function eventDedupeKey(event) {
    if (!event) return '';
    return [event.event, event.phone, event.sessionPhone, event.status, event.campaign,
      (event.labels || []).map(stripAccents).sort().join(','), event.lastMessagePreview].join('|');
  }

  // Throttle/dedupe: mesmo evento (mesma chave) dentro da janela é
  // suprimido. `seen` é um Map chave->timestamp mantido pelo chamador.
  function shouldSendEvent(seen, event, now = Date.now(), windowMs = 10 * 60 * 1000) {
    const key = eventDedupeKey(event);
    if (!key) return false;
    const last = seen instanceof Map ? seen.get(key) : undefined;
    if (last && now - last < windowMs) return false;
    if (seen instanceof Map) {
      seen.set(key, now);
      if (seen.size > 500) for (const [k, v] of seen) { if (now - v >= windowMs) seen.delete(k); }
    }
    return true;
  }

  // Fila offline (pura): entra no fim, teto MAX_QUEUE descartando o mais
  // antigo, retry com backoff exponencial limitado.
  function enqueueEvent(queue, event) {
    const list = Array.isArray(queue) ? [...queue] : [];
    if (!event) return list;
    const key = eventDedupeKey(event);
    if (list.some((item) => eventDedupeKey(item.event) === key)) return list;
    list.push({ event, attempts: 0, nextAttemptAt: 0 });
    return list.slice(-MAX_QUEUE);
  }
  function retryDelayMs(attempts) {
    return Math.min(30000 * (2 ** Math.max(0, Number(attempts) || 0)), 5 * 60 * 1000);
  }
  function applySendResult(queue, ok, now = Date.now()) {
    const list = Array.isArray(queue) ? [...queue] : [];
    if (!list.length) return list;
    if (ok) return list.slice(1);
    const head = { ...list[0], attempts: (Number(list[0].attempts) || 0) + 1 };
    if (head.attempts >= MAX_ATTEMPTS) return list.slice(1);
    head.nextAttemptAt = now + retryDelayMs(head.attempts);
    return [head, ...list.slice(1)];
  }

  // Follow-up 2h30: só em Negociação, última mensagem NOSSA (direção
  // legível com segurança) e sem resposta depois dela, uma vez por
  // mensagem enviada. Direção desconhecida nunca dispara.
  function shouldEmitFollowup(input = {}) {
    const now = Number(input.now) || Date.now();
    const lastOutAt = Number(input.lastOutAt) || 0;
    const lastInAt = Number(input.lastInAt) || 0;
    if (mapStatusFromLabels(input.labels) !== 'Em Negociação' && input.status !== 'Em Negociação') return false;
    if (input.lastDirection !== 'out' || !lastOutAt) return false;
    if (lastInAt > lastOutAt) return false;
    if (now - lastOutAt < FOLLOWUP_AFTER_MS) return false;
    if (Number(input.followupSentFor) === lastOutAt) return false;
    return true;
  }

  function validateCrmUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return { ok: false, reason: 'url_required' };
    try {
      const url = new URL(raw);
      if (url.protocol !== 'https:') return { ok: false, reason: 'url_must_be_https' };
      if (url.username || url.password) return { ok: false, reason: 'url_has_credentials' };
      return { ok: true, url: url.toString() };
    } catch { return { ok: false, reason: 'invalid_url' }; }
  }

  // Notificação de mensagem nova por sessão: respeita o modo silencioso
  // do perfil e limita rajadas (título + DOM disparam pelo mesmo fato).
  function shouldNotifyNewMessage(input = {}) {
    if (input.muted) return false;
    const now = Number(input.now) || Date.now();
    const last = Number(input.lastNotifiedAt) || 0;
    return now - last >= (Number(input.minIntervalMs) || 30000);
  }

  // Script de observação SOMENTE LEITURA executado na sessão WhatsApp Web
  // (poll de health já existente). Não clica, não envia, não baixa mídia.
  // Limitações do DOM (documentadas em docs/integracao-crm.md):
  // - telefone só aparece quando o contato não está salvo (nome = número);
  // - etiquetas só quando o chip/título da etiqueta está na linha da lista;
  // - direção só quando há ícone de status (✓/✓✓) ou prefixo "Você:".
  function buildWhatsAppObserverScript() {
    const known = JSON.stringify(KNOWN_LABELS.map((label) => stripAccents(label)));
    return `(() => {
      const KNOWN = ${known};
      const norm = (v) => String(v || '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().trim();
      const pane = document.querySelector('#pane-side') || document;
      const rows = [...pane.querySelectorAll('[data-testid="cell-frame-container"], [role="listitem"]')].slice(0, 40);
      return rows.map((row) => {
        const titled = [...row.querySelectorAll('span[title], div[title]')]
          .map((n) => (n.getAttribute('title') || '').trim()).filter(Boolean);
        const name = titled[0] || '';
        const preview = titled.length > 1 ? titled[titled.length - 1] : '';
        const labels = [];
        for (const node of row.querySelectorAll('[title], [aria-label]')) {
          for (const value of [node.getAttribute('title'), node.getAttribute('aria-label')]) {
            if (value && KNOWN.includes(norm(value)) && !labels.includes(value.trim())) labels.push(value.trim());
          }
        }
        const unreadNode = row.querySelector('[aria-label*="unread" i], [aria-label*="não lida" i], [aria-label*="nao lida" i], [data-testid*="unread" i]');
        const hasStatusIcon = Boolean(row.querySelector('[data-icon^="status-"], [data-icon="msg-check"], [data-icon="msg-dblcheck"]'));
        const direction = hasStatusIcon || /^você\\s*:/i.test(preview) ? 'out' : 'unknown';
        return { name, preview, labels, unread: Boolean(unreadNode), direction };
      }).filter((chat) => chat.name);
    })()`;
  }

  const api = {
    DEFAULT_CRM_URL, CAMPAIGNS, EVENT_TYPES, FOLLOWUP_AFTER_MS, MAX_PREVIEW, MAX_QUEUE, MAX_ATTEMPTS,
    normalizeBrazilPhone, extractPhoneFromText, accountPhone, classifySessionStatus,
    orderAccountsForSelector, connectedAccounts, cleanLabels, mapStatusFromLabels,
    detectCampaign, truncatePreview, buildCrmEvent, eventDedupeKey, shouldSendEvent,
    enqueueEvent, retryDelayMs, applySendResult, shouldEmitFollowup, validateCrmUrl,
    shouldNotifyNewMessage, buildWhatsAppObserverScript, KNOWN_LABELS
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.crmSync = api;
})();
