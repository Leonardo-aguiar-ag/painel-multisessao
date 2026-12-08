/**
 * Teste de regressão da CSP (A-01, Fase 3.2).
 *
 * A CSP de src/index.html não permite `'unsafe-inline'`: qualquer handler
 * (`on...=`) ou `style="..."` inline em templates do renderer é bloqueado
 * pelo Chromium e a funcionalidade quebra em silêncio (ex.: o `ondragover`
 * da visão semana impedia o reagendamento por arrastar; o `style="width:…%"`
 * do dashboard deixava a barra sem preenchimento).
 *
 * Este teste é uma varredura estática: falha se encontrar handler inline ou
 * estilo inline dentro de marcação HTML em task-views.js, operations.js,
 * renderer.js, sales-tools.js e index.html. A correção é da Fase 3 (remover
 * os inline, sem afrouxar a CSP) — até a integração da Fase 3, este teste
 * FALHA de propósito e funciona como detector.
 *
 * Violações conhecidas no estado atual (2026-12-08, pré-Fase 3):
 *   - src/task-views.js:68        ondragover="event.preventDefault()"
 *   - src/renderer.js:118         onerror="this.hidden=true;..."
 *   - src/operations.js:36        style="width:…%"
 *   - src/renderer.js:421 (×3)    style="max-width:120px"
 *   - src/sales-tools.js:153      style="align-self:end"
 *
 * Falsos positivos evitados: `on...` precisa começar num limite de palavra
 * (não casa o final de `content=`/`responsible=`), e o achado precisa estar
 * dentro de uma tag HTML (`<` mais recente que `>` antes do achado) — assim
 * `style = 'warn'` (parâmetro JS em renderer.js:243) e atribuições via
 * CSSOM (`el.style.width = ...`) não são sinalizados.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FILES = ['src/task-views.js', 'src/operations.js', 'src/renderer.js', 'src/sales-tools.js', 'src/index.html'];
const INLINE_HANDLER = /(?:^|[\s"'<])on[a-z]{2,}\s*=\s*["']/g;
const INLINE_STYLE = /(?:^|[\s"'<])style\s*=\s*["']/g;

function scan(file) {
  const content = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const violations = [];
  for (const [kind, pattern] of [['handler inline', INLINE_HANDLER], ['style inline', INLINE_STYLE]]) {
    pattern.lastIndex = 0;
    for (const match of content.matchAll(pattern)) {
      const index = match.index;
      // Só conta se estiver dentro de uma tag HTML: o `<` mais recente
      // precisa vir depois do `>` mais recente antes do achado.
      if (content.lastIndexOf('<', index) <= content.lastIndexOf('>', index)) continue;
      const line = content.slice(0, index).split('\n').length;
      violations.push(`${file}:${line} (${kind}: ${match[0].trim()})`);
    }
  }
  return violations;
}

test('nenhum handler ou estilo inline nos templates do renderer (CSP sem unsafe-inline)', () => {
  const violations = FILES.flatMap(scan);
  assert.deepEqual(
    violations,
    [],
    `Inline proibido pela CSP encontrado (remover na Fase 3, sem afrouxar a CSP):\n${violations.join('\n')}`,
  );
});

test('a CSP declarada não contém unsafe-inline (não afrouxar a CSP para "corrigir")', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.html'), 'utf8');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)?.[1] || '';
  assert.ok(csp.length > 0, 'meta CSP não encontrada em src/index.html');
  assert.ok(!csp.includes("'unsafe-inline'"), `CSP afrouxada com 'unsafe-inline': ${csp}`);
  assert.ok(!csp.includes("'unsafe-eval'"), `CSP afrouxada com 'unsafe-eval': ${csp}`);
});
