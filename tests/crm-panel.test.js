const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const panel = require('../src/crm-panel');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('URL da aba CRM deriva da origem configurada, só HTTPS', () => {
  assert.equal(panel.DEFAULT_PANEL_API_URL, 'https://crm-recuperacao.vercel.app/api/painel-crm');
  assert.equal(
    panel.derivePanelApiUrl('https://crm-recuperacao.vercel.app/api/meta-alerts?action=painel-sync'),
    'https://crm-recuperacao.vercel.app/api/painel-crm'
  );
  assert.equal(panel.derivePanelApiUrl('https://outro-crm.exemplo.com/api/meta-alerts'), 'https://outro-crm.exemplo.com/api/painel-crm');
  assert.equal(panel.derivePanelApiUrl('http://crm.exemplo.com/x'), panel.DEFAULT_PANEL_API_URL);
  assert.equal(panel.derivePanelApiUrl('https://user:pass@crm.exemplo.com/x'), panel.DEFAULT_PANEL_API_URL);
  assert.equal(panel.derivePanelApiUrl(''), panel.DEFAULT_PANEL_API_URL);
  assert.equal(panel.derivePanelApiUrl('não é url'), panel.DEFAULT_PANEL_API_URL);
});

test('buscar: exige termo mínimo e limpa espaços', () => {
  assert.deepEqual(panel.buildBuscarPayload({ q: '  Marilene   Silva ' }),
    { ok: true, payload: { action: 'buscar', q: 'Marilene Silva' } });
  assert.equal(panel.buildBuscarPayload({ q: '96477' }).ok, true);
  assert.equal(panel.buildBuscarPayload({ q: 'M' }).reason, 'query_too_short');
  assert.equal(panel.buildBuscarPayload({ q: '' }).ok, false);
});

test('ficha: por telefone normalizado ou id+tipo, sem inventar', () => {
  assert.deepEqual(panel.buildFichaPayload({ phone: '(11) 96477-8885' }),
    { ok: true, payload: { action: 'ficha', phone: '5511964778885' } });
  assert.deepEqual(panel.buildFichaPayload({ id: 'abc123', tipo: 'LEAD' }),
    { ok: true, payload: { action: 'ficha', id: 'abc123', tipo: 'lead' } });
  assert.deepEqual(panel.buildFichaPayload({ id: 42, tipo: 'cliente' }).payload.id, '42');
  assert.equal(panel.buildFichaPayload({ phone: 'Maria' }).reason, 'invalid_phone');
  assert.equal(panel.buildFichaPayload({ id: 'abc', tipo: 'outro' }).reason, 'id_required');
  assert.equal(panel.buildFichaPayload({}).ok, false);
});

test('status: só os 4 válidos; Perfil Inválido exige motivo', () => {
  for (const status of panel.STATUSES) {
    const built = panel.buildStatusPayload({ id: 'a', tipo: 'lead', status, motivo: 'Sem interesse' });
    assert.equal(built.ok, true, status);
    assert.equal(built.payload.status, status);
  }
  assert.equal(panel.buildStatusPayload({ id: 'a', tipo: 'lead', status: 'Em negociação' }).ok, false);
  assert.equal(panel.buildStatusPayload({ id: 'a', tipo: 'lead', status: 'Perfil Inválido' }).reason, 'motivo_required');
  assert.equal(panel.buildStatusPayload({ id: 'a', tipo: 'lead', status: 'Perfil Inválido', motivo: '  ' }).reason, 'motivo_required');
  assert.equal(panel.buildStatusPayload({ id: 'a', tipo: 'x', status: 'Convertido' }).reason, 'invalid_tipo');
  assert.equal(panel.buildStatusPayload({ tipo: 'lead', status: 'Convertido' }).reason, 'id_required');
});

test('nota e tarefa: texto/título/data validados', () => {
  assert.deepEqual(panel.buildNotaPayload({ id: 'a', tipo: 'cliente', texto: '  pediu retorno  ' }).payload,
    { action: 'nota', id: 'a', tipo: 'cliente', texto: 'pediu retorno' });
  assert.equal(panel.buildNotaPayload({ id: 'a', tipo: 'lead', texto: '   ' }).reason, 'nota_required');
  assert.deepEqual(
    panel.buildTarefaPayload({ id: 'a', tipo: 'lead', titulo: 'Retornar', data: '2026-12-24T10:30' }).payload,
    { action: 'tarefa', id: 'a', tipo: 'lead', titulo: 'Retornar', data: '2026-12-24T10:30' }
  );
  assert.equal(panel.buildTarefaPayload({ id: 'a', tipo: 'lead', titulo: 'x', data: '2026-12-24' }).payload.data, '2026-12-24');
  assert.equal(panel.buildTarefaPayload({ id: 'a', tipo: 'lead', titulo: '', data: '2026-12-24' }).reason, 'titulo_required');
  assert.equal(panel.buildTarefaPayload({ id: 'a', tipo: 'lead', titulo: 'x', data: '' }).reason, 'data_required');
  assert.equal(panel.buildTarefaPayload({ id: 'a', tipo: 'lead', titulo: 'x', data: '2026-02-31' }).reason, 'invalid_date');
  assert.equal(panel.buildTarefaPayload({ id: 'a', tipo: 'lead', titulo: 'x', data: '24/12/2026' }).reason, 'invalid_date');
  assert.equal(panel.buildTarefaPayload({ id: 'a', tipo: 'lead', titulo: 'x', data: '2026-12-24T25:00' }).reason, 'invalid_date');
});

test('criar: nome/telefone/cidade obrigatórios, campanha opcional validada', () => {
  assert.deepEqual(
    panel.buildCriarPayload({ nome: 'Maria Silva', telefone: '(11) 96477-8885', cidade: 'São Paulo', campanha: 'sm1' }).payload,
    { action: 'criar', nome: 'Maria Silva', telefone: '5511964778885', cidade: 'São Paulo', campanha: 'SM1' }
  );
  assert.equal(panel.buildCriarPayload({ nome: 'Maria', telefone: '11964778885', cidade: 'Osasco' }).payload.campanha, '');
  assert.equal(panel.buildCriarPayload({ nome: 'M', telefone: '11964778885', cidade: 'Osasco' }).reason, 'nome_required');
  assert.equal(panel.buildCriarPayload({ nome: 'Maria', telefone: '123', cidade: 'Osasco' }).reason, 'invalid_phone');
  assert.equal(panel.buildCriarPayload({ nome: 'Maria', telefone: '11964778885', cidade: '' }).reason, 'cidade_required');
  assert.equal(panel.buildCriarPayload({ nome: 'Maria', telefone: '11964778885', cidade: 'Osasco', campanha: 'XX1' }).reason, 'invalid_campaign');
  for (const campanha of panel.CAMPAIGNS) {
    assert.equal(panel.buildCriarPayload({ nome: 'Maria', telefone: '11964778885', cidade: 'Osasco', campanha }).ok, true);
  }
});

test('dispatcher rejeita ação desconhecida e entrada não-objeto', () => {
  assert.equal(panel.buildPanelPayload('apagar', {}).reason, 'invalid_action');
  assert.equal(panel.buildPanelPayload('buscar', null).ok, false);
  assert.equal(panel.buildPanelPayload('buscar', { q: 'Maria' }).ok, true);
});

test('resposta buscar/ficha sanitizada: campo extra (CPF/e-mail) não atravessa', () => {
  const busca = panel.parsePanelResponse('buscar', 200, {
    ok: true,
    resultados: [
      { id: 'a', tipo: 'lead', nome: 'Maria', telefone: '11964778885', cidade: 'São Paulo', uf: 'sp', status: 'Em Atendimento', codigo: 'sm1', ultimoContato: '2026-12-22', cpf: '000', email: 'x@y.z' },
      { id: '', tipo: 'lead', nome: 'Sem id' },
      { id: 'b', tipo: 'outro', nome: 'Tipo errado' }
    ]
  });
  assert.equal(busca.ok, true);
  assert.equal(busca.resultados.length, 1);
  assert.equal(busca.resultados[0].telefone, '5511964778885');
  assert.equal(busca.resultados[0].uf, 'SP');
  assert.equal(busca.resultados[0].codigo, 'SM1');
  assert.equal('cpf' in busca.resultados[0], false);
  assert.equal('email' in busca.resultados[0], false);

  const ficha = panel.parsePanelResponse('ficha', 200, {
    ok: true,
    ficha: {
      id: 'a', tipo: 'cliente', nome: 'Maria', telefone: '5511964778885', plano: 'Smart Up',
      valor: 375.49, obs: 'obs', cpf: '000',
      historico: [
        { em: '2026-12-20T10:00:00Z', tipo: 'nota', texto: 'antiga' },
        { em: '2026-12-22T10:00:00Z', tipo: 'status', texto: 'nova' },
        { em: '', tipo: 'nota', texto: '' }
      ]
    }
  });
  assert.equal(ficha.ficha.plano, 'Smart Up');
  assert.equal('cpf' in ficha.ficha, false);
  assert.deepEqual(ficha.ficha.historico.map((item) => item.texto), ['nova', 'antiga']);
  assert.deepEqual(panel.parsePanelResponse('ficha', 200, { ok: true, ficha: null }), { ok: true, ficha: null });
});

test('resposta das ações de escrita e erros (401 fail-closed)', () => {
  assert.deepEqual(panel.parsePanelResponse('status', 200, { ok: true, status: 'Convertido' }), { ok: true, status: 'Convertido' });
  assert.deepEqual(panel.parsePanelResponse('nota', 200, { ok: true }), { ok: true });
  assert.deepEqual(panel.parsePanelResponse('tarefa', 200, { ok: true, tarefaId: 't1' }), { ok: true, tarefaId: 't1' });
  assert.deepEqual(panel.parsePanelResponse('criar', 200, { ok: true, id: 'novo', created: true }), { ok: true, id: 'novo', created: true });
  assert.deepEqual(panel.parsePanelResponse('criar', 200, { ok: true, id: 'velho', created: false }), { ok: true, id: 'velho', created: false });
  assert.equal(panel.parsePanelResponse('buscar', 401, { ok: false }).reason, 'unauthorized');
  assert.equal(panel.parsePanelResponse('buscar', 500, null).reason, 'http_500');
  assert.equal(panel.parsePanelResponse('buscar', 200, { ok: false, reason: 'query_too_short' }).reason, 'query_too_short');
  assert.equal(panel.parsePanelResponse('buscar', 200, 'texto').ok, false);
});

test('formatação da ficha: telefone, valor, datas e resumo só com o que veio', () => {
  assert.equal(panel.formatPhoneBR('5511964778885'), '(11) 96477-8885');
  assert.equal(panel.formatPhoneBR('1134152666'), '(11) 3415-2666');
  assert.match(panel.formatValor(375.49), /375,49/);
  assert.match(panel.formatValor('1.234,56'), /1\.234,56/);
  assert.equal(panel.formatValor(''), '');
  assert.equal(panel.formatValor(null), '');
  assert.equal(panel.formatData('2026-12-24'), '24/12/2026');
  assert.equal(panel.formatData('2026-12-24T10:30'), '24/12/2026 10:30');
  assert.match(panel.formatData('2026-12-24T13:30:00.000Z'), /24\/12\/2026,? 10:30/);
  const resumo = panel.fichaResumo({
    telefone: '5511964778885', cidade: 'São Paulo', uf: 'SP', status: 'Em Negociação',
    codigo: 'SM1', plano: 'Smart Up', valor: 375.49, obs: '', origem: '', proximaAcao: 'Retornar'
  });
  const labels = resumo.map((row) => row.label);
  assert.deepEqual(labels, ['Telefone', 'Cidade', 'Status', 'Campanha', 'Plano', 'Valor', 'Próxima ação']);
  assert.equal(resumo[1].value, 'São Paulo/SP');
  assert.deepEqual(panel.fichaResumo(null), []);
  assert.match(panel.resultadoLinha({ telefone: '5511964778885', cidade: 'Osasco', uf: 'SP', codigo: 'OF1' }), /\(11\) 96477-8885 · Osasco\/SP · OF1/);
});

test('casamento de telefone: legível casa, contato salvo não inventa', () => {
  assert.deepEqual(panel.matchPhoneContext({ name: '+55 11 96477-8885' }),
    { legivel: true, phone: '5511964778885', nome: '+55 11 96477-8885' });
  assert.equal(panel.matchPhoneContext({ phone: '(11) 96477-8885', name: 'Maria' }).phone, '5511964778885');
  assert.deepEqual(panel.matchPhoneContext({ name: 'Maria Silva' }),
    { legivel: false, phone: '', nome: 'Maria Silva' });
  assert.equal(panel.matchPhoneContext({ name: 'Pedido 12345678901' }).legivel, false);
  assert.equal(panel.matchPhoneContext({}).legivel, false);
});

test('mensagens de erro claras, incluindo configurar o segredo', () => {
  assert.match(panel.errorMessage('secret_missing'), /Configurações → Integração CRM/);
  assert.match(panel.errorMessage('integration_disabled'), /Configurações → Integração CRM/);
  assert.match(panel.errorMessage('unauthorized'), /401/);
  assert.match(panel.errorMessage('motivo_required'), /Perfil Inválido/);
  assert.match(panel.errorMessage('http_503'), /HTTP 503/);
  assert.ok(panel.errorMessage('qualquer').length > 10);
});

test('script da conversa aberta é somente leitura', () => {
  const script = panel.buildOpenChatScript();
  assert.match(script, /#main header/);
  assert.doesNotMatch(script, /\.click\(|dispatchEvent|innerHTML\s*=|fetch\(/);
});

test('fiação: main busca com segredo, preload expõe crm.*, renderer tem a aba', () => {
  const main = read('src/main.js');
  const preload = read('src/preload.js');
  const renderer = read('src/renderer.js');
  const index = read('src/index.html');
  const pkg = JSON.parse(read('package.json'));

  // Main: endpoint do contrato, header, fail-closed e log sem segredo/dado.
  assert.match(main, /require\('\.\/crm-panel'\)/);
  assert.match(main, /callCrmPanel/);
  assert.match(main, /derivePanelApiUrl\(config\.url\)/);
  assert.match(main, /'x-painel-secret': secret/);
  assert.match(main, /integration_disabled/);
  assert.match(main, /secret_missing/);
  assert.match(main, /ipcMain\.handle\('crm:panel', withLockGate/);
  assert.match(main, /crm-conversation-context/);
  assert.match(main, /buildOpenChatScript/);
  assert.doesNotMatch(main, /logger\.\w+\([^)]*(secret|telefone|phone|nome|texto)/i);

  // Preload: métodos nomeados, sem segredo atravessando.
  for (const method of ['buscar', 'ficha', 'atualizarStatus', 'adicionarNota', 'criarTarefa', 'criarLead']) {
    assert.match(preload, new RegExp(`${method}:`), method);
  }
  assert.match(preload, /onCrmConversationContext/);
  const crmBlock = preload.slice(preload.indexOf('crm: {'), preload.indexOf('notifications:'));
  assert.doesNotMatch(crmBlock, /x-painel-secret|secret\s*[:),]/i);

  // Renderer/index: aba CRM, estados e ações; segredo nunca é lido aqui
  // (só o campo de Configurações, que já existia).
  assert.match(index, /data-page="crm"/);
  assert.match(index, /crm-panel\.js/);
  assert.match(renderer, /function renderCrmPanel\(\)/);
  assert.match(renderer, /Sem telefone legível/);
  assert.match(renderer, /busque manualmente|Buscar esse nome no CRM/);
  assert.match(renderer, /Segredo do CRM não configurado/);
  assert.match(renderer, /Configurações → Integração CRM/);
  assert.match(renderer, /já existia no CRM/);
  assert.match(renderer, /openConversationSelector\(\{ phone, name: ficha\.nome/);
  assert.match(renderer, /matchCrmContext/);
  assert.match(pkg.scripts.check, /crm-panel\.js/);
});
