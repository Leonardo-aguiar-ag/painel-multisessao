'use strict';
// Itens 2,3,5,6,9,10 (0.22.38): lógica pura, sem Electron/DOM.
// 2 alerta lead anúncio · 3 etiqueta campanha · 5 diagnóstico gravação
// 6 caixa única sem travar · 9 aviso queda WhatsApp · 10 backup conversas
(() => {
  const CAMPAIGN_CODES = Object.freeze(['SM1', 'OF1', 'LEAD1', 'SITE1', 'RMKT1', 'NT1']);
  const clean = (v, max = 240) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const strip = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

  function detectCampaign(labels, preview) {
    for (const label of Array.isArray(labels) ? labels : []) {
      const upper = clean(label, 60).toUpperCase();
      if (CAMPAIGN_CODES.includes(upper)) return upper;
    }
    const match = String(preview || '').match(/\b(SM1|OF1|LEAD1|SITE1|RMKT1|NT1)\b/i);
    return match ? match[1].toUpperCase() : '';
  }

  // Item 3: etiquetas que um lead de anúncio deve ter. Só sugere/aplica
  // o que falta; sem código visível não inventa campanha.
  function desiredLabels(existing, preview) {
    const have = (Array.isArray(existing) ? existing : []).map((l) => clean(l, 60)).filter(Boolean);
    const campaign = detectCampaign(have, preview);
    if (!campaign) return { campaign: '', desired: have, missing: [] };
    const desired = [...have];
    for (const label of ['Cliente Tráfego pago', campaign, 'Atendimento']) {
      if (!desired.some((l) => strip(l) === strip(label))) desired.push(label);
    }
    const missing = desired.filter((l) => !have.some((h) => strip(h) === strip(l)));
    return { campaign, desired, missing };
  }

  // Item 2: classifica alerta. Lead de anúncio = código na 1ª mensagem
  // ou etiqueta Cliente Tráfego pago/campanha. Prioridade alta fura o
  // throttle genérico (quem chama decide), mas dedupe continua valendo.
  function classifyLeadAlert(input = {}) {
    const contact = clean(input.contact, 100) || 'Conversa WhatsApp';
    const message = clean(input.message, 240);
    const labels = Array.isArray(input.labels) ? input.labels : [];
    const campaign = detectCampaign(labels, message);
    const isLead = Boolean(campaign) || labels.some((l) => strip(l) === 'cliente trafego pago');
    return {
      isLead, campaign,
      priority: isLead ? 'high' : 'normal',
      title: isLead ? `Lead novo${campaign ? ` ${campaign}` : ''} · ${contact}` : `${contact} · nova mensagem`,
      body: message || 'Nova mensagem recebida',
      fingerprint: `${clean(input.accountId, 80)}|${strip(contact)}|${strip(message)}|${campaign}`
    };
  }

  // Item 6: coleta sessões em paralelo com timeout por sessão e teto de
  // concorrência. Sessão travada vira "skipped", nunca trava a caixa única.
  async function collectWithTimeout(items, worker, options = {}) {
    const list = Array.isArray(items) ? items : [];
    const timeoutMs = Math.max(100, Number(options.timeoutMs) || 2500);
    const concurrency = Math.max(1, Math.min(8, Number(options.concurrency) || 4));
    const results = new Array(list.length).fill(null);
    const skipped = [];
    let cursor = 0;
    async function runOne(index) {
      let timer;
      try {
        results[index] = await Promise.race([
          Promise.resolve().then(() => worker(list[index], index)),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeoutMs); })
        ]);
      } catch (error) {
        skipped.push({ item: list[index], reason: error?.message === 'timeout' ? 'timeout' : 'error' });
      } finally { clearTimeout(timer); }
    }
    async function lane() { while (cursor < list.length) { const i = cursor++; await runOne(i); } }
    await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, lane));
    return { results: results.filter((r) => r !== null && r !== undefined), skipped };
  }

  // Item 9: só alerta na TRANSIÇÃO conectado -> caiu (QR/erro/restrito),
  // uma vez por janela de dedupe. Estado igual ou recuperação não alerta.
  const DOWN_STATES = Object.freeze(['qr', 'error', 'restricted', 'exhausted']);
  function sessionDropAlert(input = {}) {
    const prev = String(input.previousState || '');
    const next = String(input.state || '');
    if (!DOWN_STATES.includes(next)) return null;
    if (!['connected', 'ready'].includes(prev)) return null;
    const now = Number(input.now) || Date.now();
    const last = Number(input.lastAlertAt) || 0;
    if (now - last < (Number(input.dedupeMs) || 10 * 60 * 1000)) return null;
    const label = clean(input.accountLabel, 80) || 'WhatsApp';
    const detail = next === 'qr' ? 'caiu para QR/pareamento — reconecte pelo celular'
      : next === 'restricted' ? 'foi restringido/banido — não force reconexão'
      : 'desconectou — confira a sessão';
    return { title: `WhatsApp caiu · ${label}`, body: `${label} ${detail}.`, state: next, at: now };
  }

  // Item 5: diagnóstico honesto da gravação (o teste real é no Windows
  // do Leonardo; aqui só diz o que a máquina suporta).
  function recordingDiagnostics(input = {}) {
    const checks = [
      { id: 'platform', label: 'Sistema', ok: input.platform === 'win32', detail: input.platform === 'win32' ? 'Windows: loopback do sistema disponível' : `Plataforma ${clean(input.platform, 30) || 'desconhecida'}: loopback pode não existir` },
      { id: 'recorder', label: 'Gravador (MediaRecorder)', ok: Boolean(input.hasMediaRecorder), detail: input.hasMediaRecorder ? 'Disponível' : 'Indisponível neste ambiente' },
      { id: 'mime', label: 'Formato de áudio', ok: Boolean(input.mime), detail: input.mime ? clean(input.mime, 60) : 'Nenhum formato suportado detectado' },
      { id: 'mic', label: 'Microfone', ok: input.micPermission === 'granted', detail: input.micPermission === 'granted' ? 'Permitido' : 'Confira a permissão de microfone do Windows' }
    ];
    return { checks, ready: checks.every((c) => c.ok), manualTest: 'No Windows: abra uma chamada, clique Gravar chamada, fale 10s, pare e ouça em Gravações.' };
  }

  // Item 10: snapshot local das conversas observadas (nome/preview/
  // etiquetas/não lidas por sessão). Não é o histórico completo do
  // WhatsApp — é o registro do que o painel viu, para não perder o fio.
  function buildConversationBackup(sessions, now = new Date()) {
    const at = now instanceof Date ? now : new Date(now);
    const cleanSessions = (Array.isArray(sessions) ? sessions : []).map((s) => ({
      accountId: clean(s?.accountId, 80), accountLabel: clean(s?.accountLabel, 80),
      chats: (Array.isArray(s?.chats) ? s.chats : []).slice(0, 500).map((c) => ({
        name: clean(c?.name, 120), preview: clean(c?.preview, 240),
        labels: (Array.isArray(c?.labels) ? c.labels : []).map((l) => clean(l, 60)).filter(Boolean).slice(0, 12),
        unread: Boolean(c?.unread),
        campaign: detectCampaign(c?.labels, c?.preview)
      })).filter((c) => c.name)
    })).filter((s) => s.accountId || s.accountLabel);
    const totalChats = cleanSessions.reduce((acc, s) => acc + s.chats.length, 0);
    return {
      format: 'painel-conversas-backup', version: 1,
      createdAt: Number.isNaN(at.getTime()) ? new Date().toISOString() : at.toISOString(),
      totalChats, sessions: cleanSessions
    };
  }
  function conversationBackupFilename(now = new Date()) {
    const at = now instanceof Date ? now : new Date(now);
    const iso = Number.isNaN(at.getTime()) ? new Date().toISOString() : at.toISOString();
    return `conversas-${iso.slice(0, 10)}.json`;
  }
  // Retenção: mantém os N mais recentes (nome ordenável por data).
  function pruneBackupFiles(names, keep = 30) {
    const sorted = (Array.isArray(names) ? names : [])
      .filter((n) => /^conversas-\d{4}-\d{2}-\d{2}\.json$/.test(String(n))).sort();
    return sorted.slice(0, Math.max(0, sorted.length - Math.max(1, keep)));
  }

  const api = {
    CAMPAIGN_CODES, detectCampaign, desiredLabels, classifyLeadAlert,
    collectWithTimeout, sessionDropAlert, DOWN_STATES,
    recordingDiagnostics, buildConversationBackup, conversationBackupFilename, pruneBackupFiles
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.panelItems = api;
})();
