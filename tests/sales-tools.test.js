/**
 * Testes de src/sales-tools.js (regras de negócio do renderer: CPF/CNPJ, CSV,
 * calculadora e validação de lead).
 *
 * O módulo é um IIFE de browser que expõe `window.salesToolsTest`; aqui ele é
 * carregado em Node com stubs mínimos de `window`/`document`, sem tocar no
 * comportamento do renderer. Nenhum dado real de cliente é usado: os CPFs e
 * CNPJs abaixo são números fictícios, válidos apenas no formato/dígitos
 * verificadores (gerados e conferidos contra as próprias funções do módulo).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadSalesTools() {
  const sandbox = {
    window: {},
    document: {
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      createElement: () => ({ append: () => {}, remove: () => {} }),
    },
    console,
    setTimeout,
    clearTimeout,
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'sales-tools.js'), 'utf8');
  vm.runInContext(source, sandbox, { filename: 'sales-tools.js' });
  // Os valores devolvidos pelo módulo vivem no reino do vm: sem o clone,
  // assert.deepEqual/deepStrictEqual rejeita arrays vindos de outro reino
  // ("same structure but are not reference-equal").
  const raw = sandbox.window.salesToolsTest;
  const exposed = {};
  for (const [key, fn] of Object.entries(raw)) {
    exposed[key] = (...args) => {
      const out = fn(...args);
      return out && typeof out === 'object' ? JSON.parse(JSON.stringify(out)) : out;
    };
  }
  return exposed;
}

const t = loadSalesTools();

// CPFs fictícios válidos apenas como formato (dígitos verificadores corretos).
const VALID_CPFS = ['529.982.247-25', '123.456.789-09', '987.654.321-00', '111.444.777-35'];
// CNPJs fictícios válidos apenas como formato.
const VALID_CNPJS = ['11.222.333/0001-81', '12.345.678/0001-95', '04.777.685/0001-38', '99.999.999/0001-91'];

test('validCpf aceita CPFs com dígitos verificadores corretos, com e sem formatação', () => {
  for (const cpf of VALID_CPFS) {
    assert.equal(t.validCpf(cpf), true, `esperava válido: ${cpf}`);
    assert.equal(t.validCpf(cpf.replace(/\D/g, '')), true, `esperava válido sem máscara: ${cpf}`);
  }
});

test('validCpf rejeita dígitos repetidos, dígito errado, tamanho errado e lixo', () => {
  const invalid = [
    '111.111.111-11', // todos os dígitos iguais
    '000.000.000-00',
    '999.999.999-99',
    '529.982.247-26', // último dígito errado
    '529.982.247-15', // primeiro dígito verificador errado
    '123.456.789-00', // dígitos verificadores errados
    '529.982.247-2', // curto
    '529.982.247-251', // longo
    '529982247', // só 9 dígitos
    '', // vazio
    'abcdefghijk', // letras (viram string vazia de dígitos)
    null,
    undefined,
  ];
  for (const cpf of invalid) assert.equal(t.validCpf(cpf), false, `esperava inválido: ${String(cpf)}`);
});

test('validCnpj aceita CNPJs com dígitos verificadores corretos, com e sem formatação', () => {
  for (const cnpj of VALID_CNPJS) {
    assert.equal(t.validCnpj(cnpj), true, `esperava válido: ${cnpj}`);
    assert.equal(t.validCnpj(cnpj.replace(/\D/g, '')), true, `esperava válido sem máscara: ${cnpj}`);
  }
});

test('validCnpj rejeita dígitos repetidos, dígito errado, tamanho errado e lixo', () => {
  const invalid = [
    '00.000.000/0000-00',
    '11.111.111/1111-11',
    '11.222.333/0001-82', // último dígito errado
    '11.222.333/0001-71', // primeiro dígito verificador errado
    '11.222.333/0001-8', // curto
    '11.222.333/0001-811', // longo
    '1122233300018', // 13 dígitos
    '',
    null,
  ];
  for (const cnpj of invalid) assert.equal(t.validCnpj(cnpj), false, `esperava inválido: ${String(cnpj)}`);
});

test('normalizePhone normaliza DDD + 10/11 dígitos e descarta o resto', () => {
  assert.equal(t.normalizePhone('(11) 91234-5678'), '11912345678');
  assert.equal(t.normalizePhone('+55 (11) 91234-5678'), '11912345678');
  assert.equal(t.normalizePhone('5511912345678'), '11912345678');
  assert.equal(t.normalizePhone('(11) 3456-7890'), '1134567890');
  assert.equal(t.normalizePhone('11912345678'), '11912345678');
  assert.equal(t.normalizePhone('91234-5678'), ''); // sem DDD
  assert.equal(t.normalizePhone('(11) 1234-567'), ''); // curto
  assert.equal(t.normalizePhone('(11) 91234-56789'), ''); // longo
  assert.equal(t.normalizePhone(''), '');
  assert.equal(t.normalizePhone(null), '');
});

test('calculateExpression respeita precedência, parênteses, decimais e unário', () => {
  assert.equal(t.calculateExpression('2+3*4'), 14);
  assert.equal(t.calculateExpression('(2+3)*4'), 20);
  assert.equal(t.calculateExpression('10/4'), 2.5);
  assert.equal(t.calculateExpression('10-2-3'), 5);
  assert.equal(t.calculateExpression('2*(3+4)/2'), 7);
  assert.equal(t.calculateExpression('1,5+1,5'), 3); // vírgula decimal pt-BR
  assert.equal(t.calculateExpression('-5+3'), -2);
  assert.equal(t.calculateExpression('-(2+3)'), -5);
  assert.equal(t.calculateExpression(' 2 + 3 '), 5);
  assert.equal(t.calculateExpression('0.1+0.2'), 0.30000000000000004);
  assert.equal(t.calculateExpression('42'), 42);
});

test('calculateExpression rejeita divisão por zero, sintaxe inválida e caracteres fora do permitido', () => {
  assert.throws(() => t.calculateExpression('10/0'), /zero/);
  assert.throws(() => t.calculateExpression('10/(5-5)'), /zero/);
  assert.throws(() => t.calculateExpression('(2+3'), /parênteses/);
  assert.throws(() => t.calculateExpression('2+3)'), /parênteses|incompleta|inválida/);
  assert.throws(() => t.calculateExpression('2+'), /incompleta|inválida/);
  assert.throws(() => t.calculateExpression(''), /apenas números|incompleta|inválida/);
  assert.throws(() => t.calculateExpression('2+alert(1)'), /apenas números/);
  assert.throws(() => t.calculateExpression('2**3'), /incompleta|inválida/);
  assert.throws(() => t.calculateExpression('2;3'), /apenas números/);
  assert.throws(() => t.calculateExpression('x'.repeat(101)), /apenas números|100/);
});

test('parseCsv detecta delimitador, respeita aspas e remove BOM', () => {
  const comma = t.parseCsv('nome,telefone,email\nAna,11999999999,ana@exemplo.com\nBeto,11888888888,beto@exemplo.com');
  assert.deepStrictEqual(comma.headers, ['nome', 'telefone', 'email']);
  assert.deepStrictEqual(comma.rows, [
    ['Ana', '11999999999', 'ana@exemplo.com'],
    ['Beto', '11888888888', 'beto@exemplo.com'],
  ]);

  const semi = t.parseCsv('nome;telefone\nAna;11999999999\n"Beto; Jr";11888888888');
  assert.deepStrictEqual(semi.headers, ['nome', 'telefone']);
  assert.deepStrictEqual(semi.rows, [['Ana', '11999999999'], ['Beto; Jr', '11888888888']]);

  const bom = t.parseCsv('\uFEFFnome,telefone\nAna,11999999999');
  assert.deepStrictEqual(bom.headers, ['nome', 'telefone']);

  const quotes = t.parseCsv('nome,obs\nAna,"disse ""oi"", saiu"\n');
  assert.deepStrictEqual(quotes.rows, [['Ana', 'disse "oi", saiu']]);

  const crlf = t.parseCsv('nome,telefone\r\nAna,11999999999\r\nBeto,11888888888\r\n');
  assert.equal(crlf.rows.length, 2);
});

test('parseCsv preenche colunas ausentes, ignora linhas vazias e valida o mínimo', () => {
  const sparse = t.parseCsv('nome,telefone,email\nAna,11999999999\n,,\nBeto,,beto@exemplo.com');
  assert.deepStrictEqual(sparse.rows, [
    ['Ana', '11999999999', ''],
    ['Beto', '', 'beto@exemplo.com'],
  ]);
  assert.throws(() => t.parseCsv('nome,telefone'), /cabeçalho e pelo menos uma linha/);
  assert.throws(() => t.parseCsv(''), /cabeçalho e pelo menos uma linha/);
  assert.throws(() => t.parseCsv('x'.repeat(5 * 1024 * 1024 + 1)), /5 MB/);
});

test('validateLead exige nome, contato, e valida telefone, e-mail, CPF, CNPJ e CEP', () => {
  const base = { name: 'Ana Fictícia', phone: '(11) 91234-5678', email: 'ana@exemplo.com', cpf: '529.982.247-25', cnpj: '11.222.333/0001-81', cep: '01310-100' };
  assert.equal(t.validateLead(base), '');

  assert.match(t.validateLead({ ...base, name: '   ' }), /nome/);
  assert.match(t.validateLead({ ...base, name: '' }), /nome/);
  assert.match(t.validateLead({ ...base, phone: '', email: '' }), /telefone ou e-mail/);
  assert.match(t.validateLead({ ...base, phone: '1234' }), /telefone/);
  assert.match(t.validateLead({ ...base, email: 'ana@' }), /e-mail/);
  assert.match(t.validateLead({ ...base, cpf: '529.982.247-26' }), /CPF/);
  assert.match(t.validateLead({ ...base, cnpj: '11.222.333/0001-82' }), /CNPJ/);
  assert.match(t.validateLead({ ...base, cep: '01310' }), /CEP/);

  // E-mail basta como contato; telefone basta como contato.
  assert.equal(t.validateLead({ name: 'Ana', email: 'ana@exemplo.com' }), '');
  assert.equal(t.validateLead({ name: 'Ana', phone: '(11) 91234-5678' }), '');
  // CPF/CNPJ/CEP vazios não são erro (campos opcionais).
  assert.equal(t.validateLead({ name: 'Ana', phone: '(11) 91234-5678', cpf: '', cnpj: '', cep: '' }), '');
});
