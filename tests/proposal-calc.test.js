'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const calc = require('../src/proposal-calc');
const data = require('../src/proposal-calc-data');

const DEZ = new Date(2026, 11, 23, 12, 0, 0);
const JAN = new Date(2027, 0, 5, 12, 0, 0);

test('dados: 146 series x 10 faixas, sem buraco, com fonte e referencia', () => {
  const series = Object.entries(data.prices);
  assert.equal(series.length, 146);
  for (const [chave, valores] of series) {
    assert.equal(valores.length, 10, chave);
    assert.ok(valores.every((v) => typeof v === 'number' && v > 0), chave);
  }
  assert.match(data.referenceDate, /dezembro\/2026/);
  assert.match(data.source, /conferir NotreOne/);
  // Valor conhecido da tabela do CRM (praca-prices.json): PF SP 29-33.
  assert.equal(data.prices['pf.sp.enfermaria.total'][3], 315.78);
  assert.equal(data.prices['pf.sp.enfermaria.parcial'][3], 399.01);
});

test('faixa etaria igual a do cotador do CRM', () => {
  assert.equal(calc.faixaEtaria(0), '00-18');
  assert.equal(calc.faixaEtaria(18), '00-18');
  assert.equal(calc.faixaEtaria(19), '19-23');
  assert.equal(calc.faixaEtaria(58), '54-58');
  assert.equal(calc.faixaEtaria(59), '59+');
  assert.equal(calc.faixaEtaria(121), null);
  assert.equal(calc.faixaEtaria(32.5), null);
});

test('parseIdades aceita virgula/espaco/e e rejeita token invalido sem descartar vida', () => {
  assert.deepEqual(calc.parseIdades('32, 29 e 5').idades, [32, 29, 5]);
  assert.deepEqual(calc.parseIdades('32 29').idades, [32, 29]);
  assert.deepEqual(calc.parseIdades('').idades, []);
  assert.match(calc.parseIdades('32, abc').erro, /Não entendi/);
  assert.match(calc.parseIdades('150').erro, /fora do limite/);
});

test('PJ SP 2 vidas em dezembro: total/parcial por pessoa, mensal e 1a com 75% OFF', () => {
  const r = calc.simular({ praca: 'sp', modalidade: 'pj', acomodacao: 'enfermaria', idades: [32, 29], hoje: DEZ }, data);
  assert.equal(r.ok, true);
  assert.equal(r.porte, '2-29');
  assert.deepEqual(r.linhas.map((l) => l.total), [155.21, 155.21]);
  assert.deepEqual(r.linhas.map((l) => l.parcial), [206.94, 206.94]);
  assert.equal(r.mensalTotal, 310.42);
  assert.equal(r.mensalParcial, 413.88);
  assert.equal(r.desconto75, true);
  assert.equal(r.primeiraTotal, 77.61);
  assert.equal(r.primeiraParcial, 103.47);
});

test('MEI 1 vida usa porte 1-vida; fora de dezembro nao tem 75% OFF', () => {
  const r = calc.simular({ praca: 'sp', modalidade: 'mei', acomodacao: 'enfermaria', idades: [32], hoje: DEZ }, data);
  assert.equal(r.ok, true);
  assert.equal(r.porte, '1-vida');
  assert.equal(r.mensalTotal, 190.13);
  assert.equal(r.desconto75, true);
  const jan = calc.simular({ praca: 'sp', modalidade: 'mei', acomodacao: 'enfermaria', idades: [32], hoje: JAN }, data);
  assert.equal(jan.desconto75, false);
  assert.equal(jan.primeiraTotal, jan.mensalTotal);
  assert.match(jan.avisos.join(' '), /Sem 75% OFF/);
});

test('PF nunca tem 75% OFF; PF 2+ vidas tem desconto familia de 7% com tabela cheia', () => {
  const r = calc.simular({ praca: 'sp', modalidade: 'pf', acomodacao: 'enfermaria', idades: [32, 29], hoje: DEZ }, data);
  assert.equal(r.ok, true);
  assert.equal(r.desconto75, false);
  assert.equal(r.descontoFamiliaPct, 7);
  assert.equal(r.tabelaTotal, 631.56);
  assert.deepEqual(r.linhas.map((l) => l.total), [293.68, 293.68]);
  assert.equal(r.mensalTotal, 587.36);
  assert.equal(r.primeiraTotal, r.mensalTotal);
  const solo = calc.simular({ praca: 'sp', modalidade: 'pf', acomodacao: 'enfermaria', idades: [32], hoje: DEZ }, data);
  assert.equal(solo.descontoFamiliaPct, 0);
  assert.equal(solo.mensalTotal, 315.78);
});

test('apartamento empresarial cota; apartamento PF diz que nao tem tabela', () => {
  const pj = calc.simular({ praca: 'campinas', modalidade: 'pj', acomodacao: 'apartamento', idades: [40, 38], hoje: DEZ }, data);
  assert.equal(pj.ok, true);
  assert.ok(pj.mensalParcial > pj.mensalTotal);
  const pf = calc.simular({ praca: 'campinas', modalidade: 'pf', acomodacao: 'apartamento', idades: [40], hoje: DEZ }, data);
  assert.equal(pf.ok, false);
  assert.equal(pf.tipo, 'sem-tabela');
  assert.match(pf.erro, /só tem enfermaria/);
});

test('RJ: PF e Smart Rio; empresarial sem Smart Up nao recebe preco chutado', () => {
  const pf = calc.simular({ praca: 'rj', modalidade: 'pf', acomodacao: 'enfermaria', idades: [32], hoje: DEZ }, data);
  assert.equal(pf.ok, true);
  assert.equal(pf.plano, 'Smart Rio');
  assert.equal(pf.mensalTotal, 315.78);
  for (const modalidade of ['pj', 'mei']) {
    const r = calc.simular({ praca: 'rj', modalidade, acomodacao: 'enfermaria', idades: [32, 29], hoje: DEZ }, data);
    assert.equal(r.ok, false);
    assert.equal(r.tipo, 'sem-tabela');
    assert.match(r.erro, /Linha Smart Rio/);
  }
});

test('praca sem tabela Smart Up e 30+ vidas: erro honesto, sem estimativa', () => {
  for (const praca of ['fortaleza', 'goiania', 'sjc', 'ribeirao-preto', 'outra']) {
    const r = calc.simular({ praca, modalidade: 'pj', acomodacao: 'enfermaria', idades: [32, 29], hoje: DEZ }, data);
    assert.equal(r.ok, false, praca);
    assert.equal(r.tipo, 'sem-tabela', praca);
    assert.match(r.erro, /Sem tabela Smart Up/, praca);
  }
  const trinta = calc.simular({ praca: 'sp', modalidade: 'pj', acomodacao: 'enfermaria', idades: Array(30).fill(32), hoje: DEZ }, data);
  assert.equal(trinta.ok, false);
  assert.match(trinta.erro, /30\+ vidas/);
});

test('crianca 0-8 sozinha em SP gera aviso de elegibilidade', () => {
  const r = calc.simular({ praca: 'sp', modalidade: 'pf', acomodacao: 'enfermaria', idades: [5], hoje: DEZ }, data);
  assert.equal(r.ok, true);
  assert.match(r.avisos.join(' '), /0 a 8 anos sozinha/);
  const familia = calc.simular({ praca: 'sp', modalidade: 'pf', acomodacao: 'enfermaria', idades: [32, 5], hoje: DEZ }, data);
  assert.doesNotMatch(familia.avisos.join(' '), /0 a 8 anos sozinha/);
});

test('resumo WhatsApp: sem saudacao, valores escritos, total e parcial explicados, fidelidade', () => {
  const r = calc.simular({ praca: 'sp', modalidade: 'pj', acomodacao: 'enfermaria', idades: [32, 29], hoje: DEZ }, data);
  const texto = calc.resumoWhatsApp(r);
  assert.doesNotMatch(texto, /bom dia|boa tarde|boa noite|^olá|^oi\b/i);
  assert.match(texto, /^Montei sua simulação no Smart Up \(São Paulo\/SP, enfermaria, empresarial \(PJ\), 2 vidas: 32 e 29 anos\)\./);
  assert.match(texto, /Coparticipação total: R\$ 310,42\/mês \(32 anos: R\$ 155,21 · 29 anos: R\$ 155,21\)\. Mensalidade menor;/);
  assert.match(texto, /Coparticipação parcial: R\$ 413,88\/mês .*Mensalidade um pouco maior;/);
  assert.match(texto, /1ª mensalidade com 75% OFF, fechando até 31\/12\/2026: total R\$ 77,61 · parcial R\$ 103,47\./);
  assert.match(texto, /Fidelidade de 12 meses\./);
  assert.match(texto, /a total ou a parcial\?$/);
  assert.equal(calc.resumoWhatsApp({ ok: false }), '');
});

test('resumo PF com desconto familia mostra tabela cheia e nao promete 75% OFF', () => {
  const r = calc.simular({ praca: 'santos', modalidade: 'pf', acomodacao: 'enfermaria', idades: [32, 29], hoje: DEZ }, data);
  const texto = calc.resumoWhatsApp(r);
  assert.match(texto, /desconto família de 7%/);
  assert.match(texto, /Tabela cheia:/);
  assert.doesNotMatch(texto, /75% OFF/);
});
