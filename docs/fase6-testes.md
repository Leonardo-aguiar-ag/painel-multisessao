# Fase 6 — Testes e validação (estado em 2026-12-08)

Branch `fix/auditoria-estabilizacao-v02214`, versão 0.22.13. Nenhum código de
produção foi alterado, exceto o script `check` no `package.json` (e a adição
de `typescript` como devDependency). Nenhum teste simula sucesso sem validar
o esperado; nenhum dado real de cliente é usado (CPFs/CNPJs fictícios,
válidos só no formato).

## Comandos

| Comando | Estado |
|---|---|
| `npm run check` | PASSA — agora cobre os 16 arquivos `.js` de `src/` (antes 9) |
| `npm run typecheck` | PASSA — `tsc --noEmit --strict` em `src/infra-types.ts` (novo) |
| `npm test` | 56 testes: **42 passam, 14 falham** — todas as falhas são testes de especificação aguardando a Fase 3 (ver abaixo) |

## Testes novos (38)

| Arquivo | Testes | Estado |
|---|---|---|
| `tests/sales-tools.test.js` | 10 | ✅ passam — CPF/CNPJ, `parseCsv`, `calculateExpression`, `validateLead`, `normalizePhone` |
| `tests/task-views.test.js` | 12 | ✅ passam — semana, calendário, dashboard, tabs/filtros/stats, escape |
| `tests/csp-regression.test.js` | 2 | ❌ 1 falha (detector, aguardando Fase 3) + 1 passa (guarda contra `'unsafe-inline'`) |
| `tests/google-calendar-spec.test.js` | 10 | ❌ 9 falham, 1 passa (recuperação do 410) — aguardando Fase 3 |
| `tests/app-lock-spec.test.js` | 4 | ❌ 4 falham — aguardando Fase 3 |

Testes pré-existentes: 18, todos passando.

## Falhas esperadas (aguardando Fase 3)

**CSP** (`tests/csp-regression.test.js`) — 7 inline no estado atual:
`task-views.js:68` (`ondragover`), `renderer.js:118` (`onerror`),
`operations.js:36` (`style="width:…%"`), `renderer.js:421` (3×
`style="max-width:120px"`), `sales-tools.js:153` (`style="align-self:end"`).

**Google Agenda** (`tests/google-calendar-spec.test.js`) — no estado atual:
`pull()` sem paginação (descarta páginas após a 1ª); 410 em recursão sem
limite (o teste registrou 12.000 requisições sem concluir); 401/429/5xx
lançam erro em vez de retornar `{ ok: false, reason }`; `sync()` enfileira
401/429/5xx em vez de devolver erro estruturado.

**App lock** (`tests/app-lock-spec.test.js`) — no estado atual: senha mínima
é 6 (não 8) e não há limitação de tentativas.

## Contratos assumidos para a Fase 3 (alinhar na integração)

Os testes de especificação codificam estas decisões; se a Fase 3 divergir,
o teste sinaliza e o contrato deve ser alinhado explicitamente:

- `pull()` com sucesso: `{ ok: true, items: [...] }` — o teste aceita
  também o array puro legado; o formato exigido é o do ERRO.
- Reasons: `'google_unauthorized'` (401) e `'google_rate_limited'` (429);
  para 5xx exige-se apenas `reason` string não vazia.
- 410: no máximo 1 retry (2 requisições); se persistir, erro estruturado.
- 429/5xx: no máximo 4 requisições (1 + 3 retries); exige-se algum atraso
  entre tentativas (tempo simulado ≥ 250 ms) — sem fixar a base (o
  diagnóstico sugere 1 s → 4 s → 16 s).
- App lock: bloqueio TEMPORÁRIO após N falhas consecutivas, com N ≤ 10;
  expira em ≤ 10 min simulados; acerto zera o contador. O diagnóstico
  admite "atraso progressivo e/ou bloqueio temporário" — estes testes
  codificam o bloqueio temporário.

## Alinhamentos feitos na integração (Fase 3 + Fase 6)

- **401 não limpa o syncToken.** A Fase 3 apagava `syncToken` junto com
  os tokens no 401; o teste de especificação exigia preservação. Decisão:
  só o 410 invalida o syncToken (ele sobrevive à reautenticação); apagá-lo
  forçaria um full sync de 90 dias a cada reconexão. Implementação alterada
  nos 6 pontos de 401 de `src/google-calendar.js`; teste da Fase 3
  atualizado para afirmar a preservação.
- **sync() com 429 esgotado ENFILEIRA (não retorna erro seco).** O teste de
  especificação original esperava erro estruturado sem fila; a Fase 3
  enfileira o item para o flushQueue retentar depois (limitado a 3
  tentativas, depois `flushFailed`). Decisão: manter a fila — descartar o
  item perderia a sincronização do lembrete; só erros permanentes (401/403
  não-rate-limit/400) retornam sem enfileirar. Teste de especificação
  realinhado.
- **configure() sem campo extra.** A Fase 3 devolvia
  `{ ok: false, reason: 'password_too_short', minLength: 8 }`; a
  especificação exige o objeto exato sem `minLength` (o renderer usa
  mensagem fixa). Implementação alterada.
- **Harness do teste de expiração do bloqueio.** O teste habilitava os
  timers mockados DEPOIS de disparar o bloqueio; ao habilitar, o Date
  mockado recomeça em 0 (verificado empiricamente), então um bloqueio criado
  com o relógio real nunca expiraria nos 10 min simulados. Harness corrigido
  (habilitar antes de disparar); contrato de comportamento inalterado.

## infra-types.ts

Não é referenciado por nenhum arquivo `.js` (verificado por grep em
`src/`): é arquivo morto no momento (tipos da migração para TS). NÃO foi
removido — a remoção de código morto é da Fase 7. O `typecheck` valida
que ele continua compilando.

## Observação encontrada (não é falha de teste)

`formatDate()`/`asDate()` em `src/task-views.js`: entrada inválida recai
silenciosamente para a data atual em vez de sinalizar erro (só opções
`Intl` inválidas devolvem `'Data inválida'`). O teste documenta o
comportamento atual; avaliar na Fase 7 se vale trocar o fallback por erro
explícito.

## Fora do escopo (não testado aqui)

Formato v2 de backup e restauração com snapshot — são da Fase 4.
