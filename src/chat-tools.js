'use strict';
// Busca global de conversas + respostas rápidas (0.22.33): lógica pura,
// sem Electron/DOM, testável e reutilizada no main (require) e no
// renderer (window.chatTools).
// - Busca: só chats CARREGADOS no DOM de cada sessão aberta (a lista do
//   WhatsApp Web é virtualizada; conversa fora da tela pode não existir
//   no DOM). Nada é inventado: nome/preview/etiqueta são os observados.
// - Respostas rápidas: mesmos templates do CRM, com placeholders.
//   Inserir texto NUNCA envia: o script só preenche o campo de mensagem.
(() => {
  const MAX_CHATS_PER_SESSION = 120;
  const MAX_RESULTS = 80;
  const MAX_TEMPLATE_TEXT = 2000;

  const stripAccents = (value) => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const digits = (value) => String(value || '').replace(/\D/g, '');

  // ---------- templates do CRM (mesmos textos, placeholders) ----------
  // Valores NUNCA são inventados: proposta sai com [preencher ...] e a
  // prova social é um espaço para um exemplo real do Leonardo.
  function firstName(name) {
    const clean = String(name || '').trim();
    if (!clean || /^sem\s+nome$/i.test(stripAccents(clean))) return '';
    if (/^[+\d\s().-]+$/.test(clean)) return ''; // nome = número, sem nome salvo
    return clean.split(/\s+/)[0];
  }

  function listTemplates(options = {}) {
    // Item 7 (0.22.38): sem saudação, direto ao ponto, pronto para
    // inserir (nunca envia sozinho). Valor/rede nunca inventados:
    // proposta/rede saem com [preencher] ou da calculadora.
    const nome = firstName(options.name);
    const cidade = String(options.city || '').trim().slice(0, 80);
    const quem = nome ? `${nome}, ` : '';
    return [
      { id: 'triagem', etapa: 'Triagem', titulo: 'Triagem — cidade e idades', atalho: '1',
        texto: `${quem}pra eu simular certinho, me passa sua cidade e as idades de quem entraria no plano?` },
      { id: 'triagem-cnpj', etapa: 'Triagem', titulo: 'Triagem — CNPJ/auxílio', atalho: '2',
        texto: `${quem}você tem CNPJ ou MEI ativo? E recebe algum auxílio do governo, é pensionista ou servidor concursado?` },
      { id: 'proposta-smart-up', etapa: 'Proposta', titulo: 'Proposta Smart Up — total e parcial', atalho: '3',
        texto: `${quem}montei no Smart Up, plano completo com rede própria e clube de benefícios.\nCoparticipação total: [preencher total]/mês — mensalidade menor, paga coparticipação quando usa.\nCoparticipação parcial: [preencher total]/mês — mensalidade um pouco maior, coparticipação bem menor no uso.\nQual cabe melhor pra você, a total ou a parcial?` },
      { id: 'rede', etapa: 'Proposta', titulo: 'Rede perto de você', atalho: '4',
        texto: `${quem}a rede perto de ${cidade || '[preencher bairro/cidade]'} é: [preencher hospitais/centros próximos, com endereço]. Te mando o PDF com a rede completa também.` },
      { id: 'clube', etapa: 'Proposta', titulo: 'Clube de benefícios + TotalPass', atalho: '5',
        texto: `${quem}além da cobertura, você tem o clube de benefícios Hapvida NotreDame, com descontos em parceiros de saúde e bem-estar. Academia pelo TotalPass é à parte, a partir de R$ 69,90/mês, não está incluso na mensalidade.` },
      { id: 'documentos', etapa: 'Fechamento', titulo: 'Documentos para fechar', atalho: '6',
        texto: `${quem}pra fechar, me manda foto do documento com CPF e de um comprovante de endereço. Manda um de cada vez que eu vou conferindo.` },
      { id: 'fechamento', etapa: 'Fechamento', titulo: 'Fechamento — total ou parcial', atalho: '7',
        texto: `${quem}fechando então: total ou parcial? Me confirma que eu transfiro pra digitação do contrato.` },
      { id: 'followup-curto', etapa: 'Follow-up', titulo: 'Follow-up curto e direto', atalho: '8',
        texto: `${quem}se não quiser seguir, me fala que eu encerro aqui e passo a proposta pra outro cliente.` }
    ];
  }

  function templateText(id, options = {}) {
    const found = listTemplates(options).find((item) => item.id === id);
    return found ? found.texto.slice(0, MAX_TEMPLATE_TEXT) : '';
  }

  // ---------- busca global (ranking puro) ----------
  // sessions: [{ accountId, accountLabel, chats: [{name, preview, labels, unread}] }]
  // Query vazia lista os chats carregados (não lidas primeiro).
  function searchChats(sessions, query, options = {}) {
    const q = stripAccents(query);
    const qDigits = digits(query);
    const limit = Math.min(Math.max(Number(options.limit) || MAX_RESULTS, 1), MAX_RESULTS);
    const results = [];
    for (const session of Array.isArray(sessions) ? sessions : []) {
      const chats = Array.isArray(session?.chats) ? session.chats.slice(0, MAX_CHATS_PER_SESSION) : [];
      chats.forEach((chat, index) => {
        const name = String(chat?.name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
        if (!name) return;
        const preview = String(chat?.preview || '').replace(/\s+/g, ' ').trim().slice(0, 240);
        const labels = (Array.isArray(chat?.labels) ? chat.labels : [])
          .map((label) => String(label || '').trim().slice(0, 60)).filter(Boolean).slice(0, 12);
        let score = 0;
        if (!q) score = 1;
        else {
          const nameNorm = stripAccents(name);
          if (nameNorm === q) score = 100;
          else if (nameNorm.startsWith(q)) score = 80;
          else if (nameNorm.includes(q)) score = 60;
          else if (labels.some((label) => stripAccents(label).includes(q))) score = 40;
          else if (stripAccents(preview).includes(q)) score = 30;
          else if (qDigits.length >= 4 && digits(name).includes(qDigits)) score = 70;
        }
        if (!score) return;
        if (chat?.unread) score += 5;
        results.push({
          accountId: String(session.accountId || ''),
          accountLabel: String(session.accountLabel || '').slice(0, 80),
          name, preview, labels, unread: Boolean(chat?.unread),
          score, order: index
        });
      });
    }
    return results
      .sort((a, b) => (b.score - a.score) || (a.order - b.order) || a.name.localeCompare(b.name, 'pt-BR'))
      .slice(0, limit)
      .map(({ score, order, ...rest }) => rest);
  }

  // ---------- scripts executados na sessão WhatsApp Web ----------
  // Lista somente leitura dos chats carregados (mesma leitura do observer
  // do CRM, com teto maior). Não clica, não envia, não baixa mídia.
  function buildChatListScript() {
    return `(() => {
      const pane = document.querySelector('#pane-side') || document;
      const rows = [...pane.querySelectorAll('[data-testid="cell-frame-container"], [role="listitem"]')].slice(0, ${MAX_CHATS_PER_SESSION});
      return rows.map((row) => {
        const titled = [...row.querySelectorAll('span[title], div[title]')]
          .map((n) => (n.getAttribute('title') || '').trim()).filter(Boolean);
        const name = titled[0] || '';
        const preview = titled.length > 1 ? titled[titled.length - 1] : '';
        const labels = [];
        for (const node of row.querySelectorAll('[title], [aria-label]')) {
          for (const value of [node.getAttribute('title'), node.getAttribute('aria-label')]) {
            const clean = String(value || '').trim();
            if (clean && clean !== name && clean !== preview && clean.length <= 60 && !labels.includes(clean)) labels.push(clean);
          }
        }
        const unreadNode = row.querySelector('[aria-label*="unread" i], [aria-label*="não lida" i], [aria-label*="nao lida" i], [data-testid*="unread" i]');
        return { name, preview, labels: labels.slice(0, 12), unread: Boolean(unreadNode) };
      }).filter((chat) => chat.name);
    })()`;
  }

  // Abre a conversa clicando na linha cujo título é exatamente o nome
  // observado na busca. Sem linha correspondente, não clica em nada.
  function buildOpenChatScript(name) {
    const target = JSON.stringify(String(name || '').trim());
    return `(() => {
      const target = ${target};
      if (!target) return { ok: false, reason: 'empty_name' };
      const pane = document.querySelector('#pane-side') || document;
      const rows = [...pane.querySelectorAll('[data-testid="cell-frame-container"], [role="listitem"]')];
      const row = rows.find((item) => {
        const titled = [...item.querySelectorAll('span[title], div[title]')]
          .map((n) => (n.getAttribute('title') || '').trim()).filter(Boolean);
        return titled[0] === target;
      });
      if (!row) return { ok: false, reason: 'chat_not_loaded' };
      row.scrollIntoView({ block: 'center' });
      const clickable = row.querySelector('[role="gridcell"], [tabindex]') || row;
      clickable.click();
      return { ok: true };
    })()`;
  }

  // Insere o texto no campo de mensagem da conversa aberta, SEM enviar.
  // Sem conversa aberta (sem campo), retorna composer_not_found e nada
  // é digitado. O envio continua sendo clique manual do Leonardo.
  function buildInsertTextScript(text) {
    const value = JSON.stringify(String(text || '').slice(0, MAX_TEMPLATE_TEXT));
    return `(() => {
      const text = ${value};
      if (!text) return { ok: false, reason: 'empty_text' };
      const footer = document.querySelector('footer');
      const composer = (footer && footer.querySelector('[contenteditable="true"][data-tab], [contenteditable="true"]'))
        || document.querySelector('[data-testid="conversation-compose-box-input"]');
      if (!composer) return { ok: false, reason: 'composer_not_found' };
      composer.focus();
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(composer);
        range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      const inserted = document.execCommand('insertText', false, text);
      if (!inserted) return { ok: false, reason: 'insert_failed' };
      composer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      return { ok: true };
    })()`;
  }

  const api = {
    MAX_CHATS_PER_SESSION, MAX_RESULTS, MAX_TEMPLATE_TEXT,
    firstName, listTemplates, templateText, searchChats,
    buildChatListScript, buildOpenChatScript, buildInsertTextScript
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.chatTools = api;
})();
