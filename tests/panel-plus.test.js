'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const plus = require('../src/panel-plus');

// Item 7
test('recuperação: crash recria só a vista, com backoff crescente e teto', () => {
  assert.equal(plus.decideSessionRecovery({ reason: 'crash', attempts: 0 }).action, 'recreate-view');
  assert.equal(plus.decideSessionRecovery({ reason: 'unresponsive', attempts: 1 }).action, 'reload-view');
  assert.equal(plus.recoveryBackoffMs(1), 2000);
  assert.equal(plus.recoveryBackoffMs(3), 8000);
  assert.equal(plus.recoveryBackoffMs(99), 60000);
  assert.equal(plus.decideSessionRecovery({ reason: 'crash', attempts: 5 }).action, 'exhausted');
  assert.equal(plus.decideSessionRecovery({ reason: 'crash', attempts: 0, state: 'qr' }).action, 'none');
});

test('recuperação: painel preto repinta, não entra em loop de reload', () => {
  assert.equal(plus.decideSessionRecovery({ reason: 'blank-pane', attempts: 0 }).action, 'repaint');
  assert.equal(plus.decideSessionRecovery({ reason: 'blank-pane', attempts: 3 }).action, 'exhausted');
});

test('memória: suspende inativa mais pesada, nunca a ativa', () => {
  const sessions = [
    { accountId: 'a', memoryMb: 900, isActive: true },
    { accountId: 'b', memoryMb: 700, isActive: false },
    { accountId: 'c', memoryMb: 500, isActive: false }
  ];
  assert.equal(plus.pickMemorySuspensionCandidate(sessions, 1536, 2100), 'b');
  assert.equal(plus.pickMemorySuspensionCandidate(sessions, 1536, 1000), null);
  assert.equal(plus.decideSessionRecovery({ reason: 'memory', memoryMb: 900, memoryLimitMb: 800, isActive: true }).action, 'none');
  assert.equal(plus.decideSessionRecovery({ reason: 'memory', memoryMb: 900, memoryLimitMb: 800, isActive: false }).action, 'suspend-inactive');
  assert.match(plus.sessionStateLabel('exhausted'), /ação manual/);
});

// Item 8
test('vínculo contato salvo: grava, encontra, substitui e desfaz sem telefone', () => {
  let result = plus.upsertLink([], { accountId: 'acc1', chatName: 'Maria Silva', fichaId: 'lead-1', tipo: 'lead', nome: 'Maria Silva', status: 'Em Negociação', codigo: 'SM1', cidade: 'São Paulo' });
  assert.equal(result.ok, true);
  const found = plus.findLink(result.links, 'acc1', 'maria silva');
  assert.equal(found.fichaId, 'lead-1');
  assert.equal('phone' in found, false);
  result = plus.upsertLink(result.links, { accountId: 'acc1', chatName: 'Maria Silva', fichaId: 'lead-2', tipo: 'cliente' });
  assert.equal(result.links.length, 1);
  assert.equal(plus.findLink(result.links, 'acc1', 'Maria Silva').fichaId, 'lead-2');
  const removed = plus.removeLink(result.links, 'acc1', 'Maria Silva');
  assert.equal(removed.ok, true);
  assert.equal(plus.findLink(removed.links, 'acc1', 'Maria Silva'), null);
  assert.equal(plus.upsertLink([], { accountId: 'a', chatName: 'X', fichaId: '', tipo: 'lead' }).ok, false);
});

// Item 2-prep
test('estado CRM: sem segredo, desligado, 401 e pronto, com orientação', () => {
  assert.equal(plus.crmConnectionState({ hasSecret: false, enabled: false }).kind, 'no-secret');
  assert.match(plus.crmConnectionState({ hasSecret: false }).guidance.join(' '), /PAINEL_SYNC_SECRET/);
  assert.equal(plus.crmConnectionState({ hasSecret: true, enabled: false }).kind, 'disabled');
  assert.equal(plus.crmConnectionState({ hasSecret: true, enabled: true }, { ok: false, status: 401 }).kind, 'unauthorized');
  assert.equal(plus.crmConnectionState({ hasSecret: true, enabled: true }, { ok: true }).ready, true);
});

// Itens 1 e 11
const sessionsFixture = [
  {
    accountId: 'acc-2666', accountLabel: '2666 principal', sessionState: 'connected',
    chats: [
      { name: '+55 11 91234-5678', preview: 'SM1 quero simulação', labels: ['Cliente Tráfego pago', 'SM1'], unread: true },
      { name: 'Maria Silva', preview: 'vou falar com meu marido', labels: ['Em Negociação'], unread: true },
      { name: 'João', preview: 'obrigado', labels: [], unread: false }
    ]
  },
  {
    accountId: 'acc-6740', accountLabel: '6740 disparo', sessionState: 'connected',
    chats: [
      { name: 'Padaria Central', preview: 'manda os valores', labels: ['Em Atendimento'], unread: true }
    ]
  }
];
const linksFixture = [{ accountId: 'acc-2666', chatName: 'Maria Silva', fichaId: 'lead-1', tipo: 'lead', nome: 'Maria Silva', status: 'Em Negociação', codigo: 'OF1', cidade: 'Campinas' }];

test('caixa única: negociação não lida primeiro, lead novo depois, filtros por sessão/status', () => {
  const inbox = plus.buildUnifiedInbox(sessionsFixture, { links: linksFixture });
  assert.equal(inbox[0].name, 'Maria Silva');
  assert.equal(inbox[0].priorityLabel, 'Negociação aguardando');
  assert.equal(inbox[0].linked, true);
  assert.equal(inbox[0].cidade, 'Campinas');
  assert.equal(inbox[1].isLeadNovo, true);
  assert.equal(inbox[1].codigo, 'SM1');
  const only6740 = plus.buildUnifiedInbox(sessionsFixture, { links: linksFixture, accountId: 'acc-6740' });
  assert.deepEqual(only6740.map((i) => i.name), ['Padaria Central']);
  const onlyUnread = plus.buildUnifiedInbox(sessionsFixture, { onlyUnread: true });
  assert.equal(onlyUnread.some((i) => i.name === 'João'), false);
  const negociacao = plus.buildUnifiedInbox(sessionsFixture, { links: linksFixture, status: 'Em Negociação' });
  assert.deepEqual(negociacao.map((i) => i.name), ['Maria Silva']);
});

test('busca: nome, telefone, cidade, campanha, status e palavra do preview', () => {
  assert.equal(plus.searchAllConversations(sessionsFixture, 'maria', { links: linksFixture })[0].matchedBy, 'nome');
  assert.equal(plus.searchAllConversations(sessionsFixture, '91234')[0].matchedBy, 'telefone');
  assert.equal(plus.searchAllConversations(sessionsFixture, 'campinas', { links: linksFixture })[0].matchedBy, 'cidade');
  assert.equal(plus.searchAllConversations(sessionsFixture, 'SM1')[0].matchedBy, 'campanha');
  assert.equal(plus.searchAllConversations(sessionsFixture, 'negociação')[0].matchedBy, 'status');
  assert.equal(plus.searchAllConversations(sessionsFixture, 'marido')[0].matchedBy, 'mensagem');
  assert.equal(plus.searchAllConversations(sessionsFixture, 'xyz-inexistente').length, 0);
  // Contato salvo sem vínculo não ganha telefone/cidade inventados.
  const joao = plus.searchAllConversations(sessionsFixture, 'joão')[0];
  assert.equal(joao.phone, '');
  assert.equal(joao.cidade, '');
});

// Item 10
test('disparo: 2666, banido, restringido, pessoal e desconhecido bloqueiam', () => {
  for (const phone of ['(11) 93415-2666', '(11) 92692-3328', '(11) 93431-9676', '(85) 9183-3692', '(11) 90000-0000']) {
    const result = plus.evaluateBatch({ sessionPhone: phone, sessionKind: 'connected', recipientsText: '(11) 91234-5678', confirmed: true });
    assert.equal(result.ok, false, phone);
    assert.equal(result.blocks.some((b) => b.code.startsWith('numero_')), true, phone);
  }
});

test('disparo: 6740 conectado com confirmação passa, exclui não-contatar e agenda espaçado', () => {
  const result = plus.evaluateBatch({
    sessionPhone: '(11) 94287-6740', sessionKind: 'connected', confirmed: true,
    recipientsText: 'Ana (11) 91234-5678\nBeto (11) 99876-5432\nAna de novo (11) 91234-5678\nlixo sem numero',
    doNotContact: ['5511998765432'], spacingSeconds: 30
  });
  assert.equal(result.ok, true);
  assert.equal(result.spacingSeconds, 60); // mínimo seguro
  assert.deepEqual(result.allowed.map((r) => r.phone), ['5511912345678']);
  assert.equal(result.excluded[0].reason, 'nao_contatar');
  assert.equal(result.invalid.length, 1);
  const schedule = plus.planBatchSchedule(result.allowed, 90, 1000);
  assert.equal(schedule[0].openAt, 1000);
  const two = plus.planBatchSchedule([{ phone: '5511912345678' }, { phone: '5511998765432' }], 90, 0);
  assert.equal(two[1].openAt, 90000);
});

test('disparo: sessão desconectada e lote sem confirmação bloqueiam', () => {
  const disconnected = plus.evaluateBatch({ sessionPhone: '(11) 94287-6740', sessionKind: 'qr', recipientsText: '(11) 91234-5678', confirmed: true });
  assert.equal(disconnected.blocks.some((b) => b.code === 'sessao_nao_conectada'), true);
  const unconfirmed = plus.evaluateBatch({ sessionPhone: '(11) 94287-6740', sessionKind: 'connected', recipientsText: '(11) 91234-5678' });
  assert.equal(unconfirmed.blocks.some((b) => b.code === 'sem_confirmacao'), true);
});

// Item 2 (áudio)
test('áudio: resumo extrativo, nota marca não conferida e provedor ausente é explícito', () => {
  const transcript = 'Oi Leonardo. Moro em São Paulo e quero plano para mim e minha filha de 5 anos. '
    + 'Tenho MEI e preciso de um valor que caiba no orçamento. Pode me mandar a simulação hoje?';
  const summarized = plus.summarizeTranscript(transcript);
  assert.equal(summarized.ok, true);
  assert.match(summarized.summary, /São Paulo|MEI|simulação/);
  const note = plus.buildTranscriptionNote({ transcript });
  assert.match(note.texto, /NÃO conferida/);
  assert.match(note.texto, /Ponto principal:/);
  assert.equal(plus.buildTranscriptionNote({ transcript: '' }).ok, false);
  assert.equal(plus.transcriptionProviderState({}).configured, false);
  assert.match(plus.transcriptionProviderState({}).guidance.join(' '), /não é transcrito automaticamente/);
});

// Item 3 (documentos)
test('documentos: checklist PF/PJ, legibilidade estimada e validação de arquivo', () => {
  const pf = plus.documentChecklist('pf', ['rg-cpf-titular', 'comprovante-residencia']);
  assert.equal(pf.complete, false);
  assert.deepEqual(pf.missingRequired, ['Telefone e e-mail conferidos']);
  const pj = plus.documentChecklist('pj', ['cartao-cnpj', 'rg-cpf-titular', 'comprovante-residencia', 'email-portal-empresa']);
  assert.equal(pj.complete, true);
  assert.equal(plus.assessLegibility({ width: 1600, height: 1200, sizeBytes: 400000, meanBrightness: 180, contrast: 60 }).verdict, 'legivel');
  assert.equal(plus.assessLegibility({ width: 500, height: 400, sizeBytes: 20000, meanBrightness: 30, contrast: 10 }).verdict, 'ilegivel');
  assert.equal(plus.assessLegibility({ width: 1000, height: 800, sizeBytes: 90000, meanBrightness: 120, contrast: 25 }).verdict, 'duvidosa');
  assert.equal(plus.validateDocumentFile({ name: 'rg.jpg', sizeBytes: 1000 }).ok, true);
  assert.equal(plus.validateDocumentFile({ name: 'rg.exe', sizeBytes: 1000 }).ok, false);
  assert.equal(plus.validateDocumentFile({ name: 'rg.pdf', sizeBytes: 11 * 1024 * 1024 }).ok, false);
  const note = plus.buildDocumentNote({ kind: 'pf', receivedIds: ['rg-cpf-titular'], fileName: 'rg.jpg', legibility: plus.assessLegibility({ width: 1600, height: 1200, sizeBytes: 400000, meanBrightness: 180, contrast: 60 }) });
  assert.match(note.texto, /Faltando obrigatório/);
  assert.match(note.texto, /Conferência humana pendente/);
});
