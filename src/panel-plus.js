'use strict';
// Pacote 0.22.35: caixa única, disparo protegido, busca ampliada,
// recuperação de sessão, vínculo contato salvo <-> CRM, estado da
// integração, áudio transcrito e documentos. Lógica pura, sem
// Electron/DOM, reutilizada no main (require) e no renderer
// (window.panelPlus). Nada aqui envia mensagem, inventa telefone ou
// conhece segredo/CPF: só decide a partir do que foi observado.
(() => {
  const sync = (typeof module !== 'undefined' && module.exports && typeof require === 'function')
    ? require('./crm-sync')
    : (typeof window !== 'undefined' ? window.crmSync : null);

  const cleanText = (value, max = 200) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const stripAccents = (value) => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const digitsOf = (value) => String(value || '').replace(/\D/g, '');
  const normalizePhone = (value) => (sync ? sync.normalizeBrazilPhone(value || '') : null);
  const extractPhone = (value) => (sync ? sync.extractPhoneFromText(value || '') : null);

  // ================= Item 7: recuperação de sessão =================
  // Estados claros por sessão (rótulo curto + detalhe acionável).
  const SESSION_STATE_LABELS = Object.freeze({
    idle: 'Não aberta',
    loading: 'Conectando',
    qr: 'Aguardando QR',
    connected: 'Conectado',
    ready: 'Sessão carregada',
    suspended: 'Suspensa (dados preservados)',
    recovering: 'Recuperando automaticamente',
    exhausted: 'Recuperação esgotada — ação manual',
    restricted: 'Restringido/banido',
    error: 'Erro de conexão'
  });
  function sessionStateLabel(state) {
    return SESSION_STATE_LABELS[String(state || 'idle')] || SESSION_STATE_LABELS.idle;
  }

  const RECOVERY_MAX_ATTEMPTS = 5;
  const RECOVERY_BASE_DELAY_MS = 2000;
  const RECOVERY_MAX_DELAY_MS = 60000;
  // Backoff exponencial com teto: 2s, 4s, 8s, 16s, 32s (tentativas 1..5).
  function recoveryBackoffMs(attempt) {
    const n = Math.max(1, Math.floor(Number(attempt) || 1));
    return Math.min(RECOVERY_BASE_DELAY_MS * (2 ** (n - 1)), RECOVERY_MAX_DELAY_MS);
  }

  // Decide a recuperação de UMA sessão sem derrubar as outras.
  // reason: 'crash' | 'unresponsive' | 'load-failed' | 'blank-pane' | 'memory'
  // Ações: 'none' | 'repaint' | 'reload-view' | 'recreate-view' |
  //        'suspend-inactive' | 'exhausted'
  function decideSessionRecovery(input = {}) {
    const reason = String(input.reason || '');
    const attempts = Math.max(0, Math.floor(Number(input.attempts) || 0));
    const state = String(input.state || '');
    if (state === 'qr') return { action: 'none', delayMs: 0, detail: 'Sessão aguardando QR: recuperação automática não resolve, escaneie com o celular.' };
    if (reason === 'blank-pane') {
      // Painel preto é composição: repintura leve, nunca reload em loop.
      return attempts >= 3
        ? { action: 'exhausted', delayMs: 0, detail: 'Painel continua preto após repinturas. Troque de conversa e volte, ou recupere a sessão manualmente.' }
        : { action: 'repaint', delayMs: recoveryBackoffMs(attempts + 1), detail: 'Painel preto detectado: repintura leve da vista, sem recarregar a conversa.' };
    }
    if (reason === 'memory') {
      const memoryMb = Number(input.memoryMb) || 0;
      const limitMb = Number(input.memoryLimitMb) || 0;
      if (!limitMb || memoryMb <= limitMb) return { action: 'none', delayMs: 0, detail: 'Memória dentro do limite.' };
      if (input.isActive) return { action: 'none', delayMs: 0, detail: 'Sessão ativa acima do limite de memória: não suspender a conversa em uso.' };
      return { action: 'suspend-inactive', delayMs: 0, detail: 'Sessão inativa suspensa para liberar memória; dados e login preservados.' };
    }
    if (!['crash', 'unresponsive', 'load-failed'].includes(reason)) {
      return { action: 'none', delayMs: 0, detail: '' };
    }
    if (attempts >= RECOVERY_MAX_ATTEMPTS) {
      return { action: 'exhausted', delayMs: 0, detail: `Recuperação automática esgotada após ${RECOVERY_MAX_ATTEMPTS} tentativas. Use “Recuperar” no perfil ou confira a conexão.` };
    }
    // Crash do processo exige recriar a vista; travamento/falha de carga
    // recarrega só esta vista. As outras sessões não são tocadas.
    return {
      action: reason === 'crash' ? 'recreate-view' : 'reload-view',
      delayMs: recoveryBackoffMs(attempts + 1),
      attempt: attempts + 1,
      detail: reason === 'crash'
        ? 'Processo da sessão caiu: recriando só esta vista, sem derrubar as outras.'
        : 'Sessão travada/sem resposta: recarregando só esta vista, sem derrubar as outras.'
    };
  }

  // Pressão de memória: escolhe a sessão inativa mais pesada para
  // suspender (uma por vez), nunca a ativa/visível.
  function pickMemorySuspensionCandidate(sessions = [], limitMb = 0, totalMb = 0) {
    const limit = Number(limitMb) || 0;
    if (!limit || (Number(totalMb) || 0) <= limit) return null;
    const candidates = (Array.isArray(sessions) ? sessions : [])
      .filter((s) => s && s.accountId && !s.isActive && Number(s.memoryMb) > 0)
      .sort((a, b) => Number(b.memoryMb) - Number(a.memoryMb));
    return candidates[0] ? String(candidates[0].accountId) : null;
  }

  // ================= Item 8: vínculo contato salvo <-> CRM =================
  // Chave estável da conversa observada: sessão + nome normalizado.
  // Telefone NUNCA entra na chave nem é inventado: o vínculo aponta
  // para a ficha (id/tipo) que o Leonardo confirmou manualmente.
  const MAX_LINKS = 500;
  function linkKey(accountId, chatName) {
    const account = cleanText(accountId, 80);
    const name = stripAccents(chatName).replace(/\s+/g, ' ');
    if (!account || !name) return '';
    return `${account}|${name}`;
  }
  function normalizeLink(raw = {}) {
    const accountId = cleanText(raw.accountId, 80);
    const chatName = cleanText(raw.chatName, 120);
    const fichaId = cleanText(raw.fichaId, 200);
    const tipo = ['lead', 'cliente'].includes(String(raw.tipo || '').toLowerCase())
      ? String(raw.tipo).toLowerCase() : '';
    if (!accountId || !chatName || !fichaId || !tipo || /[\s\u0000-\u001f]/.test(fichaId)) return null;
    return {
      accountId, chatName, fichaId, tipo,
      nome: cleanText(raw.nome, 120),
      status: cleanText(raw.status, 40),
      codigo: cleanText(raw.codigo, 20).toUpperCase(),
      cidade: cleanText(raw.cidade, 80),
      linkedAt: cleanText(raw.linkedAt, 40) || new Date().toISOString()
    };
  }
  function upsertLink(links, raw) {
    const link = normalizeLink(raw);
    const list = (Array.isArray(links) ? links : []).map(normalizeLink).filter(Boolean);
    if (!link) return { ok: false, reason: 'invalid_link', links: list };
    const key = linkKey(link.accountId, link.chatName);
    const next = list.filter((item) => linkKey(item.accountId, item.chatName) !== key);
    next.push(link);
    return { ok: true, link, links: next.slice(-MAX_LINKS) };
  }
  function findLink(links, accountId, chatName) {
    const key = linkKey(accountId, chatName);
    if (!key) return null;
    return (Array.isArray(links) ? links : []).map(normalizeLink).filter(Boolean)
      .find((item) => linkKey(item.accountId, item.chatName) === key) || null;
  }
  function removeLink(links, accountId, chatName) {
    const key = linkKey(accountId, chatName);
    const list = (Array.isArray(links) ? links : []).map(normalizeLink).filter(Boolean);
    const next = list.filter((item) => linkKey(item.accountId, item.chatName) !== key);
    return { ok: next.length !== list.length, links: next };
  }

  // ================= Item 2-prep: estado da integração CRM =================
  function crmConnectionState(status = {}, lastResult = null) {
    const last = lastResult || status.lastResult || null;
    if (!status.hasSecret) {
      return {
        kind: 'no-secret', ready: false,
        title: 'Segredo do CRM não configurado',
        guidance: [
          'Na Vercel, projeto crm-recuperacao: Settings → Environment Variables → PAINEL_SYNC_SECRET (Production) com um segredo de 32+ caracteres e redeploy.',
          'Aqui no painel: Configurações → Integração CRM, cole o MESMO segredo, marque “Ativar sincronização com o CRM”, salve e clique em “Testar conexão”.',
          'O segredo fica cifrado pelo cofre do sistema; nunca envie o segredo pelo chat.'
        ]
      };
    }
    if (!status.enabled) {
      return {
        kind: 'disabled', ready: false,
        title: 'Integração CRM desligada',
        guidance: ['O segredo já está salvo. Ative “Ativar sincronização com o CRM” em Configurações → Integração CRM, salve e teste a conexão.']
      };
    }
    if (last && last.ok === false && (last.status === 401 || last.status === 403 || last.reason === 'unauthorized' || last.reason === 'http_401')) {
      return {
        kind: 'unauthorized', ready: false,
        title: 'O CRM recusou o segredo (401)',
        guidance: [
          'Confira se o segredo colado aqui é exatamente o mesmo de PAINEL_SYNC_SECRET na Vercel (Production).',
          'Depois de trocar a variável na Vercel, faça redeploy e clique em “Testar conexão” de novo.'
        ]
      };
    }
    if (last && last.ok === false) {
      return {
        kind: 'error', ready: false,
        title: 'Última tentativa de conexão falhou',
        guidance: ['Confira a conexão e a URL em Configurações → Integração CRM e clique em “Testar conexão”.']
      };
    }
    return {
      kind: 'ready', ready: true,
      title: last?.ok ? 'Integração CRM conectada' : 'Integração CRM ativa',
      guidance: last?.ok ? [] : ['Clique em “Testar conexão” para confirmar o segredo com o CRM.']
    };
  }

  // ================= Itens 1 e 11: caixa única + busca =================
  const CAMPAIGN_CODES = Object.freeze(['SM1', 'OF1', 'LEAD1', 'SITE1', 'RMKT1', 'NT1']);
  function detectCampaignCode(labels, preview) {
    for (const label of Array.isArray(labels) ? labels : []) {
      const upper = cleanText(label, 60).toUpperCase();
      if (CAMPAIGN_CODES.includes(upper)) return upper;
    }
    const match = String(preview || '').match(/\b(SM1|OF1|LEAD1|SITE1|RMKT1|NT1)\b/i);
    return match ? match[1].toUpperCase() : '';
  }
  function statusFromLabels(labels) {
    return sync ? sync.mapStatusFromLabels(labels || []) : '';
  }

  // Enriquece um chat observado com o que já se sabe localmente:
  // etiqueta de status/campanha e vínculo manual com a ficha do CRM.
  // Sem vínculo/etiqueta, status/cidade ficam vazios (nada inventado).
  function enrichChat(session, chat, links) {
    const name = cleanText(chat?.name, 120);
    if (!name) return null;
    const labels = (Array.isArray(chat?.labels) ? chat.labels : [])
      .map((label) => cleanText(label, 60)).filter(Boolean).slice(0, 12);
    const preview = cleanText(chat?.preview, 240);
    const phone = extractPhone(name) || '';
    const link = phone ? null : findLink(links, session.accountId, name);
    const status = statusFromLabels(labels) || cleanText(link?.status, 40);
    const codigo = detectCampaignCode(labels, preview) || cleanText(link?.codigo, 20).toUpperCase();
    const isLeadNovo = Boolean(codigo) || labels.some((label) => stripAccents(label) === 'cliente trafego pago');
    return {
      accountId: String(session.accountId || ''),
      accountLabel: cleanText(session.accountLabel, 80),
      sessionState: cleanText(session.sessionState, 30),
      name, preview, labels,
      unread: Boolean(chat?.unread),
      unreadCount: Math.max(0, Math.floor(Number(chat?.unreadCount) || (chat?.unread ? 1 : 0))),
      phone,
      linked: Boolean(link),
      fichaId: link?.fichaId || '',
      tipo: link?.tipo || '',
      crmNome: cleanText(link?.nome, 120),
      cidade: cleanText(link?.cidade, 80),
      status, codigo, isLeadNovo,
      // Item 3: etiquetas que faltam para lead de anúncio (aplicar no WhatsApp/CRM).
      missingLabels: codigo ? ['Cliente Tráfego pago', codigo, 'Atendimento'].filter((l) => !labels.some((h) => stripAccents(h) === stripAccents(l))) : []
    };
  }

  // Prioridade da caixa única: não lida em negociação > não lida lead
  // novo (campanha/tráfego) > não lida > negociação > lead novo > resto.
  function inboxPriority(item) {
    let score = 0;
    if (item.unread) score += 100;
    if (item.status === 'Em Negociação') score += 40;
    else if (item.status === 'Em Atendimento') score += 20;
    if (item.isLeadNovo) score += 30;
    if (item.linked) score += 5;
    score += Math.min(10, item.unreadCount || 0);
    return score;
  }
  function priorityLabel(item) {
    if (item.unread && item.status === 'Em Negociação') return 'Negociação aguardando';
    if (item.unread && item.isLeadNovo) return 'Lead novo';
    if (item.unread) return 'Não lida';
    if (item.status === 'Em Negociação') return 'Em negociação';
    if (item.isLeadNovo) return 'Lead de campanha';
    return '';
  }

  const MAX_INBOX_ITEMS = 300;
  function buildUnifiedInbox(sessions, options = {}) {
    const links = Array.isArray(options.links) ? options.links : [];
    const items = [];
    for (const session of Array.isArray(sessions) ? sessions : []) {
      const chats = Array.isArray(session?.chats) ? session.chats.slice(0, 120) : [];
      chats.forEach((chat, index) => {
        const item = enrichChat(session, chat, links);
        if (item) items.push({ ...item, order: index, priority: inboxPriority(item), priorityLabel: priorityLabel(item) });
      });
    }
    const filtered = filterInboxItems(items, options);
    return filtered
      .sort((a, b) => (b.priority - a.priority) || (a.order - b.order) || a.name.localeCompare(b.name, 'pt-BR'))
      .slice(0, MAX_INBOX_ITEMS)
      .map(({ order, ...rest }) => rest);
  }
  function filterInboxItems(items, options = {}) {
    const accountId = cleanText(options.accountId, 80);
    const status = cleanText(options.status, 40);
    const onlyUnread = options.onlyUnread === true;
    return (Array.isArray(items) ? items : []).filter((item) => {
      if (accountId && item.accountId !== accountId) return false;
      if (status && item.status !== status) return false;
      if (onlyUnread && !item.unread) return false;
      return true;
    });
  }

  // Busca em todas as conversas: nome, telefone, cidade, campanha,
  // status, etiqueta e palavra do preview — só dado observado/vinculado.
  function searchAllConversations(sessions, query, options = {}) {
    const q = stripAccents(query);
    const qDigits = digitsOf(query);
    const links = Array.isArray(options.links) ? options.links : [];
    const limit = Math.min(Math.max(Number(options.limit) || 80, 1), 120);
    const results = [];
    for (const session of Array.isArray(sessions) ? sessions : []) {
      const chats = Array.isArray(session?.chats) ? session.chats.slice(0, 120) : [];
      chats.forEach((chat, index) => {
        const item = enrichChat(session, chat, links);
        if (!item) return;
        let score = 0;
        let matchedBy = '';
        if (!q) { score = 1; matchedBy = 'listagem'; }
        else {
          const nameNorm = stripAccents(item.name);
          const crmNorm = stripAccents(item.crmNome);
          if (nameNorm === q || crmNorm === q) { score = 100; matchedBy = 'nome'; }
          else if (qDigits.length >= 4 && digitsOf(item.phone || item.name).includes(qDigits)) { score = 90; matchedBy = 'telefone'; }
          else if (nameNorm.startsWith(q) || crmNorm.startsWith(q)) { score = 80; matchedBy = 'nome'; }
          else if (nameNorm.includes(q) || crmNorm.includes(q)) { score = 65; matchedBy = 'nome'; }
          else if (item.codigo && stripAccents(item.codigo) === q) { score = 60; matchedBy = 'campanha'; }
          else if (item.status && stripAccents(item.status).includes(q)) { score = 55; matchedBy = 'status'; }
          else if (item.cidade && stripAccents(item.cidade).includes(q)) { score = 50; matchedBy = 'cidade'; }
          else if (item.labels.some((label) => stripAccents(label).includes(q))) { score = 45; matchedBy = 'etiqueta'; }
          else if (stripAccents(item.preview).includes(q)) { score = 35; matchedBy = 'mensagem'; }
        }
        if (!score) return;
        if (item.unread) score += 5;
        results.push({ ...item, matchedBy, score, order: index, priority: inboxPriority(item), priorityLabel: priorityLabel(item) });
      });
    }
    return filterInboxItems(results, options)
      .sort((a, b) => (b.score - a.score) || (b.priority - a.priority) || (a.order - b.order))
      .slice(0, limit)
      .map(({ order, score, ...rest }) => rest);
  }

  // ================= Item 10: disparo protegido =================
  // Papel conhecido de cada número da operação. Número fora da lista é
  // 'desconhecido' e exige confirmação reforçada antes de qualquer lote.
  const NUMBER_ROLES = Object.freeze({
    '5511934152666': { role: 'principal', label: '2666 principal (tráfego pago)', bulkAllowed: false, reason: 'O 2666 é o número principal de clientes/tráfego pago e não pode ser usado em disparo em massa.' },
    '5511926923328': { role: 'banido', label: '3328 banido', bulkAllowed: false, reason: 'O 3328 está banido: não usar para disparo nem atendimento.' },
    '5511934319676': { role: 'restringido', label: '9676 restringido', bulkAllowed: false, reason: 'O 9676 restringiu: não forçar disparo nesse número.' },
    '558591833692': { role: 'pessoal', label: '3692 pessoal', bulkAllowed: false, reason: 'O 3692 é o número pessoal: não usar para disparo a clientes.' },
    '5511942876740': { role: 'disparo', label: '6740 disparo/atendimento', bulkAllowed: true, reason: '' }
  });
  function classifyNumberRole(phone) {
    const normalized = normalizePhone(phone || '') || digitsOf(phone);
    const known = NUMBER_ROLES[normalized];
    if (known) return { phone: normalized, ...known };
    return { phone: normalized, role: 'desconhecido', label: 'Número não classificado', bulkAllowed: false, reason: 'Número fora da lista conhecida da operação: classifique a sessão antes de disparar.' };
  }

  const BATCH_MIN_SPACING_SECONDS = 60;
  const BATCH_DEFAULT_SPACING_SECONDS = 90;
  const BATCH_MAX_RECIPIENTS = 200;
  function cleanSpacingSeconds(value) {
    const n = Math.floor(Number(value));
    if (!Number.isFinite(n) || n <= 0) return BATCH_DEFAULT_SPACING_SECONDS;
    return Math.min(3600, Math.max(BATCH_MIN_SPACING_SECONDS, n));
  }
  function parseRecipients(text) {
    const seen = new Set();
    const recipients = [];
    const invalid = [];
    for (const rawLine of String(text || '').split(/[\n;,]+/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const phone = extractPhone(line) || normalizePhone(line.replace(/[^\d+]/g, ''));
      const name = cleanText(line.replace(/\+?[\d\s().-]{8,}/g, ''), 80);
      if (!phone) { invalid.push(cleanText(line, 80)); continue; }
      if (seen.has(phone)) continue;
      seen.add(phone);
      recipients.push({ phone, name });
      if (recipients.length >= BATCH_MAX_RECIPIENTS) break;
    }
    return { recipients, invalid: invalid.slice(0, 50) };
  }
  function normalizeDoNotContact(list) {
    const out = [];
    const seen = new Set();
    for (const raw of Array.isArray(list) ? list : []) {
      const phone = normalizePhone(raw) || extractPhone(raw);
      if (!phone || seen.has(phone)) continue;
      seen.add(phone);
      out.push(phone);
      if (out.length >= 1000) break;
    }
    return out;
  }

  // Avalia um lote ANTES de qualquer abertura de conversa. Bloqueia:
  // número principal/banido/restringido/pessoal/desconhecido, sessão
  // não conectada, lote sem confirmação. Exclui não-contatar e inválidos.
  function evaluateBatch(input = {}) {
    const role = classifyNumberRole(input.sessionPhone || '');
    const sessionKind = cleanText(input.sessionKind, 30);
    const spacingSeconds = cleanSpacingSeconds(input.spacingSeconds);
    const parsed = Array.isArray(input.recipients)
      ? { recipients: input.recipients, invalid: [] }
      : parseRecipients(input.recipientsText || '');
    const doNotContact = new Set(normalizeDoNotContact(input.doNotContact));
    const allowed = [];
    const excluded = [];
    for (const recipient of parsed.recipients) {
      const phone = normalizePhone(recipient?.phone || '') || '';
      if (!phone) { excluded.push({ phone: cleanText(recipient?.phone, 30), name: cleanText(recipient?.name, 80), reason: 'telefone_invalido' }); continue; }
      if (doNotContact.has(phone)) { excluded.push({ phone, name: cleanText(recipient?.name, 80), reason: 'nao_contatar' }); continue; }
      allowed.push({ phone, name: cleanText(recipient?.name, 80) });
    }
    const blocks = [];
    if (!role.bulkAllowed) blocks.push({ code: `numero_${role.role}`, message: role.reason });
    if (sessionKind && sessionKind !== 'connected') {
      blocks.push({ code: 'sessao_nao_conectada', message: 'A sessão escolhida não está conectada (QR, restringida, suspensa ou com erro). Conecte antes de disparar.' });
    }
    if (!allowed.length) blocks.push({ code: 'sem_destinatarios', message: 'Nenhum destinatário válido fora da lista de não contatar.' });
    if (input.confirmed !== true) blocks.push({ code: 'sem_confirmacao', message: 'Confira a lista, o número de envio e o espaçamento e confirme o lote antes de começar.' });
    return {
      ok: blocks.length === 0,
      role, spacingSeconds, allowed, excluded,
      invalid: parsed.invalid,
      blocks,
      estimatedMinutes: allowed.length ? Math.ceil(((allowed.length - 1) * spacingSeconds) / 60) : 0
    };
  }
  // Agenda do lote: um destinatário por vez, espaçamento mínimo entre
  // aberturas. O painel abre/prepara; o envio é sempre manual.
  function planBatchSchedule(allowed, spacingSeconds, startAt = Date.now()) {
    const spacing = cleanSpacingSeconds(spacingSeconds) * 1000;
    const start = Number.isFinite(Number(startAt)) && startAt !== null && startAt !== undefined ? Number(startAt) : Date.now();
    return (Array.isArray(allowed) ? allowed : []).map((recipient, index) => ({
      phone: recipient.phone, name: cleanText(recipient.name, 80),
      openAt: start + index * spacing, position: index + 1
    }));
  }
  const BATCH_EXCLUSION_LABELS = Object.freeze({
    nao_contatar: 'na lista de não contatar',
    telefone_invalido: 'telefone inválido'
  });

  // ================= Item 2 (áudio): transcrição e resumo =================
  // Sem serviço externo configurado, o painel NÃO inventa transcrição:
  // aceita a transcrição colada/importada, gera resumo extrativo local
  // (frases do próprio texto) e salva como nota no CRM da ficha certa.
  const MAX_TRANSCRIPT = 8000;
  function cleanTranscript(value) {
    return String(value ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim().slice(0, MAX_TRANSCRIPT);
  }
  function splitSentences(text) {
    return cleanTranscript(text)
      .split(/(?<=[.!?…])\s+|\n+/)
      .map((sentence) => sentence.trim())
      .filter((sentence) => sentence.length >= 3);
  }
  const SUMMARY_KEYWORDS = ['quero', 'preciso', 'plano', 'valor', 'preço', 'preco', 'cidade', 'idade', 'anos', 'cnpj', 'mei', 'família', 'familia', 'filho', 'filha', 'esposa', 'marido', 'hospital', 'rede', 'carência', 'carencia', 'documento', 'boleto', 'pagar', 'fechar', 'contratar', 'amanhã', 'amanha', 'hoje', 'retorno', 'ligar', 'whatsapp'];
  // Resumo extrativo honesto: escolhe as frases com mais sinais do
  // atendimento, na ordem original. Não reescreve nem completa lacuna.
  function summarizeTranscript(transcript, options = {}) {
    const sentences = splitSentences(transcript);
    if (!sentences.length) return { ok: false, reason: 'transcript_required', summary: '', points: [] };
    const maxPoints = Math.min(Math.max(Number(options.maxPoints) || 3, 1), 5);
    const scored = sentences.map((sentence, index) => {
      const norm = stripAccents(sentence);
      const hits = SUMMARY_KEYWORDS.filter((word) => norm.includes(stripAccents(word))).length;
      return { sentence, index, score: hits * 10 + Math.min(10, sentence.length / 20) };
    });
    const chosen = [...scored].sort((a, b) => (b.score - a.score) || (a.index - b.index))
      .slice(0, maxPoints)
      .sort((a, b) => a.index - b.index)
      .map((item) => item.sentence);
    return { ok: true, summary: chosen.join(' '), points: chosen, sentenceCount: sentences.length };
  }
  function buildTranscriptionNote(input = {}) {
    const transcript = cleanTranscript(input.transcript);
    if (transcript.length < 3) return { ok: false, reason: 'transcript_required' };
    const summarized = summarizeTranscript(transcript);
    const source = input.source === 'servico' ? 'serviço de transcrição' : 'transcrição colada/importada';
    const confirmed = input.confirmed === true;
    const lines = [
      `Áudio do cliente (${source}${confirmed ? ', conferida' : ', NÃO conferida — conferir antes de decidir'}).`,
      `Ponto principal: ${summarized.summary}`,
      `Transcrição: ${transcript}`
    ];
    return { ok: true, texto: lines.join('\n').slice(0, 2000), summary: summarized.summary, points: summarized.points, confirmed };
  }
  function transcriptionProviderState(config = {}) {
    if (config && config.configured === true) {
      return { configured: true, title: 'Serviço de transcrição configurado', guidance: [] };
    }
    return {
      configured: false,
      title: 'Transcrição automática não configurada',
      guidance: [
        'Nenhum serviço/chave de transcrição foi configurado neste painel, então o áudio não é transcrito automaticamente.',
        'Cole a transcrição (ex.: a do próprio WhatsApp ou de outro app) no campo da ficha: o painel resume e salva no histórico do CRM.',
        'Para automatizar, é preciso contratar/configurar um serviço de transcrição e cadastrar a chave fora do chat, nas configurações do serviço.'
      ]
    };
  }

  // ================= Item 3 (documentos): checklist e legibilidade =================
  const DOCUMENT_CHECKLISTS = Object.freeze({
    pf: Object.freeze([
      { id: 'rg-cpf-titular', label: 'RG/CPF do titular', required: true },
      { id: 'comprovante-residencia', label: 'Comprovante de residência', required: true },
      { id: 'certidao-dependentes', label: 'Certidão de nascimento/casamento dos dependentes', required: false },
      { id: 'rg-cpf-dependentes', label: 'RG/CPF dos dependentes', required: false },
      { id: 'carteirinha-atual', label: 'Carteirinha/boleto do plano atual (se tiver)', required: false },
      { id: 'contato', label: 'Telefone e e-mail conferidos', required: true }
    ]),
    pj: Object.freeze([
      { id: 'cartao-cnpj', label: 'Cartão CNPJ (ou CAEPF)', required: true },
      { id: 'rg-cpf-titular', label: 'RG/CPF do titular/responsável', required: true },
      { id: 'comprovante-residencia', label: 'Comprovante de residência', required: true },
      { id: 'certidao-dependentes', label: 'Certidão de nascimento/casamento dos dependentes', required: false },
      { id: 'carteirinha-atual', label: 'Carteirinha/boleto do plano atual (se tiver)', required: false },
      { id: 'email-portal-empresa', label: 'E-mail correto p/ Portal Empresa conferido', required: true }
    ])
  });
  function documentChecklist(kind, receivedIds = []) {
    const items = DOCUMENT_CHECKLISTS[String(kind || 'pf').toLowerCase()] || DOCUMENT_CHECKLISTS.pf;
    const received = new Set((Array.isArray(receivedIds) ? receivedIds : []).map((id) => cleanText(id, 60)));
    const rows = items.map((item) => ({ ...item, received: received.has(item.id) }));
    const missingRequired = rows.filter((item) => item.required && !item.received);
    return {
      kind: String(kind || 'pf').toLowerCase() === 'pj' ? 'pj' : 'pf',
      items: rows,
      receivedCount: rows.filter((item) => item.received).length,
      total: rows.length,
      missingRequired: missingRequired.map((item) => item.label),
      complete: missingRequired.length === 0
    };
  }
  // Legibilidade estimada por metadados/amostragem local da imagem.
  // É triagem, não garantia: 'duvidosa' pede conferência humana e o
  // painel nunca afirma que a operadora vai aceitar o documento.
  function assessLegibility(input = {}) {
    const width = Number(input.width) || 0;
    const height = Number(input.height) || 0;
    const sizeBytes = Number(input.sizeBytes) || 0;
    const meanBrightness = Number(input.meanBrightness);
    const contrast = Number(input.contrast);
    const reasons = [];
    let score = 100;
    const longest = Math.max(width, height);
    if (!longest) { score -= 60; reasons.push('não foi possível ler as dimensões da imagem'); }
    else if (longest < 800) { score -= 45; reasons.push(`imagem pequena (${width}×${height}): texto pode ficar ilegível`); }
    else if (longest < 1200) { score -= 20; reasons.push(`resolução baixa (${width}×${height})`); }
    if (sizeBytes && sizeBytes < 30 * 1024) { score -= 20; reasons.push('arquivo muito leve, possível compressão forte'); }
    if (Number.isFinite(meanBrightness)) {
      if (meanBrightness < 45) { score -= 30; reasons.push('foto muito escura'); }
      else if (meanBrightness > 235) { score -= 25; reasons.push('foto estourada/reflexo provável'); }
    }
    if (Number.isFinite(contrast)) {
      if (contrast < 18) { score -= 30; reasons.push('contraste baixo: texto apagado ou borrado'); }
      else if (contrast < 32) { score -= 15; reasons.push('contraste fraco'); }
    }
    score = Math.max(0, Math.min(100, score));
    const verdict = score >= 75 ? 'legivel' : score >= 45 ? 'duvidosa' : 'ilegivel';
    return {
      verdict, score, reasons,
      label: verdict === 'legivel' ? 'Parece legível' : verdict === 'duvidosa' ? 'Legibilidade duvidosa — conferir' : 'Provavelmente ilegível — pedir reenvio',
      confirmed: false
    };
  }
  const DOCUMENT_EXTENSIONS = Object.freeze(['jpg', 'jpeg', 'png', 'webp', 'pdf']);
  const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
  function validateDocumentFile(input = {}) {
    const name = cleanText(input.name, 160);
    const ext = (name.split('.').pop() || '').toLowerCase();
    const sizeBytes = Number(input.sizeBytes) || 0;
    if (!name || !DOCUMENT_EXTENSIONS.includes(ext)) return { ok: false, reason: 'invalid_document_type' };
    if (!sizeBytes || sizeBytes > MAX_DOCUMENT_BYTES) return { ok: false, reason: 'document_too_large' };
    return { ok: true, name, ext, sizeBytes };
  }
  function buildDocumentNote(input = {}) {
    const checklist = documentChecklist(input.kind, input.receivedIds);
    const legibility = input.legibility && typeof input.legibility === 'object' ? input.legibility : null;
    const lines = [
      `Documentos (${checklist.kind.toUpperCase()}): ${checklist.receivedCount}/${checklist.total} recebidos.`,
      checklist.missingRequired.length
        ? `Faltando obrigatório: ${checklist.missingRequired.join('; ')}.`
        : 'Checklist obrigatório completo.'
    ];
    if (input.fileName) lines.push(`Arquivo guardado na ficha: ${cleanText(input.fileName, 160)}.`);
    if (legibility) {
      lines.push(`Legibilidade estimada: ${legibility.label} (nota ${legibility.score}/100${legibility.reasons?.length ? `; ${legibility.reasons.join('; ')}` : ''}). Conferência humana pendente — operadora pode pedir reenvio.`);
    }
    return { ok: true, texto: lines.join('\n').slice(0, 2000), checklist };
  }

  const api = {
    SESSION_STATE_LABELS, sessionStateLabel, RECOVERY_MAX_ATTEMPTS,
    recoveryBackoffMs, decideSessionRecovery, pickMemorySuspensionCandidate,
    MAX_LINKS, linkKey, normalizeLink, upsertLink, findLink, removeLink,
    crmConnectionState,
    CAMPAIGN_CODES, detectCampaignCode, enrichChat, inboxPriority, priorityLabel,
    buildUnifiedInbox, filterInboxItems, searchAllConversations, MAX_INBOX_ITEMS,
    NUMBER_ROLES, classifyNumberRole, BATCH_MIN_SPACING_SECONDS,
    BATCH_DEFAULT_SPACING_SECONDS, BATCH_MAX_RECIPIENTS, cleanSpacingSeconds,
    parseRecipients, normalizeDoNotContact, evaluateBatch, planBatchSchedule,
    BATCH_EXCLUSION_LABELS,
    MAX_TRANSCRIPT, cleanTranscript, splitSentences, summarizeTranscript,
    buildTranscriptionNote, transcriptionProviderState,
    DOCUMENT_CHECKLISTS, documentChecklist, assessLegibility,
    DOCUMENT_EXTENSIONS, MAX_DOCUMENT_BYTES, validateDocumentFile, buildDocumentNote
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.panelPlus = api;
})();
