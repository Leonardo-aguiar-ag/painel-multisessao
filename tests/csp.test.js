const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Regressão da Fase 3 (A-01): a CSP de index.html não tem 'unsafe-inline', então
// nenhum template do renderer pode usar handler inline (on*) nem style="...".
// Atribuições via CSSOM (element.style.* / setProperty) continuam permitidas e
// não são capturadas por este teste.
const RENDERER_SOURCES = [
  'src/renderer.js',
  'src/productivity.js',
  'src/operations.js',
  'src/operations-core.js',
  'src/sales-tools.js',
  'src/task-views.js',
  'src/index.html',
  'src/reminder-floater.html',
  'src/reminder-float-preload.js'
];

test('nenhum template do renderer usa handler inline (on*)', () => {
  for (const rel of RENDERER_SOURCES) {
    const content = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    const hits = [...content.matchAll(/ on[a-z]+=("[^"]*"|'[^']*')/g)].map((m) => m[0]);
    assert.deepEqual(hits, [], `${rel} contém handler inline: ${hits.join(', ')}`);
  }
});

test('nenhum template do renderer usa style="..." inline', () => {
  for (const rel of RENDERER_SOURCES) {
    const content = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    assert.ok(!content.includes('style="'), `${rel} contém style=" inline`);
    assert.ok(!content.includes("style='"), `${rel} contém style=' inline`);
  }
});

test('a CSP de index.html continua restritiva (sem unsafe-inline/unsafe-eval)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src/index.html'), 'utf8');
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] || '';
  assert.ok(csp.includes("style-src 'self'"), 'CSP deve manter style-src self');
  assert.ok(csp.includes("script-src 'self'"), 'CSP deve manter script-src self');
  assert.ok(!csp.includes('unsafe-inline'), 'CSP não pode ter unsafe-inline');
  assert.ok(!csp.includes('unsafe-eval'), 'CSP não pode ter unsafe-eval');
});

test('a visão semana não usa ondragover e o dragover é delegado', () => {
  const taskViews = fs.readFileSync(path.join(__dirname, '..', 'src/task-views.js'), 'utf8');
  assert.ok(!taskViews.includes('ondragover'), 'task-views.js não pode ter ondragover');
  assert.ok(taskViews.includes('data-week-date'), 'a seção do dia mantém data-week-date para o drop delegado');
  const productivity = fs.readFileSync(path.join(__dirname, '..', 'src/productivity.js'), 'utf8');
  assert.ok(productivity.includes("addEventListener('dragover'"), 'productivity.js precisa do listener delegado de dragover');
  assert.ok(productivity.includes("addEventListener('drop'"), 'productivity.js mantém o listener delegado de drop');
});

test('as barras do dashboard usam classe de nível, não largura inline', () => {
  const operations = fs.readFileSync(path.join(__dirname, '..', 'src/operations.js'), 'utf8');
  assert.ok(operations.includes('progress-fill level-'), 'operations.js deve usar .progress-fill.level-N');
  const css = fs.readFileSync(path.join(__dirname, '..', 'src/styles.css'), 'utf8');
  assert.ok(css.includes('.progress-fill.level-0{width:0}'), 'styles.css precisa de .progress-fill.level-0');
  for (const level of [10, 50, 100]) assert.ok(css.includes(`.progress-fill.level-${level}{width:${level}%}`), `styles.css precisa de .progress-fill.level-${level}`);
});
