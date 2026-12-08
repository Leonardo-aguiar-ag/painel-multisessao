const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const renderer = fs.readFileSync(path.join(__dirname, '..', 'src/renderer.js'), 'utf8');

// Texto exato da mensagem de boas-vindas aprovada pelo dono do projeto.
// Qualquer alteração aqui (pontuação, acento, emoji) quebra este teste de
// propósito: o texto deve ir ao CRM byte a byte como foi escrito.
const WELCOME_BODY = 'Oi! Seja bem-vindo(a) por aqui! 👋 Eu sou o Leonardo, consultor Hapvida NotreDame, e atendo SP e RJ. Em dezembro tem 75% OFF na 1ª mensalidade do plano empresarial. Se quiser uma simulação para você ou sua família, é só me chamar aqui mesmo. 😊';

test('a mensagem de boas-vindas existe com o texto exato, uma única vez', () => {
  assert.ok(renderer.includes(WELCOME_BODY), 'o texto exato da mensagem deve estar em renderer.js');
  assert.equal(renderer.split('Seja bem-vindo(a) por aqui').length - 1, 1, 'o texto não pode aparecer duplicado');
  assert.ok(renderer.includes("WELCOME_RESPONSE_TITLE = 'Boas-vindas — novo seguidor/cliente'"));
});

test('o modelo de boas-vindas nasce aprovado e sem duplicar pelo texto exato', () => {
  assert.ok(renderer.includes('item.body === WELCOME_RESPONSE_BODY'), 'a dedupe deve comparar pelo texto exato');
  assert.ok(renderer.includes('approved: true'), 'o modelo deve nascer com approved: true');
  assert.ok(renderer.includes('ensureWelcomeResponse()'), 'o seed deve ser chamado no carregamento');
});

test('as mensagens de limite de perfis usam maxAccounts, não "8 perfis"', () => {
  assert.ok(!renderer.includes('Limite local de 8 perfis'), 'a mensagem de limite não pode dizer 8 perfis');
  assert.ok(!renderer.includes('limite de 8 perfis'), 'a mensagem de restauração não pode dizer 8 perfis');
  assert.ok(renderer.includes('Limite local de ${state.maxAccounts} perfis atingido.'));
  assert.ok(renderer.includes('excederia o limite de ${state.maxAccounts} perfis.'));
  const main = fs.readFileSync(path.join(__dirname, '..', 'src/main.js'), 'utf8');
  assert.ok(main.includes('maxAccounts: MAX_ACCOUNTS'), 'app:status deve expor maxAccounts');
});

test('o nome do perfil na sidebar tem tooltip com o nome completo', () => {
  assert.ok(renderer.includes('class="session-nav-name" title="${esc(account.label)}"'));
  const css = fs.readFileSync(path.join(__dirname, '..', 'src/styles.css'), 'utf8');
  // Uma única definição de layout de .session-nav-name (o line-through de
  // perfil oculto é modificador de estado, não definição de layout).
  const layoutDefs = css.split('\n').filter((line) => /^\.session-nav-name\{/.test(line));
  assert.equal(layoutDefs.length, 1, 'deve haver uma única definição de layout de .session-nav-name');
  assert.ok(layoutDefs[0].includes('-webkit-line-clamp:2'), 'o nome usa line-clamp:2 para não cortar no meio da palavra');
});
