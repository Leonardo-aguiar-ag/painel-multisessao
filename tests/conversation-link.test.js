const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseConversationLink, findConversationLink, parseWhatsAppChatLink, conversationUrl } = require('../src/conversation-link');

test('deep link do CRM traz phone/text/nome normalizados', () => {
  assert.deepEqual(
    parseConversationLink('painel-multisessao://conversa?phone=%2B55%2011%2096477-8885&text=Ol%C3%A1%2C%20tudo%20bem%3F&nome=Sem%20nome'),
    { phone: '5511964778885', text: 'Olá, tudo bem?', name: 'Sem nome', prefer: '' },
  );
  assert.equal(parseConversationLink('painel-multisessao://conversa?phone=123'), null);
  assert.equal(parseConversationLink('https://wa.me/5511964778885'), null);
  assert.equal(findConversationLink(['--flag', 'painel-multisessao://conversa?phone=11964778885']).phone, '5511964778885');
  assert.equal(findConversationLink(['--flag']), null);
  assert.equal(parseConversationLink('painel-multisessao://conversa?phone=11964778885&prefer=%2B55%2011%2093415-2666').prefer, '5511934152666');
  assert.equal(parseConversationLink('painel-multisessao://conversa?phone=11964778885&prefer=abc').prefer, '');
});

test('links wa.me/api.whatsapp viram pedido de conversa, grupo não', () => {
  assert.deepEqual(parseWhatsAppChatLink('https://wa.me/5511964778885?text=oi'), { phone: '5511964778885', text: 'oi', name: '', prefer: '' });
  assert.equal(parseWhatsAppChatLink('https://api.whatsapp.com/send/?phone=5511964778885&text=oi').phone, '5511964778885');
  assert.equal(parseWhatsAppChatLink('https://chat.whatsapp.com/AbCdEf'), null);
  assert.equal(parseWhatsAppChatLink('https://example.com/send?phone=5511964778885'), null);
});

test('URL final é WhatsApp Web da sessão, com texto escapado', () => {
  assert.equal(conversationUrl('(11) 96477-8885', 'Olá, tudo bem?'),
    'https://web.whatsapp.com/send?phone=5511964778885&text=Ol%C3%A1%2C%20tudo%20bem%3F');
  assert.equal(conversationUrl('123', 'oi'), '');
});

test('main registra protocolo, intercepta link de conversa e renderer mostra seletor', () => {
  const root = path.join(__dirname, '..');
  const main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'src/renderer.js'), 'utf8');
  const preload = fs.readFileSync(path.join(root, 'src/preload.js'), 'utf8');
  const sales = fs.readFileSync(path.join(root, 'src/sales-tools.js'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.match(main, /setAsDefaultProtocolClient\(CONVERSATION_PROTOCOL\)/);
  assert.match(main, /findConversationLink\(argv\)/);
  assert.match(main, /parseWhatsAppChatLink/);
  assert.match(main, /open-conversation-request/);
  assert.match(preload, /onOpenConversationRequest/);
  assert.match(renderer, /Por qual WhatsApp falar\?/);
  assert.match(renderer, /choose-conversation-account/);
  assert.match(sales, /openConversationSelector/);
  assert.doesNotMatch(sales, /const accountId = state\.selectedAccountId \|\| state\.accounts\[0\]\.id;\s*\n\s*const result = await window\.panelApi\.accounts\.openPhone/);
  assert.equal(pkg.build.protocols[0].schemes[0], 'painel-multisessao');
});
