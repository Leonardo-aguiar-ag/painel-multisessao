# Integração da Fase 2 — ganchos em `src/main.js` / `src/preload.js` / `src/renderer.js`

> **Escopo deste documento:** especificação EXATA do que a onda de
> integração deve aplicar para ligar o trabalho de núcleo da Fase 2
> (roadmap, itens 4 e 11 — E2E, telemetria, i18n e exportação de
> histórico). Cada seção foi escrita pelo agente responsável pelo
> núcleo correspondente; **nada aqui foi aplicado ainda**. Antes de
> aplicar cada gancho, confirmar a âncora no arquivo atual com
> `grep -n` (as linhas são aproximadas; a âncora de função/trecho é a
> referência estável).
>
> **Base:** branch `feat/roadmap-fase2`, v0.23.0 (Fase 1 aplicada).

---

## Exportação de histórico

**Núcleo pronto:** `src/export-history.js` (módulo puro, sem Electron)
+ testes em `tests/export-history.test.js` (13 testes passando).
Nada em `src/main.js`, `src/preload.js` ou `src/renderer.js` foi tocado
nesta entrega.

### O que é exportado e o que NÃO é

**Exportado — só dados locais do painel, já existentes no cofre:**

| Tipo (`kind`) | Fonte real no código | Campos |
|---|---|---|
| `leads` | `normalizeLead` (`src/sales-tools.js`) / `cleanBackupLeads` (`src/backup-format.js`) | Nome, telefone, e-mail, CPF, CNPJ, empresa, CEP, cidade, UF, etapa, responsável, observações, checklist concluído (x/6), nº de ligações, data e resultado da última ligação, criado/atualizado em |
| `activity` | `state.activity` (`{id, title, detail, at}`, `src/renderer.js:253`) e notificações locais da Inbox (`{createdAt, accountLabel, type, title, message\|detail}`, `src/operations.js` / `src/productivity.js`) | Data, conta, tipo, título, resumo |
| `metrics` | `accounts:metrics` (`src/main.js:2204`): contadores observados no DOM + `sessionResponseTimes` | Conta, recebidas, enviadas, total, tempo de resposta (ms), sessão ativa, última observação |
| Relatório PDF | Mesmas fontes acima + lembretes (`cleanBackupReminders`, `src/backup-format.js`) e notas (só título + data de atualização) | Seções por tipo, com título, data de geração e contagens |

**NÃO exportado — conteúdo de conversas do WhatsApp.** O painel não
armazena o conteúdo das conversas: o que existe localmente são
contadores observados no DOM do WhatsApp Web (recebidas/enviadas),
o histórico de atendimento registrado manualmente no painel
(`state.activity`) e metadados de notificações (contato, título e o
trecho observado pelo painel). A exportação nunca inclui o texto das
mensagens do WhatsApp, e nenhum canal novo lê o DOM das views para
esse fim. O rodapé do relatório HTML deixa isso explícito ao usuário.

**Privacidade:** a exportação é uma ação EXPLÍCITA do usuário — nada
é exportado automaticamente, em segundo plano ou por agendamento.
O usuário escolhe o arquivo de destino a cada exportação
(`dialog.showSaveDialog`); o arquivo é gravado localmente com modo
`0o600`, no mesmo padrão do `tools:save-text` (`src/main.js:2468`).
Os dados exportados continuam no cofre cifrado; a exportação não
apaga nem altera nada.

### API do núcleo (não reimplementar — só chamar)

```js
const {
  buildHistoryCsv,   // (kind, rows) -> string CSV com BOM UTF-8
  buildReportHtml,   // (data) -> string HTML pronta para printToPDF
  suggestedFilename, // (kind, 'csv'|'pdf', date?) -> 'leads-2026-12-10.csv'
  EXPORT_KINDS       // ['leads', 'activity', 'metrics']
} = require('./export-history.js');
```

- `buildHistoryCsv(kind, rows)`: `kind` é `'leads'`, `'activity'` ou
  `'metrics'`; lança `Error` com mensagem em pt-BR quando a lista é
  vazia, não é lista, excede 10.000 linhas ou tem registro inválido
  (ex.: lead sem nome, métrica sem conta). O handler deve repassar a
  mensagem como `reason: 'invalid_data'` + `message` para o renderer
  exibir no toast.
- CSV: separador `;` (padrão do Excel em pt-BR; o importador do
  painel já aceita `,` ou `;`), quebras `\r\n`, BOM UTF-8 no início,
  escape RFC 4180 (aspas viram `""`, célula com `;`, aspas, quebra de
  linha ou espaço nas bordas vai entre aspas). Células que começam com
  `=`, `+`, `-`, `@`, tab ou retorno de carro ganham um apóstrofo
  inicial anti-fórmula (não exibido pelo Excel; o importador do painel
  ignora caracteres não numéricos ao normalizar telefones).
- `buildReportHtml(data)`: `data = { generatedAt?, leads?, activity?,
  reminders?, metrics?, notes? }` — só as seções presentes e não vazias
  entram no relatório; lança `Error` quando não há nenhuma seção com
  dados. O HTML já escapa todos os valores (proteção contra injeção via
  nome de lead/nota) e traz CSS embutido próprio para impressão.
- `suggestedFilename(kind, ext)`: nomes `leads-AAAA-MM-DD.csv`,
  `historico-atendimento-AAAA-MM-DD.csv`,
  `metricas-por-conta-AAAA-MM-DD.csv`,
  `relatorio-historico-AAAA-MM-DD.pdf`.

### Gancho 1 — handlers IPC em `src/main.js`

**Âncora:** junto aos handlers `tools:*` (`src/main.js:2440-2480`,
`tools:save-text` em `:2468` é o modelo a seguir: `showSaveDialog` →
`canceled` → `fs.writeFileSync(..., { encoding: 'utf8', mode: 0o600 })`
→ `{ ok: true, filePath }` / `{ ok: false, reason }`). Proteger os dois
handlers com `withLockGate` (`src/main.js:439`), como os demais
handlers — exportar com o app bloqueado não é permitido.

```js
const { buildHistoryCsv, buildReportHtml, suggestedFilename } = require('./export-history.js');

ipcMain.handle('history:export-csv', withLockGate(async (_event, kind) => {
  try {
    const rows = historyRowsForKind(kind); // ver "origem dos dados" abaixo
    const csv = buildHistoryCsv(kind, rows);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Exportar histórico como CSV',
      defaultPath: path.join(app.getPath('documents'), suggestedFilename(kind, 'csv')),
      filters: [{ name: 'CSV', extensions: ['csv'] }]
    });
    if (result.canceled || !result.filePath) return { ok: false, reason: 'cancelled' };
    const filePath = path.extname(result.filePath).toLowerCase() === '.csv' ? result.filePath : `${result.filePath}.csv`;
    fs.writeFileSync(filePath, csv, { encoding: 'utf8', mode: 0o600 });
    return { ok: true, filePath };
  } catch (error) { return { ok: false, reason: 'export_failed', message: error.message }; }
}));

ipcMain.handle('history:export-pdf', withLockGate(async () => {
  try {
    const html = buildReportHtml(historyReportData()); // ver "origem dos dados" abaixo
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Exportar relatório como PDF',
      defaultPath: path.join(app.getPath('documents'), suggestedFilename('report', 'pdf')),
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    });
    if (result.canceled || !result.filePath) return { ok: false, reason: 'cancelled' };
    const filePath = path.extname(result.filePath).toLowerCase() === '.pdf' ? result.filePath : `${result.filePath}.pdf`;
    // Janela oculta só para renderizar o HTML e gerar o PDF; destruir ao final.
    const pdfWindow = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    try {
      await pdfWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const pdf = await pdfWindow.webContents.printToPDF({ printBackground: true, landscape: false, margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 } });
      fs.writeFileSync(filePath, pdf, { mode: 0o600 });
    } finally { pdfWindow.destroy(); }
    return { ok: true, filePath };
  } catch (error) { return { ok: false, reason: 'export_failed', message: error.message }; }
}));
```

**Origem dos dados (não inventar campos — usar o que o main já tem):**

```js
function historyRowsForKind(kind) {
  if (kind === 'leads') return Array.isArray(vaultMemory.leads) ? vaultMemory.leads : [];
  if (kind === 'activity') return Array.isArray(vaultMemory.activity) ? vaultMemory.activity : [];
  if (kind === 'metrics') {
    // Mesma fonte do handler 'accounts:metrics' (src/main.js:2204):
    // getMessageStats(accountId) + sessionResponseTimes.
    return readAccounts().map((account) => ({ ...getMessageStats(account.id), responseTimeMs: sessionResponseTimes.get(account.id) ?? null, active: waViews.has(account.id), accountLabel: account.label, accountId: account.id }));
  }
  throw new Error(`Tipo de exportação desconhecido: "${kind}".`);
}
function historyReportData() {
  return {
    generatedAt: new Date().toISOString(),
    leads: Array.isArray(vaultMemory.leads) ? vaultMemory.leads : [],
    activity: Array.isArray(vaultMemory.activity) ? vaultMemory.activity : [],
    reminders: Array.isArray(vaultMemory.reminders) ? vaultMemory.reminders : [],
    metrics: historyRowsForKind('metrics'),
    notes: Array.isArray(vaultMemory.notes) ? vaultMemory.notes : []
  };
}
```

Detalhes: `vaultMemory` é a fonte de leads/activity/reminders/notes
(ver `src/main.js:122` e `:2382`); a agenda (`vaultMemory.agenda`)
não entra no relatório — os lembretes de `vaultMemory.reminders` já
cobrem os follow-ups, e a agenda tem o próprio fluxo de Google Agenda.
Se `buildReportHtml` lançar "Não há dados locais", devolver
`{ ok: false, reason: 'empty' }` para o renderer avisar "Não há dados
locais para exportar." em vez de erro genérico.

### Gancho 2 — exposição em `src/preload.js`

**Âncora:** `window.panelApi.tools` (`src/preload.js:75-77`,
`saveText: (title, content) => ipcRenderer.invoke('tools:save-text', ...)`).
Acrescentar, no mesmo objeto `panelApi`:

```js
history: {
  exportCsv: (kind) => ipcRenderer.invoke('history:export-csv', kind),
  exportPdf: () => ipcRenderer.invoke('history:export-pdf')
}
```

Não expor nenhum outro canal: o renderer nunca recebe os dados brutos
para montar CSV/HTML — só pede a exportação e recebe `{ ok, filePath }`.

### Gancho 3 — botões na UI (`src/renderer.js` / `src/sales-tools.js`)

Colocar os botões onde o usuário já está olhando para aqueles dados
(não criar página nova):

1. **Página Leads** (`renderLeads`, `src/sales-tools.js`, toolbar que
   hoje tem "Importar CSV" e "＋ Novo lead"): acrescentar
   `<button class="btn btn-small" data-action="history-export-csv" data-kind="leads">Exportar CSV</button>`.
   É o espelho da importação que já existe ali.
2. **Dashboard comercial** (`renderDashboard`, `src/operations.js`,
   heading que hoje tem "Abrir Inbox"): acrescentar
   `<button class="btn btn-small" data-action="history-export-pdf">Exportar relatório (PDF)</button>`.
   O relatório inclui leads, atividade, lembretes, métricas e notas —
   o mesmo conteúdo do dashboard.
3. **Lembretes e Agenda** (heading em `src/renderer.js:405`, toolbar
   que hoje tem "Mostrar pop-up", "＋ Novo lembrete" e
   "＋ Novo compromisso"): acrescentar
   `<button class="btn btn-small" data-action="history-export-csv" data-kind="activity">Exportar histórico (CSV)</button>`.
4. **Diagnóstico avançado** (`renderDiagnostics`, `src/operations.js`,
   heading com "Medir memória"): acrescentar
   `<button class="btn btn-small" data-action="history-export-csv" data-kind="metrics">Exportar métricas (CSV)</button>`.

**Ações no renderer** (no `handleAction` correspondente, seguindo o
padrão de `sales-export-note-txt` em `src/sales-tools.js:258`):

```js
if (action === 'history-export-csv' || action === 'history-export-pdf') {
  const kind = button.dataset.kind || '';
  const result = await (action === 'history-export-pdf'
    ? window.panelApi.history.exportPdf()
    : window.panelApi.history.exportCsv(kind));
  if (result?.ok) toast(`Exportado para ${result.filePath}.`);
  else if (result?.reason === 'cancelled') { /* usuário cancelou: silêncio */ }
  else if (result?.reason === 'empty') toast('Não há dados locais para exportar.', 'warn');
  else toast(result?.message || 'Não foi possível exportar o histórico.', 'error');
  return true;
}
```

Não desabilitar os botões quando o cofre está bloqueado para escrita:
a exportação é só leitura, e o bloqueio por senha já é aplicado no main
via `withLockGate` (o renderer mostra o erro devolvido). Não mostrar
prévia do conteúdo exportado na UI — o usuário confere no arquivo.

### Checklist de verificação da integração

- [ ] `npm run check` passa (incluir `node --check src/export-history.js`
      na lista do script `check` em `package.json` — o script atual
      enumera os arquivos e o novo módulo ainda não está na lista;
      **não** foi alterado nesta entrega porque `package.json` está
      fora do escopo dela).
- [ ] `npm test` passa (os 13 testes de `tests/export-history.test.js`
      já cobrem o núcleo; a integração não precisa de teste novo, mas
      deve rodar a suíte inteira).
- [ ] Exportar cada `kind` com dados reais e abrir o CSV no Excel
      (pt-BR): acentos corretos, `;` como separador, quebras de linha
      dentro de observações preservadas.
- [ ] Exportar o PDF e conferir que nenhuma seção traz conteúdo de
      conversa do WhatsApp.
- [ ] Cancelar o diálogo de salvar não gera erro nem toast.
- [ ] Exportar com o app bloqueado por senha é recusado pelo gate.
- [ ] Exportar sem nenhum dado local mostra "Não há dados locais para
      exportar." (não um erro genérico).


---

## Telemetria opt-in e i18n

**Núcleo pronto:** `src/telemetry.js` (módulo puro, sem Electron) +
`src/i18n/` (`pt-BR.json`, `en.json`, `es.json`, `index.js`) + testes em
`tests/telemetry.test.js` (8 testes) e `tests/i18n.test.js` (8 testes).
Nada em `src/main.js`, `src/preload.js`, `src/renderer.js`,
`package.json` ou `src/index.html` foi tocado nesta entrega. Detalhes do
núcleo em `docs/telemetria-i18n.md`.

### O que o núcleo já entrega (não reimplementar)

| Recurso | Origem | Uso |
|---|---|---|
| `createTelemetry({ enabled, dsn, release, logger })` → `{ captureError, setEnabled, isEnabled, setDsn, getDsn, getStatus }` | `src/telemetry.js` | Instância única no main; `captureError` só envia com opt-in + DSN |
| `sanitizeContext`, `buildPayload`, `ALLOWED_CONTEXT_KEYS` | `src/telemetry.js` | Allowlist de campos técnicos; nunca enviar `message`/`text`/`body`/nomes/telefones |
| `t(key, lang, vars)`, `listLanguages()`, `normalizeLanguage(lang)`, `listKeys(lang)` | `src/i18n/index.js` | Tradução com fallback para pt-BR; chave inexistente devolve a própria chave |
| `pt-BR.json` / `en.json` / `es.json` | `src/i18n/` | Mesmas chaves nos três idiomas (paridade coberta por `tests/i18n.test.js`) |

### Gancho A — inicializar a telemetria no main e ligar os handlers de erro

**Âncora 1 — criação da instância:** `src/main.js:11` (`require` do
logger) e `:23` (`createLogger('main', …)`). Logo abaixo da linha 23,
adicionar:

```js
const { createTelemetry } = require('./telemetry');
const telemetry = createTelemetry({
  enabled: false, // padrão desligado; o valor real vem de readAppPreferences (gancho B)
  dsn: '',        // placeholder vazio por padrão; ver gancho B
  release: app.getVersion(),
  logger,
});
```

**Âncora 2 — preferências persistidas:** `src/main.js:113`
(`let appPreferences = { … }`). Adicionar os campos:

```js
telemetryEnabled: false, telemetryDsn: '', language: 'pt-BR',
```

**Âncora 3 — leitura das preferências:** `readAppPreferences()`,
`src/main.js:129-162`. Dentro do objeto atribuído a `appPreferences`,
adicionar:

```js
telemetryEnabled: value.telemetryEnabled === true,
telemetryDsn: typeof value.telemetryDsn === 'string' ? value.telemetryDsn.trim().slice(0, 500) : '',
language: typeof value.language === 'string' ? value.language.slice(0, 10) : 'pt-BR',
```

E, ao final de `readAppPreferences()` (antes do `return appPreferences`),
sincronizar a instância — sem isso o opt-in salvo nunca liga o envio:

```js
telemetry.setEnabled(appPreferences.telemetryEnabled);
telemetry.setDsn(appPreferences.telemetryDsn);
```

**Âncora 4 — atualização via UI:** `updatePreferences(patch)`,
`src/main.js:310-337`. Adicionar, junto ao laço dos booleanos (`for (const
key of ['closeToTray', …])`, por volta da linha 319):

```js
if (Object.hasOwn(patch, 'telemetryEnabled')) {
  appPreferences.telemetryEnabled = Boolean(patch.telemetryEnabled);
  telemetry.setEnabled(appPreferences.telemetryEnabled);
}
if (Object.hasOwn(patch, 'telemetryDsn')) {
  appPreferences.telemetryDsn = String(patch.telemetryDsn || '').trim().slice(0, 500);
  telemetry.setDsn(appPreferences.telemetryDsn);
}
if (Object.hasOwn(patch, 'language')) {
  const { normalizeLanguage } = require('./i18n');
  appPreferences.language = normalizeLanguage(patch.language);
}
```

O canal IPC já existe e não precisa mudar: `app:preferences:update`
(`src/main.js:2156`) devolve `{ ...appPreferences }`, então os três campos
novos voltam ao renderer automaticamente em `app:preferences:load`
(`src/main.js:2155`).

**Âncora 5 — DSN:** o DSN **não** vai hardcoded no código. Fontes, nesta
ordem de prioridade: (1) `telemetryDsn` salvo em `preferences.json` (o
publicador/distribuidor define o DSN na primeira configuração, pela UI de
Configurações — campo `settings.telemetry.dsnLabel`); (2) variável de
ambiente `PAINEL_TELEMETRY_DSN` no build de distribuição (opcional, lida
em `readAppPreferences` só se não houver DSN salvo). **Nunca** commitar um
DSN real no repositório. Sem DSN, `captureError` devolve `no_dsn` e nada é
enviado — esse é o comportamento esperado até o publicador configurar um.

**Âncora 6 — handlers de erro global do main:** hoje **não existe** nenhum
`process.on('uncaughtException')` nem `process.on('unhandledRejection')`
em `src/main.js` (verificado por grep em 2026-12-10). Adicionar, logo após
a criação da instância (gancho A1), antes de `app.whenReady()`
(`src/main.js:2712`):

```js
process.on('uncaughtException', (error) => {
  logger.logError('main_uncaught_exception', error, { scope: 'main' });
  telemetry.captureError(error, { scope: 'main', feature: 'main-process' });
});
process.on('unhandledRejection', (reason) => {
  const error = reason instanceof Error ? reason : new Error(String(reason ?? 'unhandled rejection'));
  logger.logError('main_unhandled_rejection', error, { scope: 'main' });
  telemetry.captureError(error, { scope: 'main', feature: 'main-process' });
});
```

Regra: o handler **nunca** pode lançar — `captureError` já é try/catch por
dentro (falha de envio devolve `sdk_error` e registra no log local), mas
não se deve colocar mais nada no handler além das duas chamadas acima.

**Âncora 7 — erro global do renderer:** hoje **não existe** nenhum
`window.addEventListener('error')` / `unhandledrejection` em
`src/renderer.js` (verificado por grep). A integração deve: (a) expor no
preload um canal de envio — em `src/preload.js:9-15`, dentro de
`contextBridge.exposeInMainWorld('panelApi', { … })`, adicionar:

```js
telemetry: { captureError: (name, stack, scope) => ipcRenderer.invoke('telemetry:capture-error', { name, stack, scope }) },
```

(b) no main, registrar o handler (perto dos demais `ipcMain.handle`, ex.:
após `src/main.js:2156`):

```js
ipcMain.handle('telemetry:capture-error', withLockGate((_event, payload) => {
  if (!payload || typeof payload !== 'object') return { ok: false };
  const error = new Error(String(payload.name || 'renderer error'));
  error.stack = typeof payload.stack === 'string' ? payload.stack : '';
  // O renderer envia SÓ nome + pilha: a mensagem nunca cruza o IPC.
  telemetry.captureError(error, { scope: payload.scope === 'session-health' ? 'session-health' : 'main' });
  return { ok: true };
}));
```

(c) no renderer, no `init()` (por volta de `src/renderer.js:1471`, onde
`onboardingDismissed` é lido de `localStorage`), adicionar:

```js
window.addEventListener('error', (event) => {
  window.panelApi.telemetry?.captureError(event.error?.name || 'Error', event.error?.stack || '', 'main');
});
window.addEventListener('unhandledrejection', (event) => {
  const error = event.reason instanceof Error ? event.reason : new Error(String(event.reason ?? 'unhandled rejection'));
  window.panelApi.telemetry?.captureError(error.name, error.stack || '', 'main');
});
```

**Atenção:** no renderer, enviar **só** `name` + `stack` — nunca
`event.message` nem `event.error.message`, porque a mensagem pode conter
texto da página (ex.: erro de parsing com trecho de conversa). A pilha é
sanitizada no `src/telemetry.js` (primeira linha removida).

**Âncora 8 — dependência do SDK:** se (e somente se) houver um DSN real
para apontar, instalar `@sentry/electron` (`npm install
@sentry/electron`) — decisão do agente de integração, fora desta
especificação. Sem o pacote, a telemetria continua válida em modo "só log
local" e os testes passam. Após instalar, validar com `npm run check` +
`npm test` e um erro de teste com opt-in ligado.

### Gancho B — UI de consentimento opt-in (Configurações)

**Âncora:** `renderSettings()`, `src/renderer.js:447-470`, e o handler
`save-preferences`, `src/renderer.js:1151-1166`.

1. **Nova seção** em `renderSettings()`, logo após a seção "Hibernação de
   sessões" (`src/renderer.js:453-455`), usando as chaves já existentes em
   `src/i18n/pt-BR.json` (`settings.telemetry.*`):

```html
<section class="card setting-card"><h2>Relatório de erros (telemetria)</h2>
  <p>Quando ativado, o painel envia relatórios de erros técnicos para ajudar a corrigir falhas. Nunca são enviados conteúdo de mensagens, nomes de contatos, números de telefone ou qualquer dado pessoal — só metadados técnicos do erro. Desligado por padrão.</p>
  <div class="preference-grid">
    <label class="checkbox-line"><input id="pref-telemetry-enabled" type="checkbox"> Enviar relatórios de erro anonimizados</label>
  </div>
  <div class="field"><label for="pref-telemetry-dsn">DSN do Sentry (opcional)</label>
    <input id="pref-telemetry-dsn" type="text" maxlength="500" placeholder="https://...@sentry.io/1">
    <div class="field-help">Sem DSN configurado, nenhum relatório é enviado mesmo com a opção ativada. O DSN é definido pela organização que distribui o painel.</div>
  </div>
  <div class="toolbar setting-toolbar"><button class="btn btn-primary btn-small" data-action="save-preferences">Salvar preferências</button></div>
</section>
```

2. **Salvar:** no handler `save-preferences` (`src/renderer.js:1151`),
   incluir no objeto passado a `window.panelApi.preferences.update`:
   `telemetryEnabled: Boolean($('#pref-telemetry-enabled')?.checked)` e
   `telemetryDsn: $('#pref-telemetry-dsn')?.value || ''`. O estado inicial
   dos controles vem de `state.preferences.telemetryEnabled` /
   `state.preferences.telemetryDsn` (que já voltam em
   `app:preferences:load`, gancho A4).
3. **Seletor de idioma** (mesma seção de Configurações, ou nova seção
   "Idioma" ao lado da telemetria): `<select id="pref-language">` com as
   opções de `listLanguages()` (`pt-BR`, `en`, `es` — chaves
   `language.pt-BR` / `language.en` / `language.es`). Salvar via
   `preferences.update({ language })`; a troca de idioma da UI só vale
   após reiniciar o painel (a migração é por tela — gancho C — e o
   renderer hoje é pt-BR fixo).
4. **Não** colocar o interruptor de telemetria no modal de termos
   (`src/index.html:51`): o consentimento é uma preferência reversível em
   Configurações, não um aceite único no primeiro uso.

### Gancho C — como plugar `t()` no renderer (exemplo de migração de uma tela)

**Estado atual:** o renderer é carregado por `<script>` clássico
(`src/index.html`, fim do `<body>`), sem bundler e sem CommonJS — por isso
`src/i18n/index.js` (Node) **não** pode ser importado direto no renderer.
A integração deve expor a tradução via preload:

1. **Preload** (`src/preload.js:9-15`): adicionar, dentro do
   `exposeInMainWorld`, um namespace de i18n carregado do main:

```js
i18n: {
  t: (key, vars) => ipcRenderer.invoke('i18n:t', { key, vars }),
  language: () => ipcRenderer.invoke('i18n:language'),
  languages: () => ipcRenderer.invoke('i18n:languages'),
},
```

2. **Main:** registrar os três handlers (perto de `src/main.js:2155`):

```js
const { t, listLanguages } = require('./i18n');
ipcMain.handle('i18n:t', (_event, { key, vars }) => t(key, appPreferences.language, vars));
ipcMain.handle('i18n:language', () => appPreferences.language);
ipcMain.handle('i18n:languages', () => listLanguages());
```

   Alternativa sem IPC por chamada (preferível para textos renderizados em
   lote): expor o dicionário inteiro do idioma atual via
   `ipcRenderer.invoke('i18n:dictionary')` e um `t()` síncrono no renderer
   que consulta esse dicionário com fallback pt-BR embutido. A escolha é
   da integração; o contrato é o mesmo (`t(key, vars)` com fallback).
3. **Renderer — exemplo completo (onboarding):** `renderOnboarding()`,
   `src/renderer.js:317-320`. Hoje:

```js
return `<section class="card onboarding-card"><div class="eyebrow">PRIMEIROS PASSOS</div><h2>Configure seu painel em três etapas</h2><p>Adicione um perfil, conecte o QR Code e crie seu primeiro retorno comercial. Tudo permanece neste computador.</p><div class="onboarding-steps"><span><b>1</b> Adicionar perfil</span><span><b>2</b> Parear WhatsApp</span><span><b>3</b> Criar próxima ação</span></div><div class="toolbar"><button class="btn btn-primary btn-small" data-action="add-account">Começar onboarding</button><button class="btn btn-small" data-action="dismiss-onboarding">Agora não</button></div></section>`;
```

   Depois (mantendo o texto em pt-BR idêntico — o teste de paridade
   garante as traduções):

```js
return `<section class="card onboarding-card"><div class="eyebrow">${t('onboarding.eyebrow')}</div><h2>${t('onboarding.title')}</h2><p>${t('onboarding.description')}</p><div class="onboarding-steps"><span><b>1</b> ${t('onboarding.step1')}</span><span><b>2</b> ${t('onboarding.step2')}</span><span><b>3</b> ${t('onboarding.step3')}</span></div><div class="toolbar"><button class="btn btn-primary btn-small" data-action="add-account">${t('onboarding.start')}</button><button class="btn btn-small" data-action="dismiss-onboarding">${t('onboarding.dismiss')}</button></div></section>`;
```

   onde `t` é o helper do renderer (síncrono sobre o dicionário carregado
   no `init()`, ou `await window.panelApi.i18n.t(...)` se a integração
   escolher IPC por chamada — nesse caso `renderOnboarding` passa a ser
   assíncrono e o `render()` precisa aguardar o dicionário antes da
   primeira pintura).

4. **Ordem de migração sugerida:** (1) onboarding + modal de termos
   (`src/index.html:51`, chaves `terms.*` — o HTML estático precisa virar
   render dinâmico ou ser preenchido no `init()` via `t()`); (2)
   configurações de notificações/hibernação (`settings.notifications.*`,
   `settings.hibernate.*`); (3) botões principais (`common.*`,
   `accounts.*`); (4) restante, uma tela por vez. **Regra por tela:** só
   migrar quando as chaves existirem nos três idiomas (`npm test` valida a
   paridade); nunca interpolar dado do usuário na chave, só no valor
   (`t('accounts.silencedToast', { label })`).

### Checklist de verificação da integração (telemetria + i18n)

- [ ] `npm run check` passa (incluir `node --check src/telemetry.js`,
      `node --check src/i18n/index.js`, `node --check
      tests/telemetry.test.js` e `node --check tests/i18n.test.js` na
      lista do script `check` em `package.json` — o script atual enumera
      os arquivos e os novos ainda não estão na lista; **não** foi
      alterado nesta entrega porque `package.json` está fora do escopo
      dela; os arquivos já passam no `node --check` avulso).
- [ ] `npm test` passa (os 16 testes novos já cobrem o núcleo; a
      integração deve rodar a suíte inteira).
- [ ] Com opt-in desligado (padrão) e com DSN vazio, nenhum envio acontece
      (`telemetry.getStatus()` → `{ enabled: false, hasDsn: false }`).
- [ ] Com opt-in ligado + DSN configurado + SDK instalado, um erro de teste
      chega ao Sentry **sem** `error.message` e sem nenhum campo pessoal.
- [ ] Com opt-in ligado + DSN configurado + SDK ausente, o app funciona e
      o erro vai só para `painel.log` (`telemetry_error_not_sent`).
- [ ] Desligar o opt-in em Configurações para o envio imediatamente
      (`telemetry.setEnabled` chamado em `updatePreferences`).
- [ ] Trocar o idioma em Configurações persiste em `preferences.json` e o
      onboarding renderiza traduzido após reiniciar.
- [ ] Nenhum texto exibido em pt-BR mudou de conteúdo na migração
      (comparar antes/depois tela a tela).

### Pendências conhecidas desta entrega (para a integração resolver)

- O `@sentry/electron` não está instalado (decisão documentada em
  `docs/telemetria-i18n.md`); a integração decide a instalação quando
  houver DSN real.
- O dicionário de i18n cobre um conjunto representativo (~90 chaves), não
  a interface inteira: novas telas migram adicionando chaves aos três JSONs
  (o teste de paridade impede drift).
