'use strict';
// Aba CRM do painel (0.22.34): lógica pura, sem Electron/DOM, testável e
// reutilizada no main (require) e no renderer (window.crmPanel).
// Contrato fixo com o CRM: POST /api/painel-crm, header x-painel-secret
// (o segredo só existe no main; nada aqui conhece segredo/CPF/e-mail).
// Telefone só é casado quando legível — contato salvo não vira número.
(() => {
  const sync = (typeof module !== 'undefined' && module.exports && typeof require === 'function')
    ? require('./crm-sync')
    : (typeof window !== 'undefined' ? window.crmSync : null);

  const DEFAULT_PANEL_API_URL = 'https://crm-recuperacao.vercel.app/api/painel-crm';
  const ACTIONS = Object.freeze(['buscar', 'ficha', 'status', 'nota', 'tarefa', 'criar']);
  const STATUSES = Object.freeze(['Em Atendimento', 'Em Negociação', 'Perfil Inválido', 'Convertido']);
  const CAMPAIGNS = Object.freeze(['SM1', 'OF1', 'LEAD1', 'SITE1', 'RMKT1', 'NT1']);
  const TIPOS = Object.freeze(['lead', 'cliente']);
  const MAX_RESULTS = 50;
  const MAX_HISTORY = 50;

  const cleanText = (value, max = 200) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const cleanMultiline = (value, max = 2000) => String(value ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);

  function normalizePhone(value) {
    return sync ? sync.normalizeBrazilPhone(value || '') : null;
  }
  function extractPhone(value) {
    return sync ? sync.extractPhoneFromText(value || '') : null;
  }

  // A URL configurada é a do endpoint de eventos (.../api/meta-alerts?...);
  // a aba CRM usa /api/painel-crm na MESMA origem. URL inválida/não-HTTPS
  // cai no padrão — nunca monta endpoint a partir de origem insegura.
  function derivePanelApiUrl(configUrl) {
    try {
      const url = new URL(String(configUrl || '').trim());
      if (url.protocol !== 'https:' || url.username || url.password) return DEFAULT_PANEL_API_URL;
      return `${url.origin}/api/painel-crm`;
    } catch { return DEFAULT_PANEL_API_URL; }
  }

  function cleanId(value) {
    if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
    const id = String(value ?? '').trim();
    if (!id || id.length > 200 || /[\s\u0000-\u001f]/.test(id)) return '';
    return id;
  }
  function cleanTipo(value) {
    const tipo = String(value || '').trim().toLowerCase();
    return TIPOS.includes(tipo) ? tipo : '';
  }
  function cleanCampaign(value) {
    const campaign = String(value || '').trim().toUpperCase();
    if (!campaign) return '';
    return CAMPAIGNS.includes(campaign) ? campaign : null; // null = inválida
  }

  const fail = (reason) => ({ ok: false, reason });
  const pass = (payload) => ({ ok: true, payload });

  function buildBuscarPayload(input = {}) {
    const q = cleanText(input.q ?? input.query ?? '', 120);
    const digits = q.replace(/\D/g, '');
    if (q.length < 2 && digits.length < 4) return fail('query_too_short');
    return pass({ action: 'buscar', q });
  }

  function buildFichaPayload(input = {}) {
    const phone = normalizePhone(input.phone || input.telefone || '');
    if (phone) return pass({ action: 'ficha', phone });
    const id = cleanId(input.id);
    const tipo = cleanTipo(input.tipo);
    if (id && tipo) return pass({ action: 'ficha', id, tipo });
    if (input.phone || input.telefone) return fail('invalid_phone');
    return fail('id_required');
  }

  function buildStatusPayload(input = {}) {
    const id = cleanId(input.id);
    const tipo = cleanTipo(input.tipo);
    if (!id) return fail('id_required');
    if (!tipo) return fail('invalid_tipo');
    const status = cleanText(input.status, 40);
    if (!STATUSES.includes(status)) return fail('invalid_status');
    const motivo = cleanText(input.motivo, 300);
    // Perfil Inválido sem motivo perde o porquê no CRM (ex.: "Sem interesse").
    if (status === 'Perfil Inválido' && !motivo) return fail('motivo_required');
    return pass({ action: 'status', id, tipo, status, motivo });
  }

  function buildNotaPayload(input = {}) {
    const id = cleanId(input.id);
    const tipo = cleanTipo(input.tipo);
    if (!id) return fail('id_required');
    if (!tipo) return fail('invalid_tipo');
    const texto = cleanMultiline(input.texto, 2000);
    if (!texto) return fail('nota_required');
    return pass({ action: 'nota', id, tipo, texto });
  }

  // Data da tarefa: 'YYYY-MM-DD' ou datetime-local/ISO 'YYYY-MM-DDTHH:mm[:ss]'.
  // Valida data real (31/02 não passa) e devolve como veio (sem fuso inventado).
  function cleanTaskDate(value) {
    const raw = String(value || '').trim();
    const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
    if (!match) return '';
    const [, y, m, d, hh = '00', mm = '00', ss = '00'] = match;
    const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss)));
    if (date.getUTCFullYear() !== Number(y) || date.getUTCMonth() !== Number(m) - 1
      || date.getUTCDate() !== Number(d) || date.getUTCHours() !== Number(hh)
      || date.getUTCMinutes() !== Number(mm)) return '';
    return match[4] ? `${y}-${m}-${d}T${hh}:${mm}` : `${y}-${m}-${d}`;
  }

  function buildTarefaPayload(input = {}) {
    const id = cleanId(input.id);
    const tipo = cleanTipo(input.tipo);
    if (!id) return fail('id_required');
    if (!tipo) return fail('invalid_tipo');
    const titulo = cleanText(input.titulo, 160);
    if (!titulo) return fail('titulo_required');
    if (!String(input.data || '').trim()) return fail('data_required');
    const data = cleanTaskDate(input.data);
    if (!data) return fail('invalid_date');
    return pass({ action: 'tarefa', id, tipo, titulo, data });
  }

  function buildCriarPayload(input = {}) {
    const nome = cleanText(input.nome, 120);
    if (nome.length < 2) return fail('nome_required');
    const telefone = normalizePhone(input.telefone || input.phone || '');
    if (!telefone) return fail('invalid_phone');
    const cidade = cleanText(input.cidade, 80);
    if (!cidade) return fail('cidade_required');
    const campanha = cleanCampaign(input.campanha ?? input.codigo ?? '');
    if (campanha === null) return fail('invalid_campaign');
    return pass({ action: 'criar', nome, telefone, cidade, campanha });
  }

  const BUILDERS = {
    buscar: buildBuscarPayload,
    ficha: buildFichaPayload,
    status: buildStatusPayload,
    nota: buildNotaPayload,
    tarefa: buildTarefaPayload,
    criar: buildCriarPayload
  };

  // Porta única de validação (main valida tudo que vem do renderer por aqui).
  function buildPanelPayload(action, input = {}) {
    const builder = BUILDERS[String(action || '')];
    if (!builder) return fail('invalid_action');
    return builder(input && typeof input === 'object' ? input : {});
  }

  // --- Sanitização da resposta: só os campos do contrato atravessam.
  // Campo extra que a API um dia mande (CPF, e-mail etc.) NÃO chega à tela/log.
  function sanitizeResultado(item) {
    if (!item || typeof item !== 'object') return null;
    const id = cleanId(item.id);
    const tipo = cleanTipo(item.tipo);
    if (!id || !tipo) return null;
    return {
      id, tipo,
      nome: cleanText(item.nome, 120),
      telefone: normalizePhone(item.telefone || '') || cleanText(item.telefone, 30),
      cidade: cleanText(item.cidade, 80),
      uf: cleanText(item.uf, 2).toUpperCase(),
      status: cleanText(item.status, 40),
      codigo: cleanText(item.codigo, 20).toUpperCase(),
      ultimoContato: cleanText(item.ultimoContato, 40)
    };
  }

  function sanitizeHistorico(list) {
    const items = (Array.isArray(list) ? list : []).map((item) => {
      if (!item || typeof item !== 'object') return null;
      const texto = cleanMultiline(item.texto, 1000);
      if (!texto) return null;
      return { em: cleanText(item.em, 40), tipo: cleanText(item.tipo, 40), texto };
    }).filter(Boolean);
    // Mais recente primeiro quando a data é legível; ordem da API no resto.
    return items
      .map((item, index) => ({ item, index, at: Date.parse(item.em) || 0 }))
      .sort((a, b) => (b.at - a.at) || (a.index - b.index))
      .slice(0, MAX_HISTORY)
      .map(({ item }) => item);
  }

  function sanitizeFicha(ficha) {
    if (!ficha || typeof ficha !== 'object') return null;
    const id = cleanId(ficha.id);
    const tipo = cleanTipo(ficha.tipo);
    if (!id || !tipo) return null;
    const valor = typeof ficha.valor === 'number' && Number.isFinite(ficha.valor)
      ? ficha.valor
      : cleanText(ficha.valor, 40);
    return {
      id, tipo,
      nome: cleanText(ficha.nome, 120),
      telefone: normalizePhone(ficha.telefone || '') || cleanText(ficha.telefone, 30),
      cidade: cleanText(ficha.cidade, 80),
      uf: cleanText(ficha.uf, 2).toUpperCase(),
      status: cleanText(ficha.status, 40),
      codigo: cleanText(ficha.codigo, 20).toUpperCase(),
      origem: cleanText(ficha.origem, 80),
      obs: cleanMultiline(ficha.obs, 2000),
      ultimoContato: cleanText(ficha.ultimoContato, 40),
      dataRetorno: cleanText(ficha.dataRetorno, 40),
      proximaAcao: cleanText(ficha.proximaAcao, 300),
      plano: cleanText(ficha.plano, 120),
      valor,
      historico: sanitizeHistorico(ficha.historico)
    };
  }

  function parsePanelResponse(action, httpStatus, body) {
    const status = Number(httpStatus) || 0;
    if (status === 401 || status === 403) return { ok: false, reason: 'unauthorized', status };
    if (!body || typeof body !== 'object' || body.ok !== true) {
      const reason = cleanText(body?.reason || body?.error || '', 60) || (status ? `http_${status}` : 'invalid_response');
      return { ok: false, reason, status };
    }
    switch (String(action || '')) {
      case 'buscar':
        return {
          ok: true,
          resultados: (Array.isArray(body.resultados) ? body.resultados : [])
            .map(sanitizeResultado).filter(Boolean).slice(0, MAX_RESULTS)
        };
      case 'ficha':
        return { ok: true, ficha: body.ficha ? sanitizeFicha(body.ficha) : null };
      case 'status': {
        const novo = cleanText(body.status, 40);
        return { ok: true, status: STATUSES.includes(novo) ? novo : '' };
      }
      case 'nota':
        return { ok: true };
      case 'tarefa':
        return { ok: true, tarefaId: cleanId(body.tarefaId) };
      case 'criar':
        return { ok: true, id: cleanId(body.id), created: body.created === true };
      default:
        return { ok: false, reason: 'invalid_action', status };
    }
  }

  // --- Formatação para a ficha resumida ---
  function formatPhoneBR(phone) {
    const normalized = normalizePhone(phone || '');
    if (!normalized) return cleanText(phone, 30);
    const national = normalized.slice(2);
    if (national.length === 11) return `(${national.slice(0, 2)}) ${national.slice(2, 7)}-${national.slice(7)}`;
    return `(${national.slice(0, 2)}) ${national.slice(2, 6)}-${national.slice(6)}`;
  }

  function formatValor(valor) {
    if (valor === null || valor === undefined || valor === '') return '';
    const number = typeof valor === 'number'
      ? valor
      : Number(String(valor).replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
    if (!Number.isFinite(number) || (typeof valor === 'string' && !/\d/.test(valor))) {
      return cleanText(valor, 40);
    }
    return number.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  // Data pura não sofre fuso; datetime ISO é exibido em America/Sao_Paulo.
  function formatData(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnly) return `${dateOnly[3]}/${dateOnly[2]}/${dateOnly[1]}`;
    const local = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    if (local && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(raw)) {
      return `${local[3]}/${local[2]}/${local[1]} ${local[4]}:${local[5]}`;
    }
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return cleanText(raw, 40);
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo'
    }).format(date);
  }

  function cidadeUf(item) {
    const cidade = cleanText(item?.cidade, 80);
    const uf = cleanText(item?.uf, 2).toUpperCase();
    return [cidade, uf].filter(Boolean).join('/');
  }

  // Linhas da ficha resumida: só o que veio do CRM (nada inventado).
  function fichaResumo(ficha) {
    if (!ficha) return [];
    const rows = [
      ['Telefone', formatPhoneBR(ficha.telefone)],
      ['Cidade', cidadeUf(ficha)],
      ['Status', cleanText(ficha.status, 40)],
      ['Campanha', cleanText(ficha.codigo, 20)],
      ['Origem', cleanText(ficha.origem, 80)],
      ['Plano', cleanText(ficha.plano, 120)],
      ['Valor', formatValor(ficha.valor)],
      ['Último contato', formatData(ficha.ultimoContato)],
      ['Retorno', formatData(ficha.dataRetorno)],
      ['Próxima ação', cleanText(ficha.proximaAcao, 300)],
      ['Observações', cleanMultiline(ficha.obs, 2000)]
    ];
    return rows.filter(([, value]) => value).map(([label, value]) => ({ label, value }));
  }

  function resultadoLinha(resultado) {
    if (!resultado) return '';
    return [
      formatPhoneBR(resultado.telefone),
      cidadeUf(resultado),
      cleanText(resultado.codigo, 20),
      resultado.ultimoContato ? `último contato ${formatData(resultado.ultimoContato)}` : ''
    ].filter(Boolean).join(' · ');
  }

  // Casamento conversa <-> CRM: telefone só quando legível no nome/número
  // observado. Contato salvo (só nome) => legivel:false, busca manual.
  function matchPhoneContext(input = {}) {
    const phone = extractPhone(input.phone || '') || extractPhone(input.name || input.nome || '');
    if (phone) return { legivel: true, phone, nome: cleanText(input.name || input.nome, 120) };
    return { legivel: false, phone: '', nome: cleanText(input.name || input.nome, 120) };
  }

  function contextKey(input = {}) {
    const match = matchPhoneContext(input);
    return [String(input.accountId || ''), match.phone || match.nome.toLowerCase()].join('|');
  }

  const ERROR_MESSAGES = Object.freeze({
    secret_missing: 'Segredo do CRM não configurado. Configure em Configurações → Integração CRM (cole o segredo, ative e salve).',
    integration_disabled: 'Integração CRM desligada. Ative em Configurações → Integração CRM e salve.',
    unauthorized: 'O CRM recusou o segredo (401). Confira o segredo em Configurações → Integração CRM.',
    query_too_short: 'Digite pelo menos 2 letras do nome ou parte do telefone para buscar.',
    invalid_phone: 'Informe um telefone brasileiro válido (DDD + número).',
    id_required: 'Ficha não identificada. Busque e abra a ficha de novo.',
    invalid_tipo: 'Tipo de ficha inválido. Busque e abra a ficha de novo.',
    invalid_status: 'Escolha um status válido.',
    motivo_required: 'Para Perfil Inválido, informe o motivo (ex.: Sem interesse).',
    nota_required: 'Escreva a nota antes de adicionar.',
    titulo_required: 'Informe o título da próxima ação/tarefa.',
    data_required: 'Informe a data da próxima ação/tarefa.',
    invalid_date: 'Data inválida. Confira dia, mês e horário.',
    nome_required: 'Informe o nome do lead.',
    cidade_required: 'Informe a cidade do lead.',
    invalid_campaign: 'Campanha inválida. Use SM1, OF1, LEAD1, SITE1, RMKT1, NT1 ou deixe sem campanha.',
    invalid_action: 'Ação do CRM desconhecida.',
    timeout: 'O CRM demorou para responder. Tente de novo.',
    network_error: 'Não foi possível falar com o CRM. Confira a conexão e tente de novo.',
    invalid_response: 'O CRM respondeu em formato inesperado. Tente de novo.'
  });

  function errorMessage(reason) {
    const key = String(reason || '');
    if (ERROR_MESSAGES[key]) return ERROR_MESSAGES[key];
    if (/^http_\d+$/.test(key)) return `O CRM respondeu com erro (${key.replace('http_', 'HTTP ')}). Tente de novo; se persistir, confira URL e segredo em Configurações → Integração CRM.`;
    return 'Não foi possível concluir no CRM. Tente de novo.';
  }

  // Script SOMENTE LEITURA da conversa aberta no WhatsApp Web: lê o título
  // do cabeçalho (#main header). Não clica, não envia, não baixa mídia.
  // Contato salvo devolve só o nome — quem casa decide (sem inventar número).
  function buildOpenChatScript() {
    return `(() => {
      const header = document.querySelector('#main header');
      if (!header) return '';
      const titled = [...header.querySelectorAll('span[title], div[title]')]
        .map((node) => (node.getAttribute('title') || '').trim()).filter(Boolean);
      return titled[0] || '';
    })()`;
  }

  const api = {
    DEFAULT_PANEL_API_URL, ACTIONS, STATUSES, CAMPAIGNS, TIPOS, MAX_RESULTS, MAX_HISTORY,
    derivePanelApiUrl, cleanId, cleanTipo, cleanCampaign, cleanTaskDate,
    buildBuscarPayload, buildFichaPayload, buildStatusPayload, buildNotaPayload,
    buildTarefaPayload, buildCriarPayload, buildPanelPayload,
    sanitizeResultado, sanitizeFicha, sanitizeHistorico, parsePanelResponse,
    formatPhoneBR, formatValor, formatData, cidadeUf, fichaResumo, resultadoLinha,
    matchPhoneContext, contextKey, errorMessage, buildOpenChatScript, ERROR_MESSAGES
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.crmPanel = api;
})();
