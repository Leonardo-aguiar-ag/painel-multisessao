'use strict';
// Calculadora rápida de proposta Smart Up (0.22.37).
// Preços SOMENTE de src/proposal-calc-data.js, extraídos da tabela do CRM
// (assets/data/praca-prices.json, dezembro/2026). Praça/modalidade sem
// tabela nos dados NÃO recebe preço estimado: a tela diz que não tem
// tabela e manda cotar no CRM/NotreOne.
// Regras espelhadas do cotador do CRM (modules/crm-calc-cal-docs.js):
// - porte empresarial 1 vida x 2–29 vidas pela quantidade de idades;
//   30+ vidas sem tabela aqui (não usa preço de 2–29);
// - 75% OFF na 1ª mensalidade só empresarial (PJ/MEI), praça SP/RJ,
//   1–29 vidas, propostas de dezembro/2026 até 31/12/2026;
// - desconto família PF de 7% com 2+ vidas nas praças SP/RJ, já no valor
//   principal, com a tabela cheia ao lado (DE/POR).
// Lógica pura testável (module.exports) + UI no renderer
// (window.proposalCalc), no mesmo padrão do call-recorder.
(() => {
  const FAIXAS = ['00-18', '19-23', '24-28', '29-33', '34-38', '39-43', '44-48', '49-53', '54-58', '59+'];
  const PRACAS = [
    { id: 'sp', label: 'São Paulo/SP', plano: 'Smart Up' },
    { id: 'santos', label: 'Santos/SP', plano: 'Smart Up' },
    { id: 'campinas', label: 'Campinas/SP', plano: 'Smart Up' },
    { id: 'jundiai', label: 'Jundiaí/SP', plano: 'Smart Up' },
    { id: 'mogi', label: 'Mogi das Cruzes/SP', plano: 'Smart Up' },
    { id: 'sbc', label: 'São Bernardo do Campo/SP', plano: 'Smart Up' },
    { id: 'sorocaba', label: 'Sorocaba/SP', plano: 'Smart Up' },
    { id: 'americana', label: 'Americana/SP', plano: 'Smart Up' },
    { id: 'rj', label: 'Rio de Janeiro/RJ', plano: 'Smart Rio', nota: 'No RJ o PF é Smart Rio; empresarial não tem Smart Up/Smart Rio nesta tabela.' }
  ];
  // Praças que o Leonardo atende/cota no CRM, mas SEM Smart Up nos dados:
  // aparecem no seletor para a resposta ser honesta, nunca um preço chutado
  // de outra praça.
  const PRACAS_SEM_TABELA = [
    { id: 'sjc', label: 'São José dos Campos/SP' },
    { id: 'ribeirao-preto', label: 'Ribeirão Preto/SP' },
    { id: 'araraquara', label: 'Araraquara/SP' },
    { id: 'bauru', label: 'Bauru/SP' },
    { id: 'franca', label: 'Franca/SP' },
    { id: 'sertaozinho', label: 'Sertãozinho/SP' },
    { id: 'marilia', label: 'Marília/SP' },
    { id: 'piracicaba', label: 'Piracicaba/SP' },
    { id: 'sao-carlos', label: 'São Carlos/SP' },
    { id: 'limeira', label: 'Limeira/SP' },
    { id: 'lins', label: 'Lins/SP' },
    { id: 'barretos', label: 'Barretos/SP' },
    { id: 'jaboticabal', label: 'Jaboticabal/SP' },
    { id: 'pirassununga', label: 'Pirassununga/SP' },
    { id: 'fortaleza', label: 'Fortaleza/CE' },
    { id: 'goiania', label: 'Goiânia/GO' },
    { id: 'anapolis', label: 'Anápolis/GO' },
    { id: 'juazeiro', label: 'Juazeiro do Norte/CE' },
    { id: 'outra', label: 'Outra cidade' }
  ];
  const MODALIDADES = [
    { id: 'pf', label: 'PF', titulo: 'Individual/Familiar (PF)' },
    { id: 'pj', label: 'PJ', titulo: 'Empresarial (PJ)' },
    { id: 'mei', label: 'MEI', titulo: 'Empresarial MEI' }
  ];
  const CAMPANHA75_FIM = new Date(2026, 11, 31, 23, 59, 59);
  const CAMPANHA75_INICIO = new Date(2026, 11, 1);

  const r2 = (v) => Math.round(v * 100) / 100;
  const moeda = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');

  function faixaEtaria(idade) {
    const i = Number(idade);
    if (!Number.isInteger(i) || i < 0 || i > 120) return null;
    if (i <= 18) return '00-18'; if (i <= 23) return '19-23'; if (i <= 28) return '24-28';
    if (i <= 33) return '29-33'; if (i <= 38) return '34-38'; if (i <= 43) return '39-43';
    if (i <= 48) return '44-48'; if (i <= 53) return '49-53'; if (i <= 58) return '54-58';
    return '59+';
  }

  // "32, 29 e 5" / "32 29 5" / "32;29" -> [32, 29, 5]. Qualquer token que
  // não seja idade inteira invalida a entrada inteira (nunca descarta em
  // silêncio uma vida e cota a menos).
  function parseIdades(texto) {
    const bruto = String(texto ?? '').trim();
    if (!bruto) return { idades: [], erro: '' };
    const tokens = bruto.split(/[\s,;+]+/).filter((t) => t && !/^e$/i.test(t));
    const idades = [];
    for (const token of tokens) {
      if (!/^\d{1,3}$/.test(token)) return { idades: [], erro: `Não entendi “${token}” como idade. Separe as idades por vírgula, ex.: 32, 29, 5.` };
      const idade = Number(token);
      if (idade > 120) return { idades: [], erro: `Idade ${idade} fora do limite da tabela (0 a 120). Confira a digitação.` };
      idades.push(idade);
    }
    if (idades.length > 99) return { idades: [], erro: 'Acima de 99 vidas não cota nesta calculadora — confirmar no NotreOne.' };
    return { idades, erro: '' };
  }

  function pracaInfo(id) {
    return PRACAS.find((p) => p.id === id) || PRACAS_SEM_TABELA.find((p) => p.id === id) || null;
  }

  function campanha75Ativa({ modalidade, praca, vidas }, hoje) {
    if (modalidade !== 'pj' && modalidade !== 'mei') return false;
    if (!PRACAS.some((p) => p.id === praca)) return false; // só praças SP/RJ da tabela
    if (!(vidas >= 1 && vidas <= 29)) return false;
    const d = hoje ? new Date(hoje) : new Date();
    if (Number.isNaN(d.getTime())) return false;
    return d >= CAMPANHA75_INICIO && d <= CAMPANHA75_FIM;
  }

  function semTabela(mensagem) { return { ok: false, tipo: 'sem-tabela', erro: mensagem }; }

  function simular(entrada, data) {
    const praca = String(entrada?.praca || '');
    const modalidade = String(entrada?.modalidade || '');
    const acomodacao = entrada?.acomodacao === 'apartamento' ? 'apartamento' : 'enfermaria';
    const idades = Array.isArray(entrada?.idades) ? entrada.idades : [];
    const info = pracaInfo(praca);
    if (!info) return semTabela('Praça não reconhecida. Escolha a cidade/praça na lista.');
    if (!MODALIDADES.some((m) => m.id === modalidade)) return { ok: false, tipo: 'entrada', erro: 'Escolha PF, PJ ou MEI.' };
    if (!idades.length) return { ok: false, tipo: 'entrada', erro: 'Informe ao menos uma idade.' };
    for (const idade of idades) {
      if (!faixaEtaria(idade)) return { ok: false, tipo: 'entrada', erro: `Idade inválida: ${idade}.` };
    }
    if (!PRACAS.some((p) => p.id === praca)) {
      return semTabela(`Sem tabela Smart Up para ${info.label} nos dados do CRM — nesta praça os planos são outros (ex.: Nosso Médico/Nosso Plano). Não vou chutar preço de outra praça: cote no CRM/NotreOne.`);
    }
    if (praca === 'rj' && modalidade !== 'pf') {
      return semTabela('Sem tabela Smart Up empresarial para o Rio de Janeiro/RJ nos dados do CRM — no RJ empresarial a tabela é a Linha Smart Rio (200/300/500/Prime). Cote no CRM/NotreOne, sem preço presumido aqui.');
    }
    if (modalidade === 'pf' && acomodacao === 'apartamento') {
      return semTabela(`PF ${info.plano} em ${info.label} só tem enfermaria na tabela do CRM (apartamento PF é outra linha, ex.: 50+). Troque para enfermaria ou cote no CRM/NotreOne.`);
    }
    const vidas = idades.length;
    if (modalidade !== 'pf' && vidas >= 30) {
      return semTabela(`Sem tabela empresarial de 30+ vidas do ${info.plano} em ${info.label} nesta calculadora — não uso o preço de 2–29 vidas. Confirmar valores e condições no NotreOne.`);
    }
    const porte = modalidade === 'pf' ? null : (vidas <= 1 ? '1-vida' : '2-29');
    const prices = data?.prices || {};
    const descontoFamiliaPct = modalidade === 'pf' && vidas >= 2 ? 7 : 0;
    const fatorFamilia = 1 - descontoFamiliaPct / 100;
    const linhas = [];
    for (const idade of idades) {
      const faixa = faixaEtaria(idade);
      const idx = FAIXAS.indexOf(faixa);
      const linha = { idade, faixa };
      for (const cop of ['total', 'parcial']) {
        const chave = modalidade === 'pf'
          ? `pf.${praca}.${acomodacao}.${cop}`
          : `${modalidade}.${praca}.${porte}.${acomodacao}.${cop}`;
        const serie = prices[chave];
        const valor = Array.isArray(serie) ? serie[idx] : undefined;
        if (typeof valor !== 'number' || !(valor > 0)) {
          return semTabela(`Sem preço na tabela para esta combinação (${info.label}, ${modalidade.toUpperCase()}, ${acomodacao}, faixa ${faixa}). Cote no CRM/NotreOne.`);
        }
        linha[`${cop}Tabela`] = valor;
        linha[cop] = descontoFamiliaPct ? r2(valor * fatorFamilia) : valor;
      }
      linhas.push(linha);
    }
    const soma = (campo) => r2(linhas.reduce((acc, l) => acc + l[campo], 0));
    const mensalTotal = soma('total');
    const mensalParcial = soma('parcial');
    const desconto75 = campanha75Ativa({ modalidade, praca, vidas }, entrada?.hoje);
    const avisos = [];
    if (vidas === 1 && idades[0] <= 8 && praca !== 'rj') {
      avisos.push('Criança de 0 a 8 anos sozinha: em SP não entra sozinha no plano (só como dependente de pai/mãe ou irmão de 9+). Confira a elegibilidade antes de fechar.');
    }
    if (modalidade === 'pf') avisos.push('PF sem 75% OFF — o desconto da 1ª mensalidade é só empresarial SP/RJ.');
    else if (!desconto75) avisos.push('Sem 75% OFF nesta simulação: o desconto vale só para empresarial SP/RJ fechado até 31/12/2026.');
    return {
      ok: true, praca, pracaLabel: info.label, plano: info.plano, modalidade,
      modalidadeLabel: MODALIDADES.find((m) => m.id === modalidade).titulo,
      acomodacao, porte, vidas, linhas,
      mensalTotal, mensalParcial,
      tabelaTotal: soma('totalTabela'), tabelaParcial: soma('parcialTabela'),
      descontoFamiliaPct, desconto75,
      primeiraTotal: desconto75 ? r2(mensalTotal * 0.25) : mensalTotal,
      primeiraParcial: desconto75 ? r2(mensalParcial * 0.25) : mensalParcial,
      avisos
    };
  }

  function rotuloIdades(idades) {
    if (idades.length === 1) return `${idades[0]} anos`;
    return `${idades.slice(0, -1).join(', ')} e ${idades[idades.length - 1]} anos`;
  }

  // Resumo pronto para colar no WhatsApp: sem saudação, direto ao ponto,
  // valores escritos, total e parcial explicados em uma linha cada.
  function resumoWhatsApp(r) {
    if (!r?.ok) return '';
    const porPessoa = (cop) => r.linhas.map((l) => `${l.idade} anos: ${moeda(l[cop])}`).join(' · ');
    const linhas = [
      `Montei sua simulação no ${r.plano} (${r.pracaLabel}, ${r.acomodacao}, ${{ pf: 'individual/familiar (PF)', pj: 'empresarial (PJ)', mei: 'empresarial MEI' }[r.modalidade]}, ${r.vidas} ${r.vidas === 1 ? 'vida' : 'vidas'}: ${rotuloIdades(r.linhas.map((l) => l.idade))}).`,
      `Coparticipação total: ${moeda(r.mensalTotal)}/mês (${porPessoa('total')}). Mensalidade menor; no uso, coparticipação de 30% com teto em consultas e exames, e valor fixo nas terapias.`,
      `Coparticipação parcial: ${moeda(r.mensalParcial)}/mês (${porPessoa('parcial')}). Mensalidade um pouco maior; sem coparticipação em consultas, exames e internação, só nas terapias.`
    ];
    if (r.descontoFamiliaPct) {
      linhas.push(`Valores já com desconto família de ${r.descontoFamiliaPct}% (PF com 2+ vidas). Tabela cheia: total ${moeda(r.tabelaTotal)}/mês · parcial ${moeda(r.tabelaParcial)}/mês.`);
    }
    if (r.desconto75) {
      linhas.push(`1ª mensalidade com 75% OFF, fechando até 31/12/2026: total ${moeda(r.primeiraTotal)} · parcial ${moeda(r.primeiraParcial)}. Da 2ª em diante, valor integral.`);
    }
    linhas.push('Fidelidade de 12 meses.');
    linhas.push('Qual das duas cabe melhor pra você, a total ou a parcial?');
    return linhas.join('\n');
  }

  const pure = {
    FAIXAS, PRACAS, PRACAS_SEM_TABELA, MODALIDADES,
    faixaEtaria, parseIdades, pracaInfo, campanha75Ativa, simular, resumoWhatsApp, moeda
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = pure; return; }

  // ---------------- UI (renderer) ----------------
  let deps = null;
  const STORAGE_KEY = 'proposal-calc-v1';
  const form = { praca: 'sp', modalidade: 'pj', acomodacao: 'enfermaria', idadesTexto: '' };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      if (pracaInfo(saved.praca)) form.praca = saved.praca;
      if (MODALIDADES.some((m) => m.id === saved.modalidade)) form.modalidade = saved.modalidade;
      if (['enfermaria', 'apartamento'].includes(saved.acomodacao)) form.acomodacao = saved.acomodacao;
      if (typeof saved.idadesTexto === 'string') form.idadesTexto = saved.idadesTexto.slice(0, 200);
    }
  } catch { /* estado salvo ilegível: volta ao padrão */ }

  const esc = (value) => (deps?.esc ? deps.esc(value) : String(value ?? ''));
  const toast = (message, kind) => deps?.showToast?.(message, kind);

  function persistForm() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(form)); } catch { /* sem persistência nesta sessão */ }
  }

  function currentResult() {
    const { idades, erro } = parseIdades(form.idadesTexto);
    if (erro) return { ok: false, tipo: 'entrada', erro };
    if (!idades.length) return { ok: false, tipo: 'vazio', erro: '' };
    return simular({ ...form, idades }, window.proposalCalcData);
  }

  function copartCard(r, cop, titulo, explicacao) {
    const mensal = cop === 'total' ? r.mensalTotal : r.mensalParcial;
    const primeira = cop === 'total' ? r.primeiraTotal : r.primeiraParcial;
    const tabela = cop === 'total' ? r.tabelaTotal : r.tabelaParcial;
    const pessoas = r.linhas.map((l) => `<div class="propcalc-person"><span>${l.idade} anos <small>faixa ${esc(l.faixa)}</small></span><strong>${moeda(l[cop])}</strong></div>`).join('');
    return `<section class="card propcalc-copart ${cop}">
      <div class="propcalc-copart-head"><h3>Coparticipação ${titulo}</h3>${r.desconto75 ? '<span class="tag good">75% OFF na 1ª</span>' : ''}</div>
      <div class="propcalc-mensal">${moeda(mensal)}<small>/mês</small></div>
      ${r.descontoFamiliaPct ? `<div class="propcalc-tabela">Tabela cheia ${moeda(tabela)}/mês · já com desconto família de ${r.descontoFamiliaPct}%</div>` : ''}
      <div class="propcalc-people">${pessoas}</div>
      <div class="propcalc-primeira"><span>1ª mensalidade${r.desconto75 ? ' com 75% OFF' : ' (valor integral)'}</span><strong>${moeda(primeira)}</strong></div>
      <p class="propcalc-explica">${explicacao}</p>
    </section>`;
  }

  function renderResult() {
    const r = currentResult();
    if (!r.ok && r.tipo === 'vazio') {
      return `<div class="card empty-state propcalc-empty"><div class="empty-mark">＋</div><strong>Informe as idades para simular</strong><p>Escolha a cidade/praça, PF/PJ/MEI e digite as idades de quem vai entrar. O Smart Up total e parcial aparece aqui na hora, com o resumo pronto para copiar.</p></div>`;
    }
    if (!r.ok) {
      const titulo = r.tipo === 'sem-tabela' ? 'Sem tabela para esta praça/combinação' : 'Confira os dados';
      return `<div class="notice propcalc-aviso"><span class="notice-icon">!</span><div><strong>${titulo}</strong>${esc(r.erro)}</div></div>`;
    }
    const avisos = r.avisos.map((a) => `<div class="notice propcalc-aviso"><span class="notice-icon">!</span><div>${esc(a)}</div></div>`).join('');
    const porteLabel = r.modalidade === 'pf' ? 'PF' : `${r.modalidade.toUpperCase()} ${r.porte === '1-vida' ? '1 vida' : '2–29 vidas'}`;
    return `
      <div class="propcalc-result-head"><strong>${esc(r.plano)} · ${esc(r.pracaLabel)}</strong><span>${esc(porteLabel)} · ${esc(r.acomodacao)} · ${r.vidas} ${r.vidas === 1 ? 'vida' : 'vidas'}</span></div>
      <div class="propcalc-cards">
        ${copartCard(r, 'total', 'total', 'Mensalidade menor; no uso, coparticipação de 30% com teto em consultas e exames, e valor fixo nas terapias.')}
        ${copartCard(r, 'parcial', 'parcial', 'Mensalidade um pouco maior; sem coparticipação em consultas, exames e internação, só nas terapias.')}
      </div>
      ${avisos}
      <section class="card propcalc-resumo">
        <div class="propcalc-resumo-head"><h3>Resumo para o WhatsApp</h3><button class="btn btn-small" type="button" data-action="propcalc-insert" title="Insere o resumo no campo da conversa aberta, sem enviar">Inserir na conversa</button><button class="btn btn-primary btn-small" type="button" data-action="propcalc-copy">Copiar resumo</button></div>
        <pre id="propcalc-resumo-texto">${esc(resumoWhatsApp(r))}</pre>
      </section>`;
  }

  function segmented(name, options, current, disabledIds = []) {
    return `<div class="propcalc-segmented" role="group" aria-label="${esc(name)}">${options.map((o) => `<button type="button" class="${o.id === current ? 'active' : ''}" data-action="propcalc-set" data-field="${esc(name)}" data-value="${esc(o.id)}" ${disabledIds.includes(o.id) ? 'disabled title="Sem tabela nesta combinação"' : ''}>${esc(o.label)}</button>`).join('')}</div>`;
  }

  function renderPage() {
    const data = window.proposalCalcData || {};
    const opcoesCom = PRACAS.map((p) => `<option value="${p.id}" ${p.id === form.praca ? 'selected' : ''}>${esc(p.label)} — ${esc(p.plano)}</option>`).join('');
    const opcoesSem = PRACAS_SEM_TABELA.map((p) => `<option value="${p.id}" ${p.id === form.praca ? 'selected' : ''}>${esc(p.label)}</option>`).join('');
    const pfSemApartamento = form.modalidade === 'pf';
    const heading = deps?.heading || ((eyebrow, title, subtitle) => `<div class="page-heading"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p>${subtitle}</p></div></div>`);
    return `${heading('PROPOSTA RÁPIDA', 'Calculadora Smart Up', 'Cidade/praça, idades e PF/PJ/MEI: coparticipação total e parcial por pessoa, total do mês e 1ª mensalidade, com resumo pronto para colar no WhatsApp. Preço só da tabela do CRM — praça sem tabela não recebe estimativa.')}
    <div class="propcalc-layout">
      <section class="card propcalc-form">
        <div class="field"><label for="propcalc-praca">Cidade / praça</label>
          <select id="propcalc-praca" data-propcalc="praca">
            <optgroup label="Com tabela Smart Up">${opcoesCom}</optgroup>
            <optgroup label="Sem tabela Smart Up nos dados">${opcoesSem}</optgroup>
          </select>
          <div class="field-help">Vale a cidade de residência de quem vai entrar no plano.</div>
        </div>
        <div class="field"><label>Tipo</label>${segmented('modalidade', MODALIDADES, form.modalidade)}</div>
        <div class="field"><label>Acomodação</label>${segmented('acomodacao', [{ id: 'enfermaria', label: 'Enfermaria' }, { id: 'apartamento', label: 'Apartamento' }], form.acomodacao, pfSemApartamento ? ['apartamento'] : [])}
          ${pfSemApartamento ? '<div class="field-help">PF Smart Up/Smart Rio só tem enfermaria na tabela do CRM.</div>' : ''}
        </div>
        <div class="field"><label for="propcalc-idades">Idades de quem vai entrar</label>
          <input id="propcalc-idades" data-propcalc="idadesTexto" inputmode="numeric" maxlength="200" placeholder="Ex.: 32, 29, 5" value="${esc(form.idadesTexto)}" autocomplete="off">
          <div class="field-help">Separe por vírgula. A quantidade de idades define 1 vida ou 2–29 vidas no empresarial.</div>
        </div>
        <div class="propcalc-form-actions"><button class="btn btn-small" type="button" data-action="propcalc-clear">Limpar</button></div>
        <p class="propcalc-fonte">Fonte: tabela do CRM (praca-prices.json), referência ${esc(data.referenceDate || 'dezembro/2026')}, extraída em ${esc(data.extractedAt || '')}. Conferir no NotreOne no fechamento. 75% OFF só empresarial SP/RJ até 31/12/2026; fidelidade de 12 meses.</p>
      </section>
      <div id="propcalc-result" class="propcalc-result">${renderResult()}</div>
    </div>`;
  }

  function refreshResult() {
    const host = document.querySelector('#propcalc-result');
    if (host) host.innerHTML = renderResult();
  }

  async function handleAction(action, button) {
    if (action === 'propcalc-set') {
      const field = button.dataset.field;
      if (field === 'modalidade' && MODALIDADES.some((m) => m.id === button.dataset.value)) form.modalidade = button.dataset.value;
      else if (field === 'acomodacao' && ['enfermaria', 'apartamento'].includes(button.dataset.value)) form.acomodacao = button.dataset.value;
      else return true;
      if (form.modalidade === 'pf') form.acomodacao = 'enfermaria';
      persistForm();
      deps?.render?.();
      return true;
    }
    if (action === 'propcalc-clear') {
      form.idadesTexto = '';
      persistForm();
      deps?.render?.();
      document.querySelector('#propcalc-idades')?.focus();
      return true;
    }
    if (action === 'propcalc-insert') {
      // Item 8: calculadora dentro da conversa — insere sem enviar.
      const texto = resumoWhatsApp(currentResult());
      if (!texto) { toast('Nada para inserir: confira a simulação primeiro.', 'warn'); return true; }
      const accountId = deps?.state?.selectedAccountId || '';
      if (!accountId) { toast('Abra a conversa do cliente numa sessão primeiro.', 'warn'); return true; }
      const result = await window.panelApi.chats.insertReply(accountId, texto).catch(() => null);
      toast(result?.ok ? 'Resumo inserido na conversa. Confira e envie você.' : 'Não inseriu: abra a conversa do cliente e tente de novo.', result?.ok ? '' : 'error');
      return true;
    }
    if (action === 'propcalc-copy') {
      const r = currentResult();
      const texto = resumoWhatsApp(r);
      if (!texto) { toast('Nada para copiar: confira a simulação primeiro.', 'warn'); return true; }
      let ok = false;
      try { ok = Boolean((await window.panelApi.clipboard.writeText(texto))?.ok); } catch { ok = false; }
      if (!ok) {
        try { await navigator.clipboard.writeText(texto); ok = true; } catch { ok = false; }
      }
      toast(ok ? 'Resumo copiado. É só colar no WhatsApp.' : 'Não foi possível copiar. Selecione o texto do resumo e copie manualmente.', ok ? '' : 'error');
      return true;
    }
    return false;
  }

  function init(options) {
    deps = options;
    document.addEventListener('input', (event) => {
      const field = event.target.closest?.('[data-propcalc="idadesTexto"]');
      if (!field) return;
      form.idadesTexto = field.value.slice(0, 200);
      persistForm();
      refreshResult();
    });
    document.addEventListener('change', (event) => {
      const field = event.target.closest?.('[data-propcalc="praca"]');
      if (!field) return;
      form.praca = field.value;
      persistForm();
      refreshResult();
    });
  }

  window.proposalCalc = { init, renderPage, handleAction, pure };
})();
