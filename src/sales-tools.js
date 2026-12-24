(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const uid = () => crypto.randomUUID();
  const MAX_LEADS = 500;
  const MAX_NOTES = 100;
  const NOTE_COLORS = ['yellow', 'pink', 'blue', 'green'];
  const CHECKLIST = [
    ['rg', 'RG / documento de identificação'],
    ['cpf', 'CPF'],
    ['addressProof', 'Comprovante de endereço'],
    ['cnpjMei', 'CNPJ / MEI (quando aplicável)'],
    ['dependents', 'Dados dos dependentes (quando aplicável)'],
    ['healthProcess', 'Orientação sobre declaração de saúde encaminhada ao processo oficial']
  ];
  const STAGES = ['Novo', 'Em contato', 'Em negociação', 'Aguardando documentos', 'Concluído', 'Sem interesse'];
  let appState = null;
  let leads = [];
  let notes = [];
  let leadQuery = '';
  let noteQuery = '';
  let pendingCsv = null;
  let focusMode = false;
  const noteSaveTimers = new Map();
  const calcState = { display: '0', accumulator: null, operator: null, waiting: true, lastOperator: null, lastOperand: null, memory: 0, history: [], showHistory: false, message: '' };

  function toast(message, type = '') {
    const region = $('#toast-region');
    if (!region) return;
    const node = document.createElement('div');
    node.className = `toast ${type}`;
    node.textContent = message;
    region.append(node);
    setTimeout(() => node.remove(), 4700);
  }
  function openDialog(markup) {
    const dialog = $('#dialog'), host = $('#dialog-content');
    host.innerHTML = markup;
    dialog.showModal();
  }
  function closeDialog() {
    const dialog = $('#dialog');
    if (dialog?.open) dialog.close();
    $('#dialog-content')?.replaceChildren();
  }
  function digits(value) { return String(value || '').replace(/\D/g, ''); }
  function normalizePhone(value) {
    let number = digits(value);
    if (number.startsWith('55') && [12, 13].includes(number.length)) number = number.slice(2);
    return [10, 11].includes(number.length) ? number : '';
  }
  function duplicateKey(lead) {
    return {
      phone: normalizePhone(lead.phone), cpf: digits(lead.cpf), email: String(lead.email || '').trim().toLocaleLowerCase('pt-BR')
    };
  }
  function findDuplicate(candidate, ignoredId = '') {
    const key = duplicateKey(candidate);
    return leads.find((lead) => {
      if (lead.id === ignoredId) return false;
      const other = duplicateKey(lead);
      return Boolean((key.phone && other.phone && key.phone === other.phone) || (key.cpf && other.cpf && key.cpf === other.cpf) || (key.email && other.email && key.email === other.email));
    });
  }
  function validCpf(value) {
    const cpf = digits(value);
    if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
    const digit = (base, factor) => {
      let sum = 0;
      for (const char of base) sum += Number(char) * factor--;
      const remainder = (sum * 10) % 11;
      return remainder === 10 ? 0 : remainder;
    };
    return digit(cpf.slice(0, 9), 10) === Number(cpf[9]) && digit(cpf.slice(0, 10), 11) === Number(cpf[10]);
  }
  function validCnpj(value) {
    const cnpj = digits(value);
    if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj)) return false;
    const calc = (base, weights) => {
      const sum = [...base].reduce((total, char, i) => total + Number(char) * weights[i], 0);
      const remainder = sum % 11;
      return remainder < 2 ? 0 : 11 - remainder;
    };
    const first = calc(cnpj.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    const second = calc(cnpj.slice(0, 12) + first, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    return first === Number(cnpj[12]) && second === Number(cnpj[13]);
  }
  function validateLead(lead) {
    if (!String(lead.name || '').trim()) return 'Informe o nome do lead.';
    if (!lead.phone && !lead.email) return 'Informe pelo menos telefone ou e-mail.';
    if (lead.phone && !normalizePhone(lead.phone)) return 'O telefone precisa ter DDD e 10 ou 11 dígitos.';
    if (lead.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) return 'O e-mail parece inválido.';
    if (lead.cpf && !validCpf(lead.cpf)) return 'O CPF informado não passou na validação dos dígitos.';
    if (lead.cnpj && !validCnpj(lead.cnpj)) return 'O CNPJ informado não passou na validação dos dígitos.';
    if (lead.cep && digits(lead.cep).length !== 8) return 'O CEP deve ter oito dígitos.';
    return '';
  }
  function normalizeLead(input) {
    const checklist = Object.fromEntries(CHECKLIST.map(([key]) => [key, Boolean(input.checklist?.[key])]));
    const calls = Array.isArray(input.calls) ? input.calls.slice(-100).map((item) => ({
      id: String(item.id || uid()).slice(0, 80), at: String(item.at || new Date().toISOString()).slice(0, 40),
      durationMinutes: Math.max(0, Math.min(1440, Number(item.durationMinutes) || 0)),
      result: String(item.result || '').slice(0, 60), nextAction: String(item.nextAction || '').slice(0, 300), note: String(item.note || '').slice(0, 500)
    })) : [];
    return {
      id: String(input.id || uid()).slice(0, 80), name: String(input.name || '').trim().slice(0, 120),
      phone: String(input.phone || '').trim().slice(0, 40), email: String(input.email || '').trim().slice(0, 160),
      cpf: String(input.cpf || '').trim().slice(0, 20), cnpj: String(input.cnpj || '').trim().slice(0, 20),
      company: String(input.company || '').trim().slice(0, 140), cep: String(input.cep || '').trim().slice(0, 12),
      street: String(input.street || '').trim().slice(0, 180), number: String(input.number || '').trim().slice(0, 30),
      complement: String(input.complement || '').trim().slice(0, 100), neighborhood: String(input.neighborhood || '').trim().slice(0, 100),
      city: String(input.city || '').trim().slice(0, 100), state: String(input.state || '').trim().slice(0, 2).toUpperCase(),
      stage: STAGES.includes(input.stage) ? input.stage : 'Novo', responsible: String(input.responsible || '').trim().slice(0, 100), notes: String(input.notes || '').trim().slice(0, 1500),
      checklist, calls, createdAt: String(input.createdAt || new Date().toISOString()).slice(0, 40), updatedAt: new Date().toISOString()
    };
  }
  async function saveVault() {
    if (!appState?.vaultCanWrite) {
      toast('O cofre local não está disponível; os dados do lead ou da anotação não foram salvos.', 'error');
      return false;
    }
    try {
      const result = await window.panelApi.vault.save({ leads, notes });
      if (!result?.ok) { toast('Não foi possível salvar no cofre cifrado. Os dados continuam na tela, mas não foram gravados.', 'error'); return false; }
      appState.vaultCanWrite = true;
      return true;
    } catch { toast('Falha ao gravar no cofre cifrado.', 'error'); return false; }
  }
  function fmt(value) {
    try { return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)); }
    catch { return '—'; }
  }
  function completedCount(lead) { return CHECKLIST.reduce((sum, [key]) => sum + (lead.checklist?.[key] ? 1 : 0), 0); }
  function renderLeadRows() {
    const host = $('#lead-list');
    if (!host) return;
    const query = leadQuery.trim().toLocaleLowerCase('pt-BR');
    const visible = leads.filter((lead) => `${lead.name} ${lead.phone} ${lead.email} ${lead.cpf} ${lead.cnpj} ${lead.company} ${lead.city}`.toLocaleLowerCase('pt-BR').includes(query));
    if (!visible.length) { host.innerHTML = `<div class="empty-inline">${leads.length ? 'Nenhum lead corresponde à busca.' : 'Nenhum lead cadastrado. Cadastre um lead ou importe um CSV.'}</div>`; return; }
    host.innerHTML = visible.map((lead) => {
      const done = completedCount(lead), calls = lead.calls?.length || 0;
      const address = [lead.city, lead.state].filter(Boolean).join('/');
      return `<article class="lead-card card"><div class="lead-main"><div><strong>${esc(lead.name)}</strong><div class="lead-meta">${esc(lead.phone || 'Sem telefone')}${lead.email ? ` · ${esc(lead.email)}` : ''}${lead.company ? ` · ${esc(lead.company)}` : ''}${address ? ` · ${esc(address)}` : ''}</div></div><span class="status ${lead.stage === 'Concluído' ? 'connected' : lead.stage === 'Aguardando documentos' ? 'open' : 'idle'}">${esc(lead.stage)}</span></div><div class="lead-progress"><span>Checklist ${done}/${CHECKLIST.length}</span><span>${calls} ligação(ões) registradas</span><span>Atualizado ${fmt(lead.updatedAt || lead.createdAt)}</span></div><div class="toolbar lead-actions"><button class="btn btn-small" data-action="sales-edit-lead" data-id="${esc(lead.id)}">Editar</button><button class="btn btn-small" data-action="sales-log-call" data-id="${esc(lead.id)}">Registrar ligação</button><button class="btn btn-small" data-action="sales-dial" data-id="${esc(lead.id)}" ${lead.phone ? '' : 'disabled'}>Ligar</button><button class="btn btn-small" data-action="sales-whatsapp" data-id="${esc(lead.id)}" ${lead.phone && appState?.accounts?.length ? '' : 'disabled'}>WhatsApp</button><button class="btn btn-danger btn-small" data-action="sales-delete-lead" data-id="${esc(lead.id)}">Remover</button></div></article>`;
    }).join('');
  }
  function renderLeads() {
    return `<div class="page-heading"><div><div class="eyebrow">OPERAÇÃO COMERCIAL LOCAL</div><h1>Leads</h1><p>Cadastro local cifrado, documentos pendentes, validação de contato e histórico manual de ligações.</p></div><div class="toolbar"><button class="btn btn-small" data-action="sales-import-csv">Importar CSV</button><button class="btn btn-primary" data-action="sales-add-lead">＋ Novo lead</button></div></div><div class="notice info"><span class="notice-icon">i</span><div><strong>Privacidade</strong>Os dados ficam no cofre local. Não registre diagnósticos, condições clínicas ou detalhes de saúde nas observações; a declaração de saúde deve seguir o processo oficial da empresa.</div></div><label class="response-search-label" for="lead-search">Buscar por nome, telefone, e-mail, CPF, CNPJ, empresa ou cidade</label><input id="lead-search" class="response-search" type="search" maxlength="120" placeholder="Digite para filtrar leads…" value="${esc(leadQuery)}"><input id="leads-csv-file" type="file" accept=".csv,text/csv" hidden><div id="lead-list" class="lead-list"></div>`;
  }
  function openLeadDialog(lead = null) {
    const checklist = lead?.checklist || {};
    const checks = CHECKLIST.map(([key, label]) => `<label class="checkbox-line"><input type="checkbox" id="lead-check-${key}" ${checklist[key] ? 'checked' : ''}> ${esc(label)}</label>`).join('');
    const stageOptions = STAGES.map((stage) => `<option ${stage === (lead?.stage || 'Novo') ? 'selected' : ''}>${esc(stage)}</option>`).join('');
    openDialog(`<h2>${lead ? 'Editar lead' : 'Novo lead'}</h2><p>Cadastre apenas os dados necessários ao atendimento. Não inclua informação clínica ou detalhes de saúde nas observações.</p><input id="lead-id" type="hidden" value="${esc(lead?.id || '')}"><div class="field-row"><div class="field"><label for="lead-name">Nome *</label><input id="lead-name" maxlength="120" value="${esc(lead?.name || '')}" autocomplete="off"></div><div class="field"><label for="lead-stage">Etapa</label><select id="lead-stage">${stageOptions}</select></div></div><div class="field-row"><div class="field"><label for="lead-phone">Telefone</label><input id="lead-phone" inputmode="tel" maxlength="40" value="${esc(lead?.phone || '')}" placeholder="(11) 91234-5678"></div><div class="field"><label for="lead-email">E-mail</label><input id="lead-email" type="email" maxlength="160" value="${esc(lead?.email || '')}"></div></div><div class="field-row"><div class="field"><label for="lead-cpf">CPF</label><input id="lead-cpf" inputmode="numeric" maxlength="20" value="${esc(lead?.cpf || '')}"></div><div class="field"><label for="lead-cnpj">CNPJ / MEI (se aplicável)</label><input id="lead-cnpj" inputmode="numeric" maxlength="20" value="${esc(lead?.cnpj || '')}"></div></div><div class="field"><label for="lead-company">Empresa / MEI</label><input id="lead-company" maxlength="140" value="${esc(lead?.company || '')}"></div><div class="field-row"><div class="field"><label for="lead-cep">CEP</label><input id="lead-cep" inputmode="numeric" maxlength="9" value="${esc(lead?.cep || '')}"><div class="field-help">Consulta opcional ao ViaCEP; o endereço também pode ser preenchido manualmente.</div></div><div class="field field-align-end"><button type="button" class="btn btn-small" data-action="sales-lookup-cep">Consultar CEP</button></div></div><div class="field-row"><div class="field"><label for="lead-street">Logradouro</label><input id="lead-street" maxlength="180" value="${esc(lead?.street || '')}"></div><div class="field"><label for="lead-number">Número</label><input id="lead-number" maxlength="30" value="${esc(lead?.number || '')}"></div></div><div class="field-row"><div class="field"><label for="lead-complement">Complemento</label><input id="lead-complement" maxlength="100" value="${esc(lead?.complement || '')}"></div><div class="field"><label for="lead-neighborhood">Bairro</label><input id="lead-neighborhood" maxlength="100" value="${esc(lead?.neighborhood || '')}"></div></div><div class="field-row"><div class="field"><label for="lead-city">Cidade</label><input id="lead-city" maxlength="100" value="${esc(lead?.city || '')}"></div><div class="field"><label for="lead-state">UF</label><input id="lead-state" maxlength="2" value="${esc(lead?.state || '')}"></div></div><section class="checklist-box"><strong>Checklist documental e de elegibilidade</strong><div class="checklist-grid">${checks}</div><p class="field-help">O item de declaração de saúde registra somente o encaminhamento ao processo oficial; não registra resposta nem condição médica.</p></section><div class="field"><label for="lead-notes">Observações comerciais</label><textarea id="lead-notes" maxlength="1500" placeholder="Somente contexto comercial necessário; não inclua dados de saúde.">${esc(lead?.notes || '')}</textarea></div><div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancelar</button><button class="btn btn-primary" data-action="sales-save-lead">Salvar lead</button></div>`);
    $('#lead-name')?.focus();
  }
  function leadFromForm() {
    const id = $('#lead-id')?.value || '';
    const prior = leads.find((item) => item.id === id);
    const checklist = Object.fromEntries(CHECKLIST.map(([key]) => [key, Boolean($(`#lead-check-${key}`)?.checked)]));
    return normalizeLead({
      ...prior, id: id || uid(), name: $('#lead-name')?.value, stage: $('#lead-stage')?.value,
      phone: $('#lead-phone')?.value, email: $('#lead-email')?.value, cpf: $('#lead-cpf')?.value,
      cnpj: $('#lead-cnpj')?.value, company: $('#lead-company')?.value, responsible: $('#lead-responsible')?.value, cep: $('#lead-cep')?.value,
      street: $('#lead-street')?.value, number: $('#lead-number')?.value, complement: $('#lead-complement')?.value,
      neighborhood: $('#lead-neighborhood')?.value, city: $('#lead-city')?.value, state: $('#lead-state')?.value,
      checklist, notes: $('#lead-notes')?.value, calls: prior?.calls || [], createdAt: prior?.createdAt || new Date().toISOString()
    });
  }
  function parseCsv(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    if (text.length > 5 * 1024 * 1024) throw new Error('O CSV excede 5 MB.');
    const firstLine = text.split(/\r?\n/, 1)[0] || '';
    const delimiter = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
    const rows = [];
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (quoted) {
        if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (char === '"') quoted = false;
        else cell += char;
      } else if (char === '"' && cell.length === 0) quoted = true;
      else if (char === delimiter) { row.push(cell); cell = ''; }
      else if (char === '\n' || char === '\r') {
        if (char === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); cell = '';
        if (row.some((item) => item.trim())) rows.push(row);
        row = [];
      } else cell += char;
      if (rows.length > 10000) throw new Error('O CSV excede o limite de 10 mil linhas.');
    }
    row.push(cell);
    if (row.some((item) => item.trim())) rows.push(row);
    if (rows.length < 2) throw new Error('O arquivo precisa ter cabeçalho e pelo menos uma linha.');
    const headers = rows[0].map((item, i) => (item.trim() || `Coluna ${i + 1}`).slice(0, 80));
    return { headers, rows: rows.slice(1).map((cells) => headers.map((_, i) => String(cells[i] || '').trim())) };
  }
  function suggestedHeader(field, headers) {
    const aliases = {
      name: ['nome', 'lead', 'cliente', 'name'], phone: ['telefone', 'celular', 'whatsapp', 'fone', 'phone'],
      email: ['email', 'e-mail', 'correo'], cpf: ['cpf'], cnpj: ['cnpj', 'mei'], company: ['empresa', 'company', 'razao social'], cep: ['cep', 'postal']
    }[field] || [];
    return headers.find((header) => aliases.some((alias) => header.toLocaleLowerCase('pt-BR').includes(alias))) || '';
  }
  function openCsvMapping() {
    if (!pendingCsv) return;
    const fields = [['name', 'Nome'], ['phone', 'Telefone'], ['email', 'E-mail'], ['cpf', 'CPF'], ['cnpj', 'CNPJ/MEI'], ['company', 'Empresa'], ['cep', 'CEP']];
    const mapper = fields.map(([field, label]) => {
      const selected = suggestedHeader(field, pendingCsv.headers);
      return `<div class="field"><label for="csv-map-${field}">${label}</label><select id="csv-map-${field}"><option value="">Ignorar coluna</option>${pendingCsv.headers.map((header) => `<option value="${esc(header)}" ${header === selected ? 'selected' : ''}>${esc(header)}</option>`).join('')}</select></div>`;
    }).join('');
    openDialog(`<h2>Mapear colunas do CSV</h2><p>Escolha a coluna correspondente a cada campo. Linhas inválidas e duplicadas serão ignoradas e contabilizadas; o arquivo é processado localmente.</p><div class="csv-mapping-grid">${mapper}</div><div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancelar</button><button class="btn btn-primary" data-action="sales-confirm-csv">Validar e importar</button></div>`);
  }
  async function importCsv() {
    if (!pendingCsv) return;
    const mapping = Object.fromEntries(['name', 'phone', 'email', 'cpf', 'cnpj', 'company', 'cep'].map((field) => [field, $(`#csv-map-${field}`)?.value || '']));
    if (!mapping.name) { toast('Mapeie ao menos a coluna Nome.', 'error'); return; }
    const index = Object.fromEntries(Object.entries(mapping).map(([key, header]) => [key, pendingCsv.headers.indexOf(header)]));
    let imported = 0, invalid = 0, duplicate = 0, full = 0;
    const known = new Set();
    for (const row of pendingCsv.rows) {
      if (leads.length >= MAX_LEADS) { full++; continue; }
      const candidate = normalizeLead(Object.fromEntries(Object.entries(index).filter(([, i]) => i >= 0).map(([key, i]) => [key, row[i] || ''])));
      const invalidReason = validateLead(candidate);
      if (invalidReason) { invalid++; continue; }
      const key = duplicateKey(candidate);
      const compound = [key.phone && `p:${key.phone}`, key.cpf && `c:${key.cpf}`, key.email && `e:${key.email}`].filter(Boolean);
      if (findDuplicate(candidate) || compound.some((part) => known.has(part))) { duplicate++; continue; }
      compound.forEach((part) => known.add(part));
      leads.unshift(candidate); imported++;
    }
    pendingCsv = null; closeDialog();
    if (imported) await saveVault();
    renderLeadRows();
    toast(`Importação finalizada: ${imported} importado(s), ${invalid} inválido(s), ${duplicate} duplicado(s)${full ? `, ${full} não importado(s) por limite de ${MAX_LEADS} leads` : ''}.`, invalid || duplicate || full ? 'warn' : '');
  }
  function datetimeLocalNow() {
    const date = new Date(); date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
    return date.toISOString().slice(0, 16);
  }
  function openCallDialog(lead) {
    openDialog(`<h2>Registrar ligação</h2><p>Registro manual para ${esc(lead.name)}. A duração e o resultado não são lidos automaticamente de um softphone.</p><input id="call-lead-id" type="hidden" value="${esc(lead.id)}"><div class="field-row"><div class="field"><label for="call-at">Data e hora</label><input id="call-at" type="datetime-local" value="${datetimeLocalNow()}"></div><div class="field"><label for="call-duration">Duração (minutos)</label><input id="call-duration" type="number" min="0" max="1440" value="0"></div></div><div class="field"><label for="call-result">Resultado</label><select id="call-result"><option>Atendida</option><option>Não atendeu</option><option>Caixa postal</option><option>Retornar depois</option><option>Outro</option></select></div><div class="field"><label for="call-next-action">Próxima ação</label><input id="call-next-action" maxlength="300" placeholder="Ex.: enviar documentos aprovados / retornar"></div><div class="field"><label for="call-note">Observação comercial</label><textarea id="call-note" maxlength="500" placeholder="Não inclua dados clínicos ou de saúde."></textarea></div><div class="dialog-actions"><button class="btn" data-action="close-dialog">Cancelar</button><button class="btn btn-primary" data-action="sales-save-call">Salvar registro</button></div>`);
  }
  function renderStickyCards() {
    const query = noteQuery.trim().toLocaleLowerCase('pt-BR');
    const visible = notes.filter((note) => `${note.title} ${note.body}`.toLocaleLowerCase('pt-BR').includes(query));
    if (!visible.length) return `<div class="empty-inline">${notes.length ? 'Nenhuma anotação corresponde à busca.' : 'Nenhuma nota ainda. Crie um cartão ou abra um arquivo .txt.'}</div>`;
    const writable = Boolean(appState?.vaultCanWrite);
    return visible.map((note) => `<article class="sticky-note sticky-${NOTE_COLORS.includes(note.color) ? note.color : 'yellow'}" data-note-card data-id="${esc(note.id)}">
      <header class="sticky-note-head"><span class="sticky-pin" aria-hidden="true">●</span><input class="sticky-note-title" data-note-title maxlength="120" aria-label="Título da nota" value="${esc(note.title)}" ${writable ? '' : 'readonly'}><small class="sticky-updated">${esc(fmt(note.updatedAt))}</small></header>
      <textarea class="sticky-note-body" data-note-body maxlength="10000" aria-label="Texto da nota" placeholder="Escreva aqui…" ${writable ? '' : 'readonly'}>${esc(note.body)}</textarea>
      <footer class="sticky-note-actions"><button class="btn btn-small" data-action="sales-save-note" data-id="${esc(note.id)}" ${writable ? '' : 'disabled'}>Salvar</button><button class="btn btn-small" data-action="sales-export-note-txt" data-id="${esc(note.id)}">Salvar .txt</button><button class="btn btn-small" data-action="sales-cycle-note-color" data-id="${esc(note.id)}" aria-label="Mudar cor da nota" title="Mudar cor" ${writable ? '' : 'disabled'}>Cor</button><button class="btn btn-danger btn-small" data-action="sales-delete-note" data-id="${esc(note.id)}" ${writable ? '' : 'disabled'}>Excluir</button></footer>
    </article>`).join('');
  }
  function renderNotes() {
    const writable = Boolean(appState?.vaultCanWrite);
    return `<div class="page-heading"><div><div class="eyebrow">ANOTAÇÕES LOCAIS</div><h1>Notas autoadesivas</h1><p>Notas em cartões coloridos, guardadas no cofre cifrado. Não escreva dados de saúde ou informações desnecessárias.</p></div><div class="toolbar"><button class="btn" data-action="sales-open-txt-note" ${writable ? '' : 'disabled'}>Abrir .txt</button><button class="btn btn-primary" data-action="sales-add-note" ${writable ? '' : 'disabled'}>＋ Nova nota</button></div></div>
      <div class="notice info"><span class="notice-icon">i</span><div><strong>Arquivos de texto</strong>Abra um .txt como novo cartão ou exporte cada nota para .txt. As alterações no cartão são salvas automaticamente após uma pausa, ou pelo botão Salvar.</div></div>
      <input id="note-search" class="response-search" type="search" maxlength="120" placeholder="Buscar nas notas…" value="${esc(noteQuery)}"><div id="note-list" class="sticky-grid">${renderStickyCards()}</div>`;
  }
  function formatCalc(value) {
    if (!Number.isFinite(value)) return 'Erro';
    return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 10 }).format(value);
  }
  function calcDisplayText() {
    if (calcState.display === 'Error') return 'Erro';
    const trailingDecimal = calcState.display.endsWith('.');
    const numeric = Number(calcState.display);
    if (!Number.isFinite(numeric)) return 'Erro';
    const formatted = formatCalc(numeric);
    return trailingDecimal && !formatted.includes(',') ? `${formatted},` : formatted;
  }
  function calcNumber() { return Number(calcState.display); }
  function roundedCalc(value) {
    if (!Number.isFinite(value)) throw new Error('O resultado não é um número válido.');
    const rounded = Number(value.toPrecision(12));
    return Object.is(rounded, -0) ? 0 : rounded;
  }
  function applyCalcOperator(left, operator, right) {
    if (operator === 'add') return left + right;
    if (operator === 'subtract') return left - right;
    if (operator === 'multiply') return left * right;
    if (operator === 'divide') { if (right === 0) throw new Error('Não é possível dividir por zero.'); return left / right; }
    throw new Error('Operação inválida.');
  }
  function setCalcError(message) {
    calcState.display = 'Error'; calcState.accumulator = null; calcState.operator = null; calcState.waiting = true;
    calcState.message = message || 'Operação inválida.'; updateCalculatorUi();
  }
  function updateCalculatorUi() {
    const display = $('#calculator-display'); if (display) display.textContent = calcDisplayText();
    const expression = $('#calculator-expression-preview');
    if (expression) expression.textContent = calcState.operator && calcState.accumulator !== null ? `${formatCalc(calcState.accumulator)} ${({ add: '+', subtract: '−', multiply: '×', divide: '÷' })[calcState.operator]}` : '';
    const status = $('#calculator-status'); if (status) status.textContent = calcState.message;
    const memory = $('#calculator-memory-indicator'); if (memory) memory.textContent = calcState.memory !== 0 ? 'M' : '';
    const hasMemory = calcState.memory !== 0;
    document.querySelectorAll('[data-memory="mc"], [data-memory="mr"], [data-action="sales-calc-memory-menu"]').forEach((button) => { button.disabled = !hasMemory; });
    const history = $('#calculator-history-list');
    if (history) history.innerHTML = calcState.history.length ? calcState.history.map((item, index) => `<button class="calculator-history-item" data-action="sales-calc-history-recall" data-value="${esc(item.value)}"><small>${esc(item.expression)}</small><strong>${esc(item.result)}</strong></button>`).join('') : '<div class="empty-inline">Ainda não há cálculos.</div>';
  }
  function renderCalculator() {
    const keys = [
      ['percent', '%', 'sales-calc-percent', ''], ['clear-entry', 'CE', 'sales-calc-clear-entry', ''], ['clear', 'C', 'sales-calc-clear', ''], ['backspace', '⌫', 'sales-calc-backspace', ''],
      ['reciprocal', '¹/x', 'sales-calc-unary', 'data-unary="reciprocal"'], ['square', 'x²', 'sales-calc-unary', 'data-unary="square"'], ['sqrt', '²√x', 'sales-calc-unary', 'data-unary="sqrt"'], ['divide', '÷', 'sales-calc-operator', 'data-value="divide"'],
      ['7', '7', 'sales-calc-digit', 'data-value="7"'], ['8', '8', 'sales-calc-digit', 'data-value="8"'], ['9', '9', 'sales-calc-digit', 'data-value="9"'], ['multiply', '×', 'sales-calc-operator', 'data-value="multiply"'],
      ['4', '4', 'sales-calc-digit', 'data-value="4"'], ['5', '5', 'sales-calc-digit', 'data-value="5"'], ['6', '6', 'sales-calc-digit', 'data-value="6"'], ['subtract', '−', 'sales-calc-operator', 'data-value="subtract"'],
      ['1', '1', 'sales-calc-digit', 'data-value="1"'], ['2', '2', 'sales-calc-digit', 'data-value="2"'], ['3', '3', 'sales-calc-digit', 'data-value="3"'], ['add', '+', 'sales-calc-operator', 'data-value="add"'],
      ['sign', '＋/−', 'sales-calc-unary', 'data-unary="sign"'], ['0', '0', 'sales-calc-digit', 'data-value="0"'], ['decimal', ',', 'sales-calc-decimal', ''], ['equals', '=', 'sales-calc-equals', 'key-equals']
    ];
    const keyButtons = keys.map(([key, label, action, attr]) => `<button type="button" class="calculator-key ${key} ${key === 'equals' ? 'primary' : ''}" data-action="${action}" ${attr} aria-label="${esc(label)}">${label}</button>`).join('');
    const memoryButtons = [['mc', 'MC'], ['mr', 'MR'], ['mplus', 'M+'], ['mminus', 'M−'], ['ms', 'MS'], ['memory', 'M ▾']].map(([cmd, label]) => `<button type="button" data-action="${cmd === 'memory' ? 'sales-calc-memory-menu' : 'sales-calc-memory'}" ${cmd === 'memory' ? 'title="Valor armazenado na memória"' : `data-memory="${cmd}"`} ${cmd === 'memory' ? (calcState.memory === 0 ? 'disabled' : '') : (['mc','mr'].includes(cmd) && calcState.memory === 0 ? 'disabled' : '')}>${label}</button>`).join('');
    return `<div class="page-heading"><div><div class="eyebrow">FERRAMENTAS DE APOIO</div><h1>Calculadora</h1><p>Calculadora padrão com teclado, porcentagem, operações, memória e histórico. Os resultados são aritméticos gerais, não uma cotação de plano.</p></div></div>
      <section class="calculator-shell"><div class="calculator-card"><div class="calculator-heading"><span>Padrão</span><button type="button" class="calculator-history-toggle" data-action="sales-calc-history" aria-expanded="${calcState.showHistory}" title="Histórico">◷</button></div><div class="calculator-expression" id="calculator-expression-preview"></div><div class="calculator-display-row"><span id="calculator-memory-indicator" class="calculator-memory-indicator"></span><output id="calculator-display" class="calculator-display" aria-live="polite">${calcDisplayText()}</output></div><div class="calculator-memory-row">${memoryButtons}</div><div class="calculator-keypad">${keyButtons}</div><div id="calculator-status" class="calculator-status" aria-live="polite"></div></div>
      <aside id="calculator-history" class="calculator-history" ${calcState.showHistory ? '' : 'hidden'}><div class="calculator-history-head"><strong>Histórico</strong><button type="button" class="btn btn-small" data-action="sales-calc-history-clear">Limpar</button></div><div id="calculator-history-list"></div></aside></section>
      <section class="card setting-card quote-pending"><h2>Proposta rápida Smart Up</h2><p>A calculadora padrão acima é só aritmética. Para cotar Smart Up (total e parcial, por pessoa e 1ª mensalidade) com a tabela do CRM e resumo pronto para o WhatsApp, use a Proposta rápida.</p><button class="btn btn-primary btn-small" type="button" data-page="proposal-calc">Abrir Proposta rápida</button></section>`;
  }
  function calcDigit(value) {
    if (calcState.display === 'Error') { calcState.display = '0'; calcState.message = ''; }
    if (calcState.waiting) { calcState.display = value; calcState.waiting = false; }
    else if (calcState.display.replace(/\D/g, '').length < 16) calcState.display = calcState.display === '0' ? value : calcState.display + value;
    updateCalculatorUi();
  }
  function calcDecimal() {
    if (calcState.display === 'Error' || calcState.waiting) { calcState.display = '0.'; calcState.waiting = false; calcState.message = ''; }
    else if (!calcState.display.includes('.')) calcState.display += '.';
    updateCalculatorUi();
  }
  function calcOperator(operator) {
    if (calcState.display === 'Error') return;
    const current = calcNumber();
    try {
      if (calcState.operator && !calcState.waiting) {
        const result = roundedCalc(applyCalcOperator(calcState.accumulator, calcState.operator, current));
        calcState.display = String(result); calcState.accumulator = result;
      } else if (calcState.accumulator === null) calcState.accumulator = current;
      calcState.operator = operator; calcState.waiting = true; calcState.lastOperator = null; calcState.message = '';
    } catch (error) { setCalcError(error.message); return; }
    updateCalculatorUi();
  }
  function calcEquals() {
    if (calcState.display === 'Error') return;
    let operator = calcState.operator, left = calcState.accumulator, right = calcNumber();
    if (!operator && calcState.lastOperator) { operator = calcState.lastOperator; left = right; right = calcState.lastOperand; }
    if (!operator || left === null) return;
    if (calcState.waiting && calcState.operator) right = left;
    try {
      const result = roundedCalc(applyCalcOperator(left, operator, right));
      const symbol = ({ add: '+', subtract: '−', multiply: '×', divide: '÷' })[operator];
      calcState.history.unshift({ expression: `${formatCalc(left)} ${symbol} ${formatCalc(right)}`, result: formatCalc(result), value: String(result) });
      calcState.history = calcState.history.slice(0, 100); calcState.display = String(result); calcState.accumulator = null;
      calcState.lastOperator = operator; calcState.lastOperand = right; calcState.operator = null; calcState.waiting = true; calcState.message = '';
    } catch (error) { setCalcError(error.message); return; }
    updateCalculatorUi();
  }
  function calcUnary(kind) {
    if (calcState.display === 'Error') return;
    const value = calcNumber(); let result;
    if (kind === 'sign') result = -value;
    else if (kind === 'square') result = value * value;
    else if (kind === 'sqrt') { if (value < 0) { setCalcError('Não é possível calcular a raiz de um número negativo.'); return; } result = Math.sqrt(value); }
    else if (kind === 'reciprocal') { if (value === 0) { setCalcError('Não é possível dividir por zero.'); return; } result = 1 / value; }
    try { calcState.display = String(roundedCalc(result)); calcState.waiting = !calcState.operator; calcState.message = ''; updateCalculatorUi(); }
    catch (error) { setCalcError(error.message); }
  }
  function calcPercent() {
    if (calcState.display === 'Error') return;
    const value = calcNumber(); let result = value / 100;
    if (calcState.accumulator !== null && calcState.operator) result = ['add', 'subtract'].includes(calcState.operator) ? calcState.accumulator * value / 100 : value / 100;
    try { calcState.display = String(roundedCalc(result)); calcState.waiting = !calcState.operator; calcState.message = ''; updateCalculatorUi(); }
    catch (error) { setCalcError(error.message); }
  }
  function calcClearEntry() { calcState.display = '0'; calcState.waiting = true; calcState.message = ''; updateCalculatorUi(); }
  function calcClear() { calcState.display = '0'; calcState.accumulator = null; calcState.operator = null; calcState.waiting = true; calcState.lastOperator = null; calcState.lastOperand = null; calcState.message = ''; updateCalculatorUi(); }
  function calcBackspace() {
    if (calcState.waiting || calcState.display === 'Error') return;
    calcState.display = calcState.display.length <= 1 || (calcState.display.length === 2 && calcState.display.startsWith('-')) ? '0' : calcState.display.slice(0, -1);
    updateCalculatorUi();
  }
  function calcMemory(command) {
    if (calcState.display === 'Error' && command !== 'mc') return;
    const value = calcNumber();
    if (command === 'mc') calcState.memory = 0;
    else if (command === 'mr') { calcState.display = String(calcState.memory); calcState.waiting = true; }
    else if (command === 'ms') calcState.memory = value;
    else if (command === 'mplus') calcState.memory = roundedCalc(calcState.memory + value);
    else if (command === 'mminus') calcState.memory = roundedCalc(calcState.memory - value);
    updateCalculatorUi();
  }
  function createStickyNote(title = 'Nova anotação', body = '') {
    const note = { id: uid(), title: String(title || 'Nova anotação').trim().slice(0, 120) || 'Nova anotação', body: String(body || '').slice(0, 10000), color: NOTE_COLORS[notes.length % NOTE_COLORS.length], updatedAt: new Date().toISOString() };
    notes.unshift(note); return note;
  }
  async function persistStickyCard(card, notify = false) {
    if (!card || !appState?.vaultCanWrite) return false;
    const note = notes.find((item) => item.id === card.dataset.id); if (!note) return false;
    const title = (card.querySelector('[data-note-title]')?.value || '').trim();
    if (!title) { if (notify) toast('A nota precisa ter um título.', 'error'); return false; }
    note.title = title.slice(0, 120); note.body = (card.querySelector('[data-note-body]')?.value || '').slice(0, 10000); note.updatedAt = new Date().toISOString();
    const saved = await saveVault();
    const stamp = card.querySelector('.sticky-updated'); if (stamp) stamp.textContent = `Salva ${fmt(note.updatedAt)}`;
    if (saved && notify) toast('Nota salva no cofre cifrado.');
    return saved;
  }
  function scheduleStickySave(target) {
    const card = target.closest('[data-note-card]'); if (!card || !appState?.vaultCanWrite) return;
    const id = card.dataset.id; clearTimeout(noteSaveTimers.get(id));
    noteSaveTimers.set(id, setTimeout(() => { noteSaveTimers.delete(id); void persistStickyCard(card, false); }, 700));
  }
  async function openTextNote() {
    if (notes.length >= MAX_NOTES) { toast(`Limite de ${MAX_NOTES} notas atingido.`, 'error'); return; }
    try {
      const result = await window.panelApi.tools.openText();
      if (!result?.ok) { if (result?.reason === 'text_too_large') toast('O arquivo .txt excede o limite de 10 mil caracteres.', 'warn'); else if (result?.reason !== 'cancelled') toast('Não foi possível abrir o arquivo .txt.', 'error'); return; }
      createStickyNote(result.title || 'Anotação importada', result.content || '');
      const saved = await saveVault(); if (appState?.page === 'notes') $('#page-content').innerHTML = renderNotes();
      if (saved) toast('Arquivo .txt importado como nota autoadesiva.');
    } catch { toast('Não foi possível abrir o arquivo .txt.', 'error'); }
  }
  async function exportTextNote(button) {
    const card = button.closest('[data-note-card]'), id = button.dataset.id || card?.dataset.id, note = notes.find((item) => item.id === id);
    if (!note) return;
    const title = (card?.querySelector('[data-note-title]')?.value || note.title).trim() || 'Anotação';
    const body = card?.querySelector('[data-note-body]')?.value ?? note.body;
    try {
      const result = await window.panelApi.tools.saveText(title, body);
      if (result?.ok) toast('Nota exportada como arquivo .txt.');
      else if (result?.reason !== 'cancelled') toast(result?.reason === 'text_too_large' ? 'O texto ultrapassa 10 mil caracteres.' : 'Não foi possível salvar o arquivo .txt.', 'error');
    } catch { toast('Não foi possível salvar o arquivo .txt.', 'error'); }
  }
  async function addStickyNote() {
    if (notes.length >= MAX_NOTES) { toast(`Limite de ${MAX_NOTES} notas atingido.`, 'error'); return; }
    const note = createStickyNote(); const saved = await saveVault();
    if (appState?.page === 'notes') $('#page-content').innerHTML = renderNotes();
    const title = document.querySelector(`[data-note-card][data-id="${note.id}"] [data-note-title]`); title?.focus(); title?.select();
    if (saved) toast('Nota autoadesiva criada.');
  }
  function toggleCalculatorHistory() {
    calcState.showHistory = !calcState.showHistory;
    const pane = $('#calculator-history'); if (pane) pane.hidden = !calcState.showHistory;
    document.querySelectorAll('[data-action="sales-calc-history"]').forEach((button) => button.setAttribute('aria-expanded', String(calcState.showHistory)));
    updateCalculatorUi();
  }
  function calculateExpression(source) {
    const input = String(source || '').trim().replace(/,/g, '.');
    if (!input || input.length > 100 || !/^[0-9.+\-*/()\s]+$/.test(input)) throw new Error('Use apenas números, parênteses e +, −, ×, ÷.');
    const tokens = input.match(/\d+(?:\.\d*)?|\.\d+|[()+\-*/]/g) || [];
    if (tokens.join('').replace(/\s/g, '') !== input.replace(/\s/g, '')) throw new Error('Confira a expressão e tente novamente.');
    let position = 0;
    const peek = () => tokens[position];
    const take = () => tokens[position++];
    const expression = () => { let value = term(); while (peek() === '+' || peek() === '-') { const op = take(); const right = term(); value = op === '+' ? value + right : value - right; } return value; };
    const term = () => { let value = unary(); while (peek() === '*' || peek() === '/') { const op = take(); const right = unary(); if (op === '/' && right === 0) throw new Error('Não é possível dividir por zero.'); value = op === '*' ? value * right : value / right; } return value; };
    const unary = () => peek() === '+' ? (take(), unary()) : peek() === '-' ? (take(), -unary()) : primary();
    const primary = () => {
      if (peek() === '(') { take(); const value = expression(); if (take() !== ')') throw new Error('Confira os parênteses.'); return value; }
      const token = take(); if (!token || !/^\d+(?:\.\d*)?$|^\.\d+$/.test(token)) throw new Error('Expressão incompleta.');
      return Number(token);
    };
    const value = expression();
    if (position !== tokens.length || !Number.isFinite(value)) throw new Error('Expressão inválida ou resultado fora do limite.');
    return value;
  }
  function csvFileChanged(file) {
    if (!file) return;
    file.text().then((text) => { pendingCsv = parseCsv(text); openCsvMapping(); }).catch((error) => toast(error.message || 'Não foi possível ler o CSV.', 'error'));
  }
  async function lookupCep() {
    const cep = digits($('#lead-cep')?.value);
    if (cep.length !== 8) { toast('Digite um CEP com oito dígitos.', 'error'); return; }
    const button = $('[data-action="sales-lookup-cep"]'); if (button) button.disabled = true;
    try {
      const result = await window.panelApi.tools.lookupCep(cep);
      if (!result?.ok) { toast(result?.reason === 'not_found' ? 'CEP não encontrado. Você pode preencher o endereço manualmente.' : 'Não foi possível consultar o CEP. Você pode preencher o endereço manualmente.', 'warn'); return; }
      $('#lead-street').value = result.address.logradouro || '';
      $('#lead-complement').value = result.address.complemento || '';
      $('#lead-neighborhood').value = result.address.bairro || '';
      $('#lead-city').value = result.address.localidade || '';
      $('#lead-state').value = result.address.uf || '';
      toast('Endereço preenchido pelo ViaCEP. Confira os dados antes de salvar.');
    } catch { toast('Falha na consulta ao ViaCEP. O preenchimento manual continua disponível.', 'warn'); }
    finally { if (button) button.disabled = false; }
  }
  function commandItems() {
    return [
      ['leads', 'Abrir leads', 'lead cadastro cliente'], ['new-lead', 'Novo lead', 'lead cliente adicionar'], ['official', 'Abrir consultas oficiais', 'cnpj receita gov mei hapvida'],
      ['find-lead', 'Buscar lead', 'lead localizar'], ['notes', 'Abrir bloco de anotações', 'notas bloco'],
      ['new-note', 'Nova anotação', 'nota criar'], ['calculator', 'Abrir calculadora', 'calcular conta'],
      ['responses', 'Buscar script / resposta rápida', 'script resposta modelo'], ['new-task', 'Nova tarefa / lembrete', 'tarefa lembrete retorno'],
      ['workspace', 'Abrir Central WhatsApp', 'whatsapp sessão'], ['direct-chat', 'Abrir conversa por telefone', 'whatsapp telefone conversa'],
      ['focus', 'Ativar ou sair do modo foco', 'foco concentração']
    ];
  }
  function renderCommands(query = '') {
    const host = $('#command-results'); if (!host) return;
    const term = query.trim().toLocaleLowerCase('pt-BR');
    const items = commandItems().filter((item) => item.slice(1).join(' ').toLocaleLowerCase('pt-BR').includes(term));
    host.innerHTML = items.length ? items.map(([id, label, description], index) => `<button class="command-result" type="button" data-action="sales-command" data-command="${id}" ${index === 0 ? 'aria-selected="true"' : ''}><strong>${esc(label)}</strong><small>${esc(description)}</small><kbd>${index === 0 ? 'Enter' : ''}</kbd></button>`).join('') : '<div class="empty-inline">Nenhum comando encontrado.</div>';
  }
  function openCommandPalette() {
    const dlg = $('#command-dialog');
    if (!dlg) return;
    $('#command-search').value = '';
    renderCommands();
    dlg.showModal();
    $('#command-search').focus();
  }
  function closeCommandPalette() { const dlg = $('#command-dialog'); if (dlg?.open) dlg.close(); }
  function navigate(page) { document.querySelector(`.nav-item[data-page="${page}"]`)?.click(); }
  function toggleFocus(force) {
    const next = typeof force === 'boolean' ? force : !focusMode;
    if (next === focusMode) return;
    const reopenSelected = next && Boolean(appState?.workspaceCollapsed && appState?.selectedAccountId);
    focusMode = next;
    if (appState) appState.focusMode = focusMode;
    if (focusMode && appState?.page !== 'workspace') navigate('workspace');
    if (focusMode && appState) { appState.workspaceCollapsed = false; try { localStorage.setItem('workspace-collapsed', 'false'); } catch {} }
    if (reopenSelected) setTimeout(() => navigate('workspace'), 0);
    document.body.classList.toggle('focus-mode', focusMode);
    const exit = $('#focus-exit'); if (exit) exit.hidden = !focusMode;
    window.panelApi.layout.setChrome({ sidebarCollapsed: Boolean(appState?.sidebarCollapsed), topbarCollapsed: Boolean(appState?.topbarCollapsed), workspaceToolsCollapsed: Boolean(appState?.workspaceToolsCollapsed), focusMode }).catch(() => {});
    if (focusMode) toast('Modo foco ativo. Pressione Esc ou use “Sair do foco” para voltar.');
  }
  function runCommand(command, state) {
    closeCommandPalette();
    if (command === 'leads') navigate('leads');
    else if (command === 'official') navigate('official');
    else if (command === 'new-lead') { navigate('leads'); setTimeout(() => openLeadDialog(), 80); }
    else if (command === 'find-lead') { navigate('leads'); setTimeout(() => $('#lead-search')?.focus(), 80); }
    else if (command === 'notes') navigate('notes');
    else if (command === 'new-note') { navigate('notes'); setTimeout(() => document.querySelector('[data-action="sales-add-note"]')?.click(), 80); }
    else if (command === 'calculator') navigate('calculator');
    else if (command === 'responses') { navigate('responses'); setTimeout(() => $('#response-search')?.focus(), 80); }
    else if (command === 'new-task') document.querySelector('[data-page="reminders"]')?.click(), setTimeout(() => document.querySelector('[data-action="add-reminder"]')?.click(), 80);
    else if (command === 'workspace') navigate('workspace');
    else if (command === 'direct-chat') document.querySelector('[data-action="open-phone-dialog"]')?.click();
    else if (command === 'focus') toggleFocus();
  }
  async function handleAction(action, button, state) {
    if (!action?.startsWith('sales-')) return false;
    const id = button?.dataset.id || '';
    if (['sales-save-lead', 'sales-delete-lead', 'sales-confirm-csv', 'sales-save-call', 'sales-add-note', 'sales-open-txt-note', 'sales-save-note', 'sales-cycle-note-color', 'sales-delete-note'].includes(action) && !state?.vaultCanWrite) { toast('O cofre cifrado está indisponível; não alterei os dados. Verifique o armazenamento seguro ou restaure um backup.', 'error'); return true; }
    if (action === 'sales-open-command') { openCommandPalette(); return true; }
    if (action === 'sales-exit-focus') { toggleFocus(false); return true; }
    if (action === 'sales-command') { runCommand(button.dataset.command, state); return true; }
    if (action === 'sales-add-lead') { openLeadDialog(); return true; }
    if (action === 'sales-import-csv') { $('#leads-csv-file')?.click(); return true; }
    if (action === 'sales-edit-lead') { const lead = leads.find((item) => item.id === id); if (lead) openLeadDialog(lead); return true; }
    if (action === 'sales-save-lead') {
      const lead = leadFromForm(), invalid = validateLead(lead);
      if (invalid) { toast(invalid, 'error'); return true; }
      const duplicate = findDuplicate(lead, $('#lead-id')?.value || '');
      if (duplicate) { toast(`Possível duplicata: “${duplicate.name}” já usa o mesmo telefone, CPF ou e-mail.`, 'error'); return true; }
      const index = leads.findIndex((item) => item.id === lead.id);
      if (index >= 0) leads[index] = lead; else if (leads.length < MAX_LEADS) leads.unshift(lead); else { toast(`Limite de ${MAX_LEADS} leads atingido.`, 'error'); return true; }
      const saved = await saveVault(); closeDialog(); renderLeadRows(); if (saved) toast('Lead salvo no cofre local cifrado.'); return true;
    }
    if (action === 'sales-delete-lead') {
      const lead = leads.find((item) => item.id === id); if (!lead || !confirm(`Remover localmente o lead “${lead.name}” e seus registros de ligação?`)) return true;
      leads = leads.filter((item) => item.id !== id); const saved = await saveVault(); renderLeadRows(); if (saved) toast('Lead removido do cofre local.'); return true;
    }
    if (action === 'sales-lookup-cep') { await lookupCep(); return true; }
    if (action === 'sales-dial') {
      const lead = leads.find((item) => item.id === id); if (!lead?.phone) return true;
      try { const result = await window.panelApi.tools.dial(lead.phone); toast(result?.ok ? 'Solicitação encaminhada ao aplicativo padrão de chamadas do sistema.' : 'Não foi possível abrir um discador para este número.', result?.ok ? '' : 'warn'); }
      catch { toast('Nenhum aplicativo de chamadas respondeu ao link tel:.', 'warn'); }
      return true;
    }
    if (action === 'sales-whatsapp') {
      const lead = leads.find((item) => item.id === id); if (!lead?.phone || !state?.accounts?.length) return true;
      // Nunca abrir direto na sessão selecionada/primeira: o usuário
      // escolhe qual WhatsApp usar no seletor de sessão.
      if (typeof window.openConversationSelector === 'function') {
        window.openConversationSelector({ phone: lead.phone, name: lead.name || '', text: '' });
      } else toast('Seletor de sessão indisponível; abra pela Central WhatsApp.', 'error');
      return true;
    }
    if (action === 'sales-log-call') { const lead = leads.find((item) => item.id === id); if (lead) openCallDialog(lead); return true; }
    if (action === 'sales-save-call') {
      const lead = leads.find((item) => item.id === $('#call-lead-id')?.value); if (!lead) { toast('O lead não foi encontrado.', 'error'); return true; }
      const at = $('#call-at')?.value, duration = Number($('#call-duration')?.value || 0), result = $('#call-result')?.value || '';
      if (!at || !Number.isFinite(Date.parse(at)) || !Number.isFinite(duration) || duration < 0 || duration > 1440 || !result) { toast('Confira data, duração e resultado da ligação.', 'error'); return true; }
      lead.calls = Array.isArray(lead.calls) ? lead.calls : [];
      lead.calls.push({ id: uid(), at: new Date(at).toISOString(), durationMinutes: Math.round(duration), result: result.slice(0, 60), nextAction: ($('#call-next-action')?.value || '').trim().slice(0, 300), note: ($('#call-note')?.value || '').trim().slice(0, 500) });
      lead.calls = lead.calls.slice(-100); lead.updatedAt = new Date().toISOString();
      const saved = await saveVault(); closeDialog(); renderLeadRows(); if (saved) toast('Ligação registrada manualmente.'); return true;
    }
    if (action === 'sales-add-note') { await addStickyNote(); return true; }
    if (action === 'sales-open-txt-note') { await openTextNote(); return true; }
    if (action === 'sales-export-note-txt') { await exportTextNote(button); return true; }
    if (action === 'sales-save-note') {
      const card = button?.closest('[data-note-card]');
      if (card) {
        const id = card.dataset.id, timer = noteSaveTimers.get(id); if (timer) { clearTimeout(timer); noteSaveTimers.delete(id); }
        await persistStickyCard(card, true); return true;
      }
      return true;
    }
    if (action === 'sales-cycle-note-color') {
      const note = notes.find((item) => item.id === id), card = button.closest('[data-note-card]'); if (!note) return true;
      const current = NOTE_COLORS.indexOf(note.color), next = NOTE_COLORS[(current + 1 + NOTE_COLORS.length) % NOTE_COLORS.length]; note.color = next;
      const saved = await saveVault(); if (appState?.page === 'notes') $('#page-content').innerHTML = renderNotes();
      if (saved) toast('Cor da nota alterada.'); return true;
    }
    if (action === 'sales-delete-note') {
      const note = notes.find((item) => item.id === id); if (!note || !confirm(`Excluir a nota “${note.title}”?`)) return true;
      const timer = noteSaveTimers.get(id); if (timer) clearTimeout(timer); noteSaveTimers.delete(id);
      notes = notes.filter((item) => item.id !== id); const saved = await saveVault();
      if (appState?.page === 'notes') $('#page-content').innerHTML = renderNotes();
      if (saved) toast('Nota excluída.'); return true;
    }
    if (action === 'sales-calc-digit') { calcDigit(button.dataset.value || '0'); return true; }
    if (action === 'sales-calc-decimal') { calcDecimal(); return true; }
    if (action === 'sales-calc-operator') { calcOperator(button.dataset.value); return true; }
    if (action === 'sales-calc-equals') { calcEquals(); return true; }
    if (action === 'sales-calc-percent') { calcPercent(); return true; }
    if (action === 'sales-calc-clear-entry') { calcClearEntry(); return true; }
    if (action === 'sales-calc-clear') { calcClear(); return true; }
    if (action === 'sales-calc-backspace') { calcBackspace(); return true; }
    if (action === 'sales-calc-unary') { calcUnary(button.dataset.unary); return true; }
    if (action === 'sales-calc-memory') { try { calcMemory(button.dataset.memory); } catch (error) { setCalcError(error.message); } return true; }
    if (action === 'sales-calc-memory-menu') { toast(calcState.memory === 0 ? 'A memória está vazia.' : `Memória: ${formatCalc(calcState.memory)}`); return true; }
    if (action === 'sales-calc-history') { toggleCalculatorHistory(); return true; }
    if (action === 'sales-calc-history-clear') { calcState.history = []; updateCalculatorUi(); return true; }
    if (action === 'sales-calc-history-recall') { const value = Number(button.dataset.value); if (Number.isFinite(value)) { calcState.display = String(value); calcState.waiting = true; calcState.message = ''; updateCalculatorUi(); } return true; }
    if (action === 'sales-confirm-csv') { await importCsv(); return true; }
    if (action === 'sales-focus') { toggleFocus(); return true; }
    return true;
  }
  function onInput(event) {
    if (event.target.id === 'lead-search') { leadQuery = event.target.value; renderLeadRows(); }
    else if (event.target.id === 'note-search') { noteQuery = event.target.value; const host = $('#note-list'); if (host) host.innerHTML = renderStickyCards(); }
    else if (event.target.matches('[data-note-title], [data-note-body]')) scheduleStickySave(event.target);
    else if (event.target.id === 'command-search') renderCommands(event.target.value);
  }
  function onChange(event) {
    if (event.target.id === 'leads-csv-file') { const file = event.target.files?.[0]; event.target.value = ''; if (file) csvFileChanged(file); }
  }
  function onKeydown(event) {
    const target = event.target;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !event.shiftKey) {
      event.preventDefault(); openCommandPalette(); return;
    }
    if (event.key === 'Escape' && focusMode && !$('#dialog')?.open && !$('#command-dialog')?.open) { toggleFocus(false); return; }
    if (appState?.page === 'calculator' && !$('#command-dialog')?.open && !$('#dialog')?.open && !target.matches('input, textarea, select, [contenteditable="true"]')) {
      if (/^[0-9]$/.test(event.key)) { event.preventDefault(); calcDigit(event.key); return; }
      if (event.key === ',' || event.key === '.') { event.preventDefault(); calcDecimal(); return; }
      if (event.key === 'Backspace') { event.preventDefault(); calcBackspace(); return; }
      if (event.key === 'Escape') { event.preventDefault(); calcClear(); return; }
      if (event.key === 'Enter' || event.key === '=') { event.preventDefault(); calcEquals(); return; }
      if (event.key === '+') { event.preventDefault(); calcOperator('add'); return; }
      if (event.key === '-') { event.preventDefault(); calcOperator('subtract'); return; }
      if (event.key === '*') { event.preventDefault(); calcOperator('multiply'); return; }
      if (event.key === '/') { event.preventDefault(); calcOperator('divide'); return; }
      if (event.key === '%') { event.preventDefault(); calcPercent(); return; }
    }
    if (!$('#command-dialog')?.open) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const items = [...document.querySelectorAll('.command-result')];
      if (!items.length) return;
      const current = items.findIndex((item) => item.getAttribute('aria-selected') === 'true');
      const next = (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items.forEach((item, index) => item.setAttribute('aria-selected', String(index === next)));
      items[next].scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      const current = $('.command-result[aria-selected="true"]') || $('.command-result');
      if (current) { event.preventDefault(); current.click(); }
    }
  }
  function replaceData(newLeads, newNotes) {
    if (Array.isArray(newLeads)) leads = newLeads.map(normalizeLead).slice(0, MAX_LEADS);
    if (Array.isArray(newNotes)) notes = newNotes.filter((item) => item && typeof item === 'object').slice(0, MAX_NOTES).map((item) => ({ id: String(item.id || uid()).slice(0, 80), title: String(item.title || '').slice(0, 120), body: String(item.body || '').slice(0, 10000), color: NOTE_COLORS.includes(item.color) ? item.color : 'yellow', updatedAt: String(item.updatedAt || new Date().toISOString()).slice(0, 40) })).filter((item) => item.title);
  }
  function init(state, vaultValue = {}) {
    appState = state;
    replaceData(vaultValue.leads, vaultValue.notes);
    document.addEventListener('input', onInput);
    document.addEventListener('change', onChange);
    window.addEventListener('keydown', onKeydown);
    $('#focus-exit')?.addEventListener('click', () => toggleFocus(false));
    $('#command-dialog')?.addEventListener('click', (event) => { if (event.target === event.currentTarget) closeCommandPalette(); });
    $('#command-close')?.addEventListener('click', closeCommandPalette);
  }
  function render(page, state) {
    appState = state;
    if (page === 'leads') { const html = renderLeads(); setTimeout(renderLeadRows, 0); return html; }
    if (page === 'notes') return renderNotes();
    if (page === 'calculator') return renderCalculator();
    return null;
  }
  window.salesToolsTest = Object.freeze({ validCpf, validCnpj, normalizePhone, calculateExpression, parseCsv, validateLead });
  window.salesTools = { init, render, handleAction, onInput, replaceData, toggleFocus, getLeads: () => leads, getNotes: () => notes };
})();
