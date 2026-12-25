'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const chatTools = require('../src/chat-tools');

test('item7: respostas rápidas sem saudação, proposta/rede/clube, sem valor inventado', () => {
  const templates = chatTools.listTemplates({ name: 'Marilene Pereira', city: 'Caieiras' });
  assert.deepEqual(templates.map((t) => t.id), ['triagem', 'triagem-cnpj', 'proposta-smart-up', 'rede', 'clube', 'documentos', 'fechamento', 'followup-curto']);
  for (const tpl of templates) assert.doesNotMatch(tpl.texto, /^(Olá|Bom dia|Boa noite)/);
  assert.match(templates[0].texto, /Marilene, pra eu simular/);
  assert.match(templates[2].texto, /\[preencher total\]/);
  assert.match(templates[3].texto, /Caieiras/);
  assert.match(templates[4].texto, /TotalPass é à parte, a partir de R\$ 69,90/);
  assert.match(templates[7].texto, /encerro aqui e passo a proposta pra outro cliente/);
});

test('template sem nome e nome-numero nao inventa nome', () => {
  assert.match(chatTools.templateText('triagem'), /^pra eu simular/);
  assert.match(chatTools.templateText('triagem', { name: '+55 11 94675-3430' }), /^pra eu simular/);
  assert.equal(chatTools.templateText('inexistente'), '');
});

test('busca global: acento, telefone, etiqueta, preview e ranking', () => {
  const sessions = [
    { accountId: 'a1', accountLabel: '2666', chats: [
      { name: 'Marilene Pereira', preview: 'vou pensar', labels: ['SM1'], unread: true },
      { name: '+55 11 94675-3430', preview: 'oi', labels: [], unread: false }
    ] },
    { accountId: 'a2', accountLabel: '6740', chats: [
      { name: 'Empresa X', preview: 'falar com Marilene depois', labels: ['Em Negociação'], unread: false },
      { name: 'João', preview: 'ok', labels: [], unread: false }
    ] }
  ];
  const byName = chatTools.searchChats(sessions, 'marilene');
  assert.equal(byName[0].accountId, 'a1');
  assert.equal(byName[0].name, 'Marilene Pereira');
  assert.equal(byName[1].accountId, 'a2'); // preview perde para nome
  assert.equal(chatTools.searchChats(sessions, '94675')[0].name, '+55 11 94675-3430');
  assert.equal(chatTools.searchChats(sessions, 'negociacao')[0].name, 'Empresa X');
  assert.equal(chatTools.searchChats(sessions, 'joao')[0].name, 'João');
  assert.equal(chatTools.searchChats(sessions, 'nada-aqui').length, 0);
  assert.equal(chatTools.searchChats(sessions, '').length, 4);
  assert.equal(chatTools.searchChats(sessions, '')[0].unread, true);
});

test('scripts: lista somente leitura, abrir por nome exato, inserir sem enviar', () => {
  const list = chatTools.buildChatListScript();
  assert.match(list, /pane-side/);
  assert.doesNotMatch(list, /\.click\(\)/);
  const open = chatTools.buildOpenChatScript('Marilene "P" Pereira');
  assert.match(open, /chat_not_loaded/);
  assert.match(open, /Marilene \\"P\\" Pereira/);
  const insert = chatTools.buildInsertTextScript('Olá\nlinha 2');
  assert.match(insert, /insertText/);
  assert.match(insert, /composer_not_found/);
  assert.doesNotMatch(insert, /send|Enviar/i);
});
