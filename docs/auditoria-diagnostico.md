# Auditoria — Diagnóstico (Fase 1) + Planejamento (Fase 2)

**Repositório:** Painel Multi-sessão (Electron + JS + HTML + CSS + Node.js)
**Branch auditada:** `fix/auditoria-estabilizacao-v02214` (base `main` em `f202d77`)
**Versão:** `0.22.13` (`package.json`) — confirmada em produção pelo print (rodapé "Painel local · 0.22.13")
**Licença:** `UNLICENSED`, sem arquivo `LICENSE`
**Data da auditoria:** 2026-12-08
**Método:** somente leitura do código-fonte + execução da linha de base (`npm run check`, `npm test`). Nenhum arquivo de código foi modificado, nenhum commit/push/merge foi feito.

---

## 1. Resumo executivo

O aplicativo é um painel Electron local, bem estruturado em vários aspectos de segurança (cofre cifrado com `safeStorage`, backup AES-256-GCM + scrypt, extração segura de ZIP, PKCE no OAuth Google, validação de entradas na maioria dos canais IPC), mas apresenta **5 problemas ALTOS** que devem ser corrigidos antes de qualquer release de estabilização:

1. **O bloqueio por senha não protege os dados** — o renderer carrega o cofre e as contas *antes* de exibir a tela de bloqueio, e os canais IPC que devolvem dados sensíveis (`vault:load`, `accounts:list`, `accounts:unread`, `accounts:statuses`, `accounts:metrics`) não verificam o bloqueio. A janela flutuante de lembretes continua visível com o painel bloqueado.
2. **A CSP declarada quebra funcionalidades existentes** — `ondragover` inline (reagendamento por arrastar na semana), `style` inline (barras do dashboard) e `onerror` inline (fallback de favicon) são bloqueados pela CSP de `src/index.html:7`, que não tem `'unsafe-inline'`.
3. **Google Agenda: `pull()` sem paginação e com recursão ilimitada no 410** — `maxResults: 250` sem percorrer `nextPageToken`; erro 410 dispara `return pull()` sem limite; 401/403/429/5xx não têm tratamento dedicado e as falhas de `sync()` são silenciosamente enfileiradas.
4. **Backup não captura sessões suspensas e o IndexedDB é só inventário** — contas sem `WebContentsView` ativa exportam `localStorage: {}` e `indexedDb: []`; o IndexedDB exportado contém apenas nome/versão e nunca é restaurado.
5. **Restauração de backup é destrutiva sem cópia de segurança prévia** — substitui leads, notas, respostas, lembretes e histórico sem preservar o estado atual e sem rollback em falha parcial.

**Nenhum problema CRÍTICO foi confirmado** (não há execução remota de código, exfiltração para terceiros nem perda de dados no fluxo normal). Os 5 ALTOS acima são o teto de severidade encontrado.

**Contagem:** 0 CRÍTICO · **5 ALTO** · **12 MÉDIO** · **8 BAIXO** — **25 problemas** no total.

Também foi verificado que **existem** monitoramento de sessões (polling de 7 s), suspensão (manual, por ociosidade e por limite de RAM) e recuperação com backoff limitado (máx. 5 tentativas) — ou seja, a suspeita de ausência dessas capacidades **não se confirma**; o que falta é sofisticação (não há atribuição de memória por sessão nem "gerenciador inteligente" de fato).

**Linha de base:** `npm run check` **PASSOU** (exit 0). `npm test` **PASSOU: 18 testes, 0 falhas** (duração ~1,6 s). Cobertura, porém, é estreita: só 6 dos 18 módulos têm testes e o `check` cobre 9 dos 17 arquivos `.js` — `sales-tools.js` (692 linhas) e `task-views.js` estão fora do `check` e sem testes.

---

## 2. Linha de base (executada em 2026-12-08)

| Comando | Resultado |
|---|---|
| `npm run check` | **PASSOU** (exit 0) — `node --check` em 9 arquivos: `main.js`, `preload.js`, `renderer.js`, `productivity.js`, `operations-core.js`, `operations.js`, `session-health.js`, `google-calendar.js`, `backup-worker.js` |
| `npm test` (`node --test`) | **PASSOU — 18 testes, 0 falhas, 0 pulados** (duração 1631 ms) |

Testes existentes (7 arquivos em `tests/`): `app-lock.test.js` (1), `backup-worker.test.js` + `backup-worker-extended.test.js` (3), `google-calendar.test.js` (4), `operations-core.test.js` (6), `safe-zip.test.js` (1), `session-health.test.js` (3).

**Cobertura de testes por módulo:**

| Módulo | Teste? | `check`? |
|---|---|---|
| `src/main.js` (1917 linhas) | ❌ | ✅ |
| `src/renderer.js` (1326 linhas) | ❌ | ✅ |
| `src/preload.js` | ❌ | ✅ |
| `src/productivity.js` | ❌ | ✅ |
| `src/operations.js` | ❌ | ✅ |
| `src/operations-core.js` | ✅ (6 testes) | ✅ |
| `src/sales-tools.js` (692 linhas) | ❌ | ❌ |
| `src/task-views.js` | ❌ | ❌ |
| `src/google-calendar.js` | ✅ (4 testes) | ✅ |
| `src/app-lock.js` | ✅ (1 teste) | ❌ |
| `src/backup-worker.js` | ✅ (3 testes) | ✅ |
| `src/safe-zip.js` | ✅ (1 teste) | ❌ |
| `src/session-health.js` | ✅ (3 testes) | ✅ |
| `src/logger.js` | ❌ | ❌ |
| `src/reminder-floater.js` | ❌ | ❌ |
| `src/reminder-float-preload.js` | ❌ | ❌ |
| `src/infra-types.ts` | ❌ (TS; `node --check` não se aplica) | ❌ |

**Módulos `.js` em `src/` sem cobertura de `check` nem de teste:** `sales-tools.js`, `task-views.js`, `logger.js`, `reminder-floater.js`, `reminder-float-preload.js` (e `app-lock.js`/`safe-zip.js` têm teste mas não entram no `check`). Ou seja, o maior arquivo de regra de negócio do renderer (`sales-tools.js`, com validação de CPF/CNPJ, CSV, calculadora e CRM) **não é verificado por nenhum dos dois comandos**.

---

## 3. Evidência visual — print do painel rodando (v0.22.13, Windows)

Arquivo: [`evidencia-painel-v0.22.13.jpg`](evidencia-painel-v0.22.13.jpg) (print enviado pelo Leonardo, 2026-12-08).

![Painel Multi-sessão v0.22.13 rodando no Windows](evidencia-painel-v0.22.13.jpg)

### 3.1 O que o print confirma (não é defeito)

- **Versão em produção:** rodapé "Painel local · 0.22.13" e título da janela com contador de não lidas — confirma que a versão auditada (`package.json: 0.22.13`) é a que está em uso.
- **5 números cadastrados, 1 visível:** comportamento esperado. O renderer inicia com `visibleAccountIds = [primeira conta]` (`src/renderer.js`, `init()`) e o limite de sessões visíveis é 8 (`MAX_VISIBLE_SESSIONS`, `src/main.js:43`); o rótulo "1 WhatsApp(s) visível(is)" reflete o estado, não um erro.
- **Rascunho com link colado** ("Rascunho: https://chatgpt.com/…"): é o indicador nativo do próprio WhatsApp Web para texto não enviado, não um componente do painel. Não há defeito do painel aqui — apenas confirma que o fluxo de colar URL (que o painel observa em `src/main.js`, `before-input-event` + `isUrlPasteShortcut`) é exercido em uso real.
- **"Cofre local cifrado ativo"** visível na barra lateral — o cofre estava operacional nessa execução.
- **Tema escuro ativo e "Modo: Computador"** — consistentes com as preferências.

### 3.2 Problemas reais visíveis no print

| # | Problema | Evidência no print | Causa no código | Sev. |
|---|---|---|---|---|
| V-01 | **Nomes dos perfis cortados no meio da palavra** ("Whats: Princi", "Whats: Venda") — não dá para distinguir os perfis na barra lateral | Barra lateral esquerda, lista de sessões | Regras CSS conflitantes em `src/styles.css`: `:3` (`.session-nav button` com `overflow:hidden` + `white-space:nowrap`) → `:122` (`.session-nav-name` com `ellipsis`/`nowrap`) → `:236` (`text-overflow:clip`, `overflow:visible`, `break-word`) → `:239` (`white-space:normal`, `overflow-wrap:normal`, `word-break:normal`). O resultado efetivo é corte no meio do glifo, sem reticências e sem quebra de linha, porque a coluna do nome é espremida por checkbox (24 px) + grip + dot + botão de visibilidade + controles ↑/↓ | MÉDIO (M-06) |
| V-02 | **Título da janela com erro de concordância**: "Painel Multi-sessão · 1 não lidas" | Barra de título do Windows | `src/main.js:211`: `` `Painel Multi-sessão · ${total} não lidas` `` — a string é fixa, sem singular/plural ("1 não lida" vs "N não lidas") | BAIXO (B-01) |
| V-03 | **Menu padrão do Electron visível** ("File Edit View Window") na janela principal — menu em inglês, sem utilidade para o app | Topo da janela | `createMainWindow()` (`src/main.js:1461-1480`) não chama `setMenu(null)` nem `Menu.setApplicationMenu(null)`. As janelas de chamada (`:756`) e o floater (`:1421`) removem o menu; a janela principal não | BAIXO (B-02) |

Nada além disso foi classificado como defeito a partir do print. Em particular, a área escura vazia à direita da lista de conversas é o painel de conversa do próprio WhatsApp Web (nenhuma conversa aberta), não um problema de layout do painel.

---

## 4. Verificação das afirmações do briefing (com evidência)

### (a) CSP incompatível com handlers/estilos inline — **CONFIRMADA**

CSP em `src/index.html:7`: `default-src 'self'; style-src 'self'; script-src 'self'; …` — sem `'unsafe-inline'` e sem nonces/hashes. Violações encontradas:

| Local | Código | Efeito |
|---|---|---|
| `src/task-views.js:68` | `ondragover="event.preventDefault()"` na seção do dia (visão semana) | Handler inline bloqueado → `dragover` não é cancelado → o evento `drop` não dispara → **reagendar por arrastar na visão semana não funciona**. O `drop` global em `src/productivity.js` (listener de `drop`) depende desse cancelamento |
| `src/operations.js:36` | `<i style="width:${...}%">` na barra de progresso do dashboard | Estilo inline bloqueado → a barra não recebe largura (renderiza sem preenchimento) |
| `src/renderer.js:118` | `onerror="this.hidden=true;this.nextElementSibling.hidden=false"` no favicon do link rápido | Handler bloqueado → favicon quebrado exibe ícone de imagem quebrada em vez da letra de fallback |
| `src/renderer.js:421` | `style="max-width:120px"` nos inputs numéricos de preferências | Estilo ignorado (cosmético) |
| `src/sales-tools.js:153` | `style="align-self:end"` no diálogo de lead | Estilo ignorado (cosmético) |

Atribuições via CSSOM (`element.style.*`, `setProperty`) — como `applyAccent()` e o marcador de posição — **não** são afetadas pela CSP. Os scripts externos (`<script src="...">`) são permitidos por `script-src 'self'`.

### (b) Google Agenda — **CONFIRMADA**

- `maxResults: 250` sem paginação: `src/google-calendar.js:94` monta `params` com `maxResults: '250'` e `pull()` (`:93-100`) **nunca lê `nextPageToken`** — acima de 250 eventos na janela, o restante é silenciosamente descartado. Também não há `pageToken` em `calendars()` (`:80`).
- Recursão não limitada no 410: `src/google-calendar.js:96`: `catch (e) { if (e.statusCode === 410) { save({ syncToken: null }); return pull(); } throw e; }` — se o servidor continuar respondendo 410, a recursão não tem contador nem limite de profundidade (estouro de pilha).
- 401/403/429/5xx sem tratamento: `request()` (`:44-50`) apenas rejeita com `error.statusCode`; `pull()` só trata 410 e relança o resto; `sync()` (`:92`) captura **qualquer** erro e chama `enqueue()` — um 401 (token revogado) vira item "na fila" para sempre, sem aviso claro ao usuário (só um toast genérico no renderer, `src/renderer.js`, `syncGoogleItem`).
- `flushQueue()` (`:91`): `while` que **interrompe no primeiro erro** (head-of-line blocking) — um item com falha permanente trava a fila inteira.
- Sem backoff/retry com espera em nenhuma chamada Google; `refresh()` (`:62-66`) também não trata 400/401 do refresh token.

Pontos positivos verificados: PKCE S256 (`createPkceVerifier`/`createPkceChallenge`), validação de `state`, redirect `http://127.0.0.1:<porta aleatória>/oauth2callback`, timeout de 5 min do servidor de auth, tokens cifrados via `safeStorage`, escopo mínimo (`calendar.events` + `calendarlist.readonly`).

### (c) Bloqueio por senha — **CONFIRMADA**

- **Renderer carrega dados sensíveis antes do bloqueio:** `src/renderer.js:1241-1242` — `init()` faz `Promise.all([accounts.list(), accounts.statuses(), vault.load(), …])` e só depois, em `:1292`, executa `lock.engage()` + `setTimeout(showAppLock, 0)`; `render()` (`:1297`) acontece antes do diálogo de bloqueio aparecer. Os dados (leads com CPF/CNPJ/telefone, respostas, lembretes) já estão no estado do renderer e no DOM atrás do diálogo modal. Não há regra `dialog::backdrop` em `src/styles.css` que oculte o conteúdo atrás do diálogo.
- **Canais IPC sem verificação de bloqueio** (`src/main.js`): `blockedWhileLocked()` (`:315`) só é chamado em: `accounts:restore-saved` (`:1526`), `accounts:recover` (`:1530`), `accounts:add` (`:1544`), `accounts:update-profile` (`:1555`), `accounts:open` (`:1609`), `extensions:install/import-discovered/open-popup/remove` (`:1681-1687`), `vault:save` (`:1706`), `backup:export` (`:1801`), `backup:restore` (`:1829`). **Sem verificação:** `vault:load` (`:1688`), `accounts:list` (`:1512`), `accounts:unread` (`:1511`), `accounts:statuses` (`:1527`), `accounts:metrics` (`:1528`), `accounts:reorder`, `accounts:mark-connected`, `accounts:update-media-settings`, `accounts:open-phone` (abre uma view de WhatsApp com o painel bloqueado), `accounts:suspend`, `accounts:hide-all`, `accounts:remove`, todos os `layout:*`, `tools:*`, `reminders:notify/show`, `google:*`, `app:preferences:*`, `theme:set`, `clipboard:write-text`, `updates:*`, `app:metrics/memory`, `media:system-status`.
- **Floater não é recolhido no bloqueio:** `lock:engage` (`src/main.js:1494`) só chama `hideAllViews({ suspend: true })`; a janela flutuante de lembretes (`alwaysOnTop`, `src/main.js:1421-1430`) continua visível com títulos de lembretes enquanto o painel está bloqueado.
- Agravantes: `lock:verify` sem limitação de tentativas (nenhum contador/bloqueio em `src/app-lock.js`); senha mínima de **6 caracteres** (`src/app-lock.js`, `configure()`); `lock:engage` pode ser invocado pelo renderer sem autenticação. Atenuantes: hash scrypt com salt de 16 bytes e `crypto.timingSafeEqual` no `verify()`; senha nunca armazenada em texto puro.

### (d) Limites de perfis — **CONFIRMADA**

- `MAX_ACCOUNTS = 32` e `MAX_VISIBLE_SESSIONS = 8` em `src/main.js:42-43`. O limite de 8 visíveis é aplicado em `layout:set-visible` (fatia a lista em 8) e no renderer (`src/renderer.js`, toggle de sessão, com toast correto sobre o limite de 8 **visíveis**).
- **Mensagens incorretas:** `src/renderer.js:949` — ao atingir 32 perfis, o toast diz `"Limite local de 8 perfis atingido."`; `src/renderer.js:1079` — na restauração, `"A restauração excederia o limite de 8 perfis. Remova um perfil e tente novamente."`. O limite real de perfis é 32; o "8" correto é só o de sessões visíveis simultaneamente.

### (e) Backup — **CONFIRMADA**

- **Sessões suspensas/sem view não são capturadas:** `exportWhatsAppStorageSnapshots()` (`src/main.js:1356-1371`): se não há `WebContentsView` ativa (`!view || view.webContents.isDestroyed()`), exporta `{ localStorage: {}, indexedDb: [] }` — vazio. Só cookies são exportados para todas as contas (`exportWhatsAppSessionCookies()`, via `session.cookies`, independente de view).
- **IndexedDB é inventário, não exportação:** `:1364-1366` coleta apenas `{ name, version }` via `indexedDB.databases()`; `restoreWhatsAppStorageSnapshots()` (`:1373-1383`) restaura **somente** `localStorage` e ignora o campo `indexedDb`. O próprio diálogo de restauração admite: *"IndexedDB completo, tokens internos e arquivos de extensões ainda não fazem parte do backup"*.
- **Fora do cofre/backup:** Links Rápidos e grupos (`localStorage 'quick-links'` / `'quick-link-groups'`, `src/renderer.js:57-76`), preferências (`preferences.json`, `src/main.js:94-121`), layout (`layout.json`), regras de automação (`localStorage 'local-automation-rules'`, `src/operations.js:13`), atalhos (`'panel-shortcuts'`), `dashboard-hidden`, presets de layout, tema/cor. No cofre existem `contacts`, `campaigns` e `webhookUrl` (`src/main.js:87,525-528`), mas `vault:load` (`:1688-1704`) **não os devolve** ao renderer e o backup **não os exporta** (`:1808-1813` não inclui esses campos) — ficam preservados no arquivo cifrado, mas invisíveis e fora do backup. Na restauração, contas novas perdem `extensions`, `mediaSettings`, `tags`, `hiddenInSidebar` e `messageStats` (o backup exporta só `id/label/createdAt`, `:1810`; contas existentes mantêm os campos por merge de `id`).
- Atenuantes: criptografia correta (AES-256-GCM + scrypt N=16384, `src/backup-worker.js`), limite de 5 MB, escrita atômica com `0o600`, senha de 12–128 caracteres, diálogo de confirmação antes de restaurar.

### (f) Gerenciamento de sessões — **EXISTE (a suspeita de ausência NÃO se confirma)**

- **Monitoramento:** polling de saúde a cada 7 s (`SESSION_HEALTH_INTERVAL_MS`, `src/main.js:44`; `startSessionStatusPolling` + `inspectWhatsAppStatus`, que lê QR/lista de conversas/contadores via `executeJavaScript` e publica `session-status`, `unread-count`, `session-metrics`).
- **Suspensão:** manual (`suspendWhatsAppView`), por ociosidade (`startIdleGuard`, `:15 s`, respeita a sessão visível), por limite de RAM (`startMemoryGuard`, `:15 s`, suspende views não visíveis até voltar abaixo do limite) e no bloqueio (`lock:engage`).
- **Recuperação com backoff:** `src/session-health.js` — `recoveryDelay(attempt)` = `min(1500 × attempt, 7500)` ms, `canRecover(attempt)` = máx. **5 tentativas**; fila serializada (`drainSessionRecoveryQueue`, `src/main.js`). `ERR_FAILED (-2)` tratado como transitório.
- **"Gerenciador de memória inteligente": PARCIAL.** O guard é apenas um limiar global (`totalMemoryMb()` vs `memoryLimitMb`, padrão 1536 MB): suspende views não visíveis uma a uma, sem priorização e sem atribuição de memória por sessão. Evidência: `renderHealth()` (`src/renderer.js`) exibe para **todas** as contas a memória do mesmo processo `WebContents` (`state.memory?.processes?.find(p => p.type === 'WebContents')`), ou seja, o "RAM por perfil" mostrado é o mesmo valor repetido. O `autoSuspendInactive` vem **desligado por padrão** após migração de política (`memoryPolicyVersion < 2`, `src/main.js:96-113`).
- Fragilidade: o health check depende de scraping do DOM do WhatsApp Web (`data-testid="chat-list"`, `.message-in`, etc., `src/main.js`, `inspectWhatsAppStatus`) — seletores que quebram se o WhatsApp Web mudar o markup.

### (g) Testes — **CONFIRMADA** (ver seção 2)

18 testes passando, mas só 6 módulos cobertos e o `check` deixa de fora `sales-tools.js` (o maior arquivo de regra de negócio do renderer), `task-views.js`, `logger.js`, `safe-zip.js`, `app-lock.js`, `reminder-floater.js`, `reminder-float-preload.js` e `infra-types.ts`. `main.js` e `renderer.js` não têm teste nenhum.

### (h) Repositório / versionamento — **CONFIRMADA em todos os pontos**

- **Executável rastreado apesar do `.gitignore`:** `release/Painel-Multi-sessao-0.16.0-portable.exe` (**93.677.395 bytes**, ~90 MB) está no Git (`git ls-files release/` o lista), embora `.gitignore` contenha `release/`. O `.gitignore` foi adicionado depois do arquivo já rastreado (commits `79127a0 "build: atualizar executável portátil"` e `5bd76b8`). Arquivos já rastreados não são ignorados por adições posteriores ao `.gitignore`. O `README.md` chega a afirmar que "binários de release são anexados à release do GitHub" e que "o commit deve conter apenas código" — o estado atual contradiz a própria regra documentada.
- **Divergência de versão:** `package.json` = `0.22.13`; `.github/workflows/build-windows-release.yml:8` traz `default: 'v0.22.5'` no input manual de tag (8 versões atrás). A última tag do repositório **é** `v0.22.13` (tags existentes: `v0.22.13`, `v0.22.12`, `v0.22.11`, `v0.22.10`, `v0.22.9`), igual ao `package.json` — esse ponto está consistente.
- **`npm audit --omit=dev` não audita o Electron:** `electron@^45.6.1` está em `devDependencies` (`package.json:25`), assim como o `electron-builder`. O audit do workflow (`build-windows-release.yml`, etapa "Validate source") cobre só as dependências de produção (`electron-updater`, `yauzl`) — a maior superfície de segurança (Chromium/Electron) fica fora da auditoria de CI.
- **Sem bloco `publish` no `package.json` e sem feed de auto-update:** não há chave `publish` em `build`, não existe `latest.yml` no repositório e o feed de atualização é uma URL configurada manualmente pelo usuário (`updateFeed`, validada em `src/main.js`, `updatePreferences`). O `updaterSupported()` exige instalação NSIS (checa registro `HKCU\Software\LocalSales\PainelMultiSessao`) e recusa builds portáteis. Ou seja: **não há auto-update funcional por padrão**.
- Outros: sem `LICENSE` (apesar de `UNLICENSED`), sem `CONTRIBUTING.md`, sem `CHANGELOG.md`. `README.md` existe (6,7 KB) e documenta bem as funcionalidades.

### (i) Segurança Electron — **MAIORIA BOA, com ressalvas**

| Item | Estado | Evidência |
|---|---|---|
| `contextIsolation` / `nodeIntegration: false` / `sandbox: true` | ✅ em todas as janelas/views | Janela principal (`src/main.js:1461-1470`, sem `webSecurity` explícito — usa o padrão `true`), views WhatsApp (`:825` e `openWhatsAppView`, com `webSecurity: true`), janelas de chamada (`createWhatsAppCallWindow`), popups de extensão (`:1199`), floater (`:1421`, `sandbox: true`) |
| Preload mínimo? | ⚠️ Amplo, mas sem acesso Node direto | `src/preload.js` (94 linhas) expõe `panelApi` com ~50 métodos IPC via `contextBridge` — superfície grande, porém cada método é um canal nomeado; nenhum `require`/`process` é exposto |
| Validação de parâmetros IPC | ✅ na maioria | `normalizeId` (slice 80), limites de tamanho em quase todos os handlers, `cleanBackup*` com allowlists; exceções: `restoreWhatsAppSessionCookies` não valida o domínio do cookie (ver M-03) |
| Verificação de remetente | ⚠️ Só no floater | Apenas `reminders:floating:get` e `reminders:floating:action` (`src/main.js:1787-1788`) checam `event.sender === reminderFloaterWindow?.webContents`. Todos os demais handlers ignoram o remetente. Risco prático baixo (só renderers locais confiáveis existem; views do WhatsApp não têm preload), mas é inconsistência de defesa em profundidade |
| Navegação externa | ✅ | Janela principal: `setWindowOpenHandler(() => deny)` (`:1479`); views WA: `allowedNavigation()` só aceita `web.whatsapp.com` e `chrome-extension://<id registrado>`; resto vai para `shell.openExternal` após validar `http(s)` (`openExternalUrl`) |
| Importação de extensões | ⚠️ Com aviso, sem enforcement | Só MV3 descompactado (sem CRX/Web Store), extração segura (`src/safe-zip.js`: anti-traversal, anti-symlink, limites 150 MB/25 mil arquivos), cópia local antes de carregar, diálogo que lista as permissões declaradas e avisa do risco. **Mas:** após a confirmação, a extensão roda com as permissões declaradas sem enforcement em runtime; `loadSavedExtensions` recarrega tudo a cada abertura de sessão sem nova confirmação |
| Cofre/segredos | ✅ | `safeStorage` para cofre, tokens Google e hash de senha; arquivos com `0o600` e escrita atômica via `.tmp` + rename |

### (j) Qualidade geral — **CONFIRMADA parcialmente**

- `main.js` (1917 linhas) e `renderer.js` (1326 linhas) são **monolíticos**: `main.js` acumula IPC (~50 handlers), sessões, backup, extensões, tray, updater, floater e preferências; `renderer.js` acumula todas as páginas, diálogos e o dispatcher de ações.
- `README.md` existe e é bom; `.gitignore` existe; **não há** `CONTRIBUTING.md`, `LICENSE` nem `CHANGELOG.md`.
- Qualidade geral: código cuidadoso em segurança de dados (escrita atômica, `0o600`, sanitização de entradas, `esc()` em todo HTML gerado no renderer, `crypto.randomUUID()` para ids), mas com os gaps listados abaixo. Nenhum `TODO`/`FIXME` relevante foi encontrado no código.

---

## 5. Lista de problemas classificada

### CRÍTICO — 0 problemas

Nenhum problema CRÍTICO foi confirmado com evidência. Não há execução remota de código, exfiltração de dados para terceiros, nem perda de dados no fluxo normal de uso.

### ALTO — 5 problemas

**A-01 — CSP declarada quebra funcionalidades existentes (inline handlers/estilos)**
- Evidência: `src/index.html:7` (CSP sem `'unsafe-inline'`) × `src/task-views.js:68` (`ondragover` inline), `src/operations.js:36` (`style="width:…%"`), `src/renderer.js:118` (`onerror` inline).
- Impacto: reagendamento por arrastar na visão semana não funciona; barras do dashboard sem preenchimento; fallback de favicon quebrado.
- Fase: 3.

**A-02 — Bloqueio por senha não protege os dados (renderer carrega antes + IPC sem verificação + floater visível)**
- Evidência: `src/renderer.js:1241-1242` (carrega cofre/contas) → `:1292` (só então engaja o bloqueio) → `:1297` (`render()`); `src/main.js:1688` (`vault:load`), `:1511-1512`, `:1527-1528` (contas/leituras sem `blockedWhileLocked()`), `:1494` (`lock:engage` não recolhe o floater).
- Impacto: com o painel "bloqueado", dados sensíveis (leads com CPF/CNPJ, lembretes) já estão no DOM/memória do renderer, podem ser lidos via IPC e permanecem visíveis no floater.
- Fase: 3.

**A-03 — Google Agenda: `pull()` sem paginação, recursão ilimitada no 410 e sem tratamento de 401/403/429/5xx**
- Evidência: `src/google-calendar.js:94` (`maxResults: '250'`, sem `nextPageToken`), `:96` (`return pull()` recursivo no 410, sem limite), `:92` (`sync()` engole qualquer erro em `enqueue()`), `:91` (`flushQueue` trava no primeiro erro).
- Impacto: eventos acima de 250 são perdidos silenciosamente; 410 persistente estoura a pilha; token revogado (401) vira fila infinita sem alerta claro.
- Fase: 3.

**A-04 — Restauração de backup destrutiva sem cópia de segurança do estado atual**
- Evidência: `src/main.js:1828-1872` (`backup:restore`): `writeVaultFromExplicitRestore` substitui leads/notas/respostas/lembretes/histórico; não há snapshot prévio nem rollback se uma etapa posterior falhar (ex.: falha em `restoreWhatsAppSessionCookies` após o cofre já ter sido sobrescrito).
- Impacto: restauração mal-sucedida ou com arquivo errado pode destruir dados atuais sem volta.
- Fase: 4.

**A-05 — Backup não captura sessões suspensas; IndexedDB é só inventário e nunca é restaurado**
- Evidência: `src/main.js:1356-1371` (sem view → `localStorage: {}`, `indexedDb: []`), `:1364-1366` (só `{name, version}`), `:1373-1383` (restore ignora `indexedDb`).
- Impacto: backup feito com sessões suspensas (o estado padrão após bloqueio/ociosidade/limite de RAM) não preserva o estado de login do WhatsApp Web; restaurar exige novo QR Code na maioria dos casos.
- Fase: 4.

### MÉDIO — 12 problemas

**M-01 — Mensagens de limite de perfis incorretas ("8 perfis" em vez de 32)**
- `src/renderer.js:949` e `:1079` × `MAX_ACCOUNTS = 32` (`src/main.js:42`). Fase: 3.

**M-02 — Dados fora do cofre/backup: Links Rápidos, preferências, layout, regras de automação, atalhos e contatos/campanhas**
- Links Rápidos/grupos (`localStorage`, `src/renderer.js:57-76`), `preferences.json`, `layout.json`, regras (`src/operations.js:13`), atalhos, presets e tema não entram no backup (`src/main.js:1808-1813`). `contacts`/`campaigns`/`webhookUrl` existem no cofre (`:525-528`) mas não são devolvidos por `vault:load` (`:1688-1704`) nem exportados — dados órfãos. Contas restauradas como novas perdem extensões, `mediaSettings`, tags e `messageStats`. Fase: 4.

**M-03 — Restauração de cookies sem validação de domínio**
- `src/main.js`, `restoreWhatsAppSessionCookies()`: aceita qualquer `domain` presente no backup e grava o cookie via `https://<domain><path>` na partição da conta. Um backup adulterado (com a senha conhecida) poderia plantar cookies de domínios arbitrários. Mitigação parcial: o backup é cifrado e a senha é exigida. Fase: 4.

**M-04 — Bloqueio por senha sem limitação de tentativas e senha mínima fraca**
- `src/app-lock.js`: `verify()` sem contador/bloqueio; `configure()` aceita senha de 6 caracteres. Fase: 3.

**M-05 — Google Agenda: fila sem backoff e falhas silenciosas**
- `src/google-calendar.js:91-92`: `enqueue()` retorna `{ok:false, queued:true}` sem distinguir erro transitório de permanente; `flushQueue()` sem retry com espera; nenhuma sinalização de erro permanente ao usuário além de toast genérico. Fase: 3.

**M-06 — Nomes dos perfis cortados no meio da palavra na barra lateral (evidência visual)**
- `src/styles.css:3,122,236,239` (regras conflitantes) — ver seção 3.2, V-01. Fase: 3 (UI) — pode ir junto da Fase 3 como correção de layout.

**M-07 — Health check por scraping de DOM do WhatsApp Web + "RAM por perfil" fictícia**
- `src/main.js`, `inspectWhatsAppStatus()`: depende de `data-testid` e classes do WA Web (quebra se o markup mudar). `src/renderer.js`, `renderHealth()`: exibe o mesmo processo `WebContents` para todas as contas. Fase: 5.

**M-08 — Cobertura insuficiente de `check` e de testes**
- Ver seção 2. `sales-tools.js` (692 linhas, CPF/CNPJ/CSV/calculadora/CRM) não tem `check` nem teste; `main.js` e `renderer.js` não têm teste. Fase: 6.

**M-09 — Versionamento/repositório: workflow com tag padrão defasada + executável de ~90 MB rastreado**
- `.github/workflows/build-windows-release.yml:8` (`default: 'v0.22.5'` vs `0.22.13`); `release/Painel-Multi-sessao-0.16.0-portable.exe` rastreado (93.677.395 bytes) apesar de `release/` no `.gitignore`. Fase: 7.

**M-10 — Verificação de remetente IPC só no floater**
- `src/main.js:1787-1788` verificam `event.sender`; os demais ~50 handlers não verificam. Risco prático baixo (só renderers locais), mas inconsistência de defesa em profundidade. Fase: 7 (ou junto da Fase 3, se o bloqueio for refeito).

**M-11 — `npm audit --omit=dev` deixa o Electron fora da auditoria de CI**
- `electron@^45.6.1` em `devDependencies` (`package.json:25`); o audit do workflow cobre só `electron-updater` e `yauzl`. Fase: 7.

**M-12 — Sem bloco `publish`/feed de auto-update; portable não atualiza; binário sem assinatura por padrão**
- Sem `publish` no `package.json`, sem `latest.yml`; `updaterSupported()` exige NSIS instalado; `signAndEditExecutable: false`. Fase: 7.

### BAIXO — 8 problemas

**B-01 — Título da janela "1 não lidas" (concordância)** — `src/main.js:211`. Confirmado pelo print. Fase: 3 (correção trivial junto ao bloqueio/CSP).

**B-02 — Menu padrão do Electron ("File Edit View Window") na janela principal** — `src/main.js:1461-1480` sem `setMenu(null)`. Confirmado pelo print. Fase: 3/7.

**B-03 — `main.js` (1917 linhas) e `renderer.js` (1326 linhas) monolíticos** — manutenibilidade; sem impacto funcional direto. Fase: 7 (refatoração gradual, fora do escopo crítico).

**B-04 — Código morto/duplicado: `encryptBackup`/`decryptBackup` em `src/main.js:1386-1403` nunca são chamados** (o backup usa o worker, `src/backup-worker.js`); a lógica de criptografia existe em dois lugares. Fase: 7.

**B-05 — Sem `LICENSE`, `CONTRIBUTING.md` e `CHANGELOG.md`** — `package.json` declara `UNLICENSED`. Fase: 7.

**B-06 — Restauração de sessões lenta e conflitante com suspensão automática** — `restoreSavedSessions()` (`src/main.js`) abre todas as contas com 500 ms de intervalo (32 contas ≈ 16 s+) e desiste silenciosamente se `autoSuspendInactive` estiver ativo. Fase: 5.

**B-07 — Corrida na gravação de contas: debounce de 120 ms + `before-quit` sem await** — `writeAccounts()` (`src/main.js:311`) agenda a escrita; `app.on('before-quit')` (`:1908-1909`) faz `void flushAccountsWrites()` sem aguardar — uma saída/crash dentro da janela pode perder a última alteração de contas. Fase: 5 (ou 4, se mexer na persistência).

**B-08 — `vault:save` preserva `contacts`/`campaigns`, mas `vault:load` não os expõe; `restoreSavedSessions` ignora falhas individuais sem resumo** — pequenas inconsistências de dados/UX. Fase: 4/5.

---

## 6. Plano por fase (Fase 2)

### Fase 3 — CSP, Google Agenda, bloqueio por senha, limite de perfis

**Ordem sugerida dentro da fase:** 3.1 bloqueio → 3.2 CSP → 3.3 Google Agenda → 3.4 limite de perfis → 3.5 itens de UI do print.

**3.1 Bloqueio por senha (A-02, M-04, M-10, B-01)**
- Arquivos: `src/main.js` (handlers IPC, `lock:engage`, `blockedWhileLocked`), `src/renderer.js` (`init()`, `showAppLock()`), `src/app-lock.js`, `src/styles.css` (backdrop do diálogo).
- Ações:
  1. Criar um *gate* central no main: todo handler que lê ou altera estado (`vault:load`, `accounts:list/unread/statuses/metrics/reorder/mark-connected/update-media-settings/open-phone/suspend/hide-all/remove`, `layout:*`, `tools:*`, `reminders:*`, `google:*`, `app:preferences:*`) deve checar `blockedWhileLocked()` — preferir um wrapper (`handleLocked(channel, fn)`) a chamadas espalhadas, para não repetir o erro.
  2. No renderer, **não** carregar cofre/contas antes do bloqueio: em `init()`, checar `lock.status()` primeiro; se configurado, exibir a tela de bloqueio e só então carregar `vault.load()`/`accounts.list()`. Limpar o estado em memória ao engajar o bloqueio.
  3. `lock:engage` deve também esconder/destruir a janela flutuante de lembretes (ou, no mínimo, parar de enviar `reminders:floating:data` enquanto bloqueado).
  4. Adicionar limitação de tentativas no `verify()` (ex.: atraso progressivo e/ou bloqueio temporário após N falhas) e subir a senha mínima para 8 caracteres.
  5. Cobrir o conteúdo atrás do diálogo de bloqueio (regra `dialog::backdrop` opaca + não renderizar a página antes do desbloqueio).
  6. Correções triviais junto: título com singular/plural (`main.js:211`, B-01) e `setMenu(null)` na janela principal (B-02).
- Dependências/eventos afetados: `lock:engage/verify/configure/status`, `vault:load/save`, `accounts:*`, `reminders:floating:*`, `showAppLock`, `resetLockTimer`, tray.
- Risco de regressão: **alto** — o bloqueio toca o `init()` do renderer e quase todos os IPCs; testar: app com senha configurada (fluxo de abertura, bloqueio por ociosidade, desbloqueio com senha errada/certa, floater durante o bloqueio, IPCs chamados com o app bloqueado).

**3.2 CSP (A-01)**
- Arquivos: `src/index.html:7`, `src/task-views.js:68`, `src/operations.js:36`, `src/renderer.js:118,421`, `src/sales-tools.js:153`.
- Ações (escolher **uma** das duas; recomendado: **remover os inline**, sem afrouxar a CSP):
  1. `task-views.js:68`: trocar `ondragover="…"` por listener delegado (`dragover` no `document`, como já existe para `drop` em `src/productivity.js`) ou por classe + listener no `renderWeek`.
  2. `operations.js:36`: trocar `style="width:…%"` por classe CSS com variável (`style.setProperty('--progress', …)` via CSSOM — permitido — ou classe utilitária).
  3. `renderer.js:118`: trocar `onerror` inline por listener delegado de `error` (fase de captura) ou por verificação de carregamento via `Image()`.
  4. `renderer.js:421` e `sales-tools.js:153`: mover para classes em `src/styles.css`.
  5. Adicionar teste de regressão: varredura estática (grep em CI) proibindo `on\w+=` e `style="` em templates dos arquivos do renderer, e/ou teste que renderiza as views e verifica que drag-and-drop e barras funcionam.
- Alternativa (não recomendada): adicionar `'unsafe-inline'` à CSP — resolveria os sintomas, mas eliminaria a proteção que a CSP dá contra XSS via dados do usuário (nomes de leads, títulos de lembretes etc. renderizados com `innerHTML`).
- Risco de regressão: **médio** — o drag-and-drop da semana e o dashboard são os fluxos afetados; testar visão semana (arrastar), dashboard (barras) e Links Rápidos (favicon quebrado).

**3.3 Google Agenda (A-03, M-05)**
- Arquivos: `src/google-calendar.js` (todo), `src/renderer.js` (`syncGoogleItem`, `pullGoogleChanges`), `tests/google-calendar.test.js`.
- Ações:
  1. `pull()`: percorrer `nextPageToken` em loop (com limite de páginas, ex.: 10) e acumular `items`; só então salvar `nextSyncToken`.
  2. 410: trocar a recursão por **uma** nova tentativa com `syncToken: null` (flag ou contador), e se persistir, retornar erro estruturado em vez de recursão.
  3. Tratar 401 (limpar tokens e sinalizar "reautenticar"), 403/429/5xx com backoff exponencial limitado (ex.: 3 tentativas, 1 s → 4 s → 16 s) e erro estruturado `{ok:false, reason:'google_rate_limited'|'google_unauthorized'|…}` em vez de enfileirar silenciosamente.
  4. `flushQueue()`: não travar a fila inteira no primeiro erro — pular/registrar o item com falha permanente e continuar; limitar tentativas por item.
  5. `sync()` não deve enfileirar erros permanentes (401/403) como se fossem transitórios.
- Dependências/eventos: `google:status/configure/connect/calendars/select-calendar/disconnect/sync/flush/pull`, `pullGoogleChanges` (poll de 30 s), `syncGoogleItem` (criação/edição/conclusão/exclusão).
- Risco de regressão: **médio-alto** — sincronização é sensível a duplicação (o `googleEventId` evita duplicatas; manter esse invariante) e a perda de eventos; testar com mocks de HTTP (401, 410, 429, 500, paginação com 2+ páginas).

**3.4 Limite de perfis (M-01)**
- Arquivos: `src/renderer.js:949,1079`.
- Ação: trocar as mensagens para "Limite local de 32 perfis atingido." e "A restauração excederia o limite de 32 perfis."; idealmente usar a constante vinda do main (`app:status` poderia expor `maxAccounts: 32`) em vez de número fixo no renderer.
- Risco: **baixo**.

**3.5 UI do print (M-06)**
- Arquivos: `src/styles.css:3,122,236,239` e `src/renderer.js` (`renderSessionNav`).
- Ação: unificar as regras de `.session-nav-name` (uma única definição: `overflow:hidden; text-overflow:ellipsis; white-space:nowrap` **ou** quebra com altura mínima e `line-clamp`); garantir que o nome tenha `title` com o nome completo (tooltip) e que a coluna não seja espremida pelos controles (ex.: controles ↑/↓ só no hover, ou mover para menu). Validar com o print: nomes como "WhatsApp Vendas 1/2/3" precisam ser distinguíveis.
- Risco: **baixo**.

### Fase 4 — Backup

**Ordem:** 4.1 snapshots/IndexedDB (A-05) → 4.2 restore destrutiva (A-04) → 4.3 dados fora do backup (M-02) → 4.4 cookies (M-03).

- Arquivos: `src/main.js` (`exportWhatsAppSessionCookies`, `exportWhatsAppStorageSnapshots`, `restoreWhatsAppSessionCookies`, `restoreWhatsAppStorageSnapshots`, `backup:export`, `backup:restore`, `cleanBackup*`), `src/backup-worker.js`, `tests/backup-worker*.test.js`.
- Ações:
  1. **A-05:** para contas sem view ativa, capturar o armazenamento **pela sessão** (`session.fromPartition(...).cookies` já funciona assim; para `localStorage`/IndexedDB, abrir uma view oculta temporária ou usar a API de `session` — documentar a limitação se a API não permitir sem view). Definir o formato v2 do backup com `indexedDb` real (exportar stores via `executeJavaScript` com `IDBDatabase` — avaliar tamanho/limite de 5 MB) ou, no mínimo, deixar explícito no diálogo e no README que o IndexedDB não é restaurado. Manter compatibilidade de leitura com o formato v1.
  2. **A-04:** antes de aplicar a restauração, gravar automaticamente um backup de segurança do estado atual (cofre + `accounts.json`) em arquivo temporário com carimbo de data/hora e oferecer "desfazer restauração"; tornar a aplicação atômica por etapas (validar tudo antes de escrever qualquer coisa; se uma etapa falhar, não deixar estado parcial).
  3. **M-02:** ampliar o formato do backup (v2) com Links Rápidos/grupos, preferências, layout, regras de automação e atalhos — ou documentar explicitamente o que fica fora. Incluir `contacts`/`campaigns`/`webhookUrl` (hoje órfãos) na exportação **ou** remover o código morto que os preserva. Na restauração, preservar `extensions`/`mediaSettings`/`tags` das contas mescladas (hoje só contas existentes mantêm; contas novas perdem).
  4. **M-03:** validar o domínio dos cookies na restauração (allowlist `*.whatsapp.com` / `web.whatsapp.com`) e rejeitar os demais.
- Dependências/eventos: `backup:export/restore`, `vault:load/save`, `accounts.json`, `session.cookies`, `WebContentsView`, worker de backup.
- Risco de regressão: **alto** — backup/restauração mexe com o cofre e com os dados do usuário; testar: exportar com sessões suspensas e ativas, restaurar em perfil limpo, restaurar backup v1 em build v2, restaurar com senha errada, interromper no meio.

### Fase 5 — Sessões

**Ordem:** 5.1 atribuição de memória por sessão (M-07) → 5.2 robustez do health check → 5.3 restauração de sessões (B-06, B-07).

- Arquivos: `src/main.js` (`startMemoryGuard`, `startIdleGuard`, `inspectWhatsAppStatus`, `restoreSavedSessions`, `writeAccounts`/`flushAccountsWrites`), `src/session-health.js`, `src/renderer.js` (`renderHealth`), `tests/session-health.test.js`.
- Ações:
  1. **M-07:** atribuir memória por sessão de fato (mapear `webContents` → `processId` via `app.getAppMetrics()`/`webContents.getProcessId()` quando disponível) e exibir o valor correto em `renderHealth()`; se a API não permitir atribuição confiável, remover o "RAM por perfil" e mostrar só o total do app.
  2. Tornar o health check menos frágil: centralizar os seletores do WA Web em constantes, com fallback por texto visível, e registrar (log) quando nenhum seletor casa — hoje uma mudança de markup vira silenciosamente "ready".
  3. **B-06:** `restoreSavedSessions()`: restaurar em paralelo limitado (ex.: 3 por vez) em vez de sequencial com 500 ms, ou ao menos documentar o tempo; resolver o conflito com `autoSuspendInactive` (não desistir silenciosamente — registrar e avisar).
  4. **B-07:** aguardar o flush de `accounts.json` no `before-quit` (usar `event.preventDefault()` + `app.quit()` após o flush, ou escrita síncrona no `before-quit`); reduzir a janela do debounce ou escrever de forma síncrona em operações críticas (`accounts:add/remove`).
- Dependências/eventos: `session-status`, `session-metrics`, `memory-guard`, `session-idle-suspended`, `wa-session-error`, `accounts:restore-saved`.
- Risco de regressão: **médio** — mexer em guards e restore afeta o ciclo de vida das views; testar: limite de RAM baixo, ociosidade, reinício com vários perfis, fechamento com alteração pendente.

### Fase 6 — Testes

- Arquivos: `package.json` (`check`, `test`), `tests/*`, `src/*`.
- Ações:
  1. Ampliar `npm run check` para **todos** os `.js` de `src/` (adicionar `sales-tools.js`, `task-views.js`, `logger.js`, `safe-zip.js`, `app-lock.js`, `reminder-floater.js`, `reminder-float-preload.js`). Para `infra-types.ts`, adicionar uma checagem de tipos (ex.: `tsc --noEmit` com `typescript` como devDependency, ou remover o arquivo se a migração para TS foi abandonada).
  2. Testes novos (ordem): `sales-tools.js` (validação de CPF/CNPJ, `parseCsv`, `calculateExpression` — o módulo já expõe `window.salesToolsTest` para isso), `task-views.js` (renderização de semana/calendário), `operations-core.js` (já coberto — ampliar), `google-calendar.js` (paginação, 410, 429, 401 com HTTP mockado), `backup-worker.js` (restauração v1/v2), `app-lock.js` (limite de tentativas, após a Fase 3).
  3. Teste de regressão da CSP: varredura estática em CI proibindo `on\w+=` e `style="` nos arquivos do renderer.
  4. Cobrar no workflow: `npm run check` + `npm test` já existem na etapa "Validate source" — manter e garantir que falhem o build.
- Risco de regressão: **baixo** (só adiciona verificação). Esforço: médio.

### Fase 7 — Repositório / versionamento

- Arquivos: `.gitignore`, `.github/workflows/build-windows-release.yml`, `package.json`, `README.md`, `src/main.js` (`encryptBackup`/`decryptBackup` mortos), `src/renderer.js` (título, menu).
- Ações:
  1. **Remover o executável do Git:** `git rm --cached release/Painel-Multi-sessao-0.16.0-portable.exe` (+ `git lfs` ou anexo de release, se quiser versionar binários) e confirmar que `release/` passa a ser ignorado de fato. Atenção: remover do índice não apaga do histórico — o blob de ~90 MB continua no `.git` até um `filter-repo`/rebase do histórico; avaliar com o dono se vale a reescrita (o workflow já publica os `.exe` como anexos de release via `gh release upload`).
  2. **Workflow:** atualizar o `default` da tag para `v0.22.13` (ou remover o default e exigir a tag); trocar `npm audit --omit=dev` por `npm audit` (inclui o Electron) ou documentar a exclusão; considerar `audit --audit-level=high` para não travar o build com severidades baixas.
  3. **Auto-update:** decidir o modelo — ou configurar `publish` (ex.: `generic` com URL do feed) no `package.json` e publicar `latest.yml` junto aos artefatos, ou remover a UI de atualização e documentar atualização manual. Hoje a UI existe mas não há feed por padrão.
  4. **Higiene:** adicionar `LICENSE` (ou confirmar `UNLICENSED` proprietário), `CONTRIBUTING.md` e `CHANGELOG.md`; remover o código morto (`encryptBackup`/`decryptBackup` em `src/main.js:1386-1403`); corrigir o título "1 não lidas" e o menu padrão (se não feitos na Fase 3).
  5. **Refatoração gradual (B-03):** extrair de `main.js` os handlers de backup e de extensões para módulos próprios; de `renderer.js`, extrair páginas por domínio. Fazer em passos pequenos, com os testes da Fase 6 como rede de segurança — não é pré-requisito das outras fases.
- Risco de regressão: **baixo** (exceto a reescrita de histórico do Git, que deve ser decisão explícita do dono e coordenada com quem já clonou o repositório).

---

## 7. Notas finais

- **Não foi alterado nenhum arquivo de código-fonte** nesta auditoria; as únicas escritas foram este relatório e a cópia da evidência visual em `docs/`.
- Itens do briefing **refutados ou atenuados com evidência**: (f) monitoramento, suspensão e backoff **existem**; (h) a última tag **é** `v0.22.13`, igual ao `package.json`; (print) "5 números, 1 visível" é comportamento esperado; o "rascunho com link" é indicador nativo do WhatsApp Web.
- Recomendação de priorização geral: **Fase 3 (bloqueio → CSP → Google) → Fase 4 (backup) → Fase 6 (testes, em paralelo) → Fase 5 (sessões) → Fase 7 (repositório)**. A Fase 6 pode começar em paralelo à Fase 3, pois só adiciona verificação.
