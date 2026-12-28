# Auditoria do Roadmap — Painel Multi-sessão

> **Data da auditoria:** 2026-12-10
> **Versão auditada:** v0.22.26 (tag `v0.22.26`)
> **Commit base:** `77d6559` — "release: harden WhatsApp pane reload protection"
> **Branch da auditoria:** `feat/roadmap-fase1` (a partir de `main`)
> **Baseline verificado nesta auditoria:** `npm run check` OK; `npm test` — **132/132 testes passando** (18 arquivos em `tests/`, 0 falhas)
> **Escopo lido:** `src/*.js`, `src/*.html`, `src/*.css`, `package.json`, `.github/workflows/build-windows-release.yml`, `README.md`, `CHANGELOG.md`, `docs/` (`auditoria-diagnostico.md`, `backup-formato-v2.md`, `fase6-testes.md`), `tests/`

## Observações importantes (leia antes do resto)

1. **O remoto já está na v0.22.26, não na v0.22.24.** A hipótese inicial de que o remoto estava parado na v0.22.24 estava errada: `origin/main` é `77d6559` (tag `v0.22.26`), com o CHANGELOG registrando v0.22.24, v0.22.25 e v0.22.26. Qualquer plano que parta de "estamos na v0.22.24" precisa ser corrigido para v0.22.26.
2. **Existe trabalho não commitado preservado em stash.** `stash@{0}` — "WIP black-pane reload-guard (pós-v0.22.26, não commitado, preservado em 2026-12-10)" — contém trabalho da investigação da **tela preta** posterior à v0.22.26. **O stash NÃO foi tocado nesta auditoria** (apenas listado) e **a tela preta continua aberta**: a v0.22.26 desliga o reload automático (`BLACK_PANE_AUTO_RELOAD_ENABLED = false`, `src/main.js:62`) e recupera por repintura/reanexo, mas isso é mitigação, não causa raiz resolvida. Não reabrir esse trabalho aqui; ele precisa de decisão própria do Leonardo antes de qualquer merge do stash.
3. **Nada nesta auditoria é "já implementado" por completo.** Todos os 19 itens estão entre parcial e não implementado — mas isso esconde um achado relevante: **muita coisa que parecia inexistente já existe em forma parcial** (suspensão de sessões, backup cifrado v2, modo foco, tray com contador, atalhos Ctrl+Shift+1–8, métricas de memória e de resposta por conta, extensões Chromium). O roadmap deve **estender** o que existe, não recomeçar do zero.

## Tabela resumo (19 itens)

| # | Item | Status |
|---|------|--------|
| 1 | Segurança e Isolamento (Electron, CSP, permissões, proxy por sessão) | 🟡 Parcialmente implementado |
| 2 | Performance e Memória (cache compartilhado, monitoramento, WebContentsView) | 🟡 Parcialmente implementado |
| 3 | UX e Produtividade (atalhos, busca global, notificações, onboarding) | 🟡 Parcialmente implementado |
| 4 | Arquitetura e Manutenibilidade (E2E, telemetria, i18n) | 🔴 Não implementado |
| 6 | Distribuição e Atualizações (multiplataforma, canais beta/stable) | 🔴 Não implementado |
| 8 | Gestão Profunda de Recursos (hibernação, limite de processos) | 🟡 Parcialmente implementado |
| 10 | UX Premium (PiP, leitor de QR, Modo Foco) | 🟡 Parcialmente implementado |
| 11 | Backup e Resiliência (backup cifrado, exportação de histórico) | 🟡 Parcialmente implementado |
| 12 | Gestão de Riscos (termos/disclaimer, log detalhado, self-healing) | 🟡 Parcialmente implementado |
| 14 | Integração com Hardware/SO (Stream Deck, Jump List, mini-modo bandeja) | 🟡 Parcialmente implementado |
| 15 | Plugins/Extensibilidade (sandbox de snippets, temas customizáveis) | 🟡 Parcialmente implementado |
| 16 | Rede e Proxies (rotação de proxy, throttling, ping/consumo por conta) | 🟡 Parcialmente implementado |
| 17 | Áudio e Chamadas (auto-mute, roteamento de áudio por conta) | 🟡 Parcialmente implementado |
| 20 | Acessibilidade e Bem-estar (modo daltônico, lembretes de pausa) | 🔴 Não implementado |
| 22 | Companion App (PWA/app mobile, site local via WebSocket) | 🔴 Não implementado |
| 23 | OCR Nativo (tesseract.js, "Copiar Texto da Imagem") | 🔴 Não implementado |
| 24 | Construtor Visual de Chatbot (Flow Builder) | 🔴 Não implementado |
| 28 | Ferramentas de Debug (gravador de tela, soft reload) | 🟡 Parcialmente implementado |
| 29 | Migração e Portabilidade (backup portátil .zip com senha, modo Portable) | 🟡 Parcialmente implementado |

**Contagem: 0 já implementados · 13 parcialmente implementados · 6 não implementados.**

Critério usado: "já implementado" exige o item completo como descrito; "parcialmente" exige ao menos um subitem funcional no código; "não implementado" significa nenhum subitem presente (mesmo que exista algo vizinho, registrado em "o que falta").

---

## Detalhamento por item

### 1. Segurança e Isolamento — 🟡 Parcialmente implementado

**Evidências do que existe:**

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true` em **todas** as superfícies: janela principal (`src/main.js:1876`), views do WhatsApp (`src/main.js:1134`), janelas de chamada (`src/main.js:1160-1163`), pop-ups de extensão (`src/main.js:1538`), view oculta de captura de backup (`src/main.js:1741`) e janela flutuante de lembretes (`src/main.js:1814`).
- CSP por meta tag nas páginas locais: `src/index.html:6` (`default-src 'self'; script-src 'self'; …; frame-src https://web.whatsapp.com; object-src 'none'`) e `src/reminder-floater.html:6`. Há testes de regressão de CSP em `tests/csp.test.js` e `tests/csp-regression.test.js`.
- Permissões por sessão e por conta: `configureSessionPermissions` (`src/main.js:476-485`) com `setPermissionCheckHandler`/`setPermissionRequestHandler` delegando para `mediaPermissionAllowed` (`src/main.js:456-467`), que só aceita a origem `https://web.whatsapp.com` e só libera microfone/câmera conforme a configuração da conta (`normalizeMediaSettings`, `src/main.js:443-451`).
- Navegação travada: `allowedNavigation` (`src/main.js:1052-1061`) só permite `https://web.whatsapp.com` e `chrome-extension:` de extensões instaladas na conta; o resto vai para o navegador externo via `openExternalUrl` (`src/main.js:434-441`), que só aceita `http:`/`https:`. `setWindowOpenHandler` nega janelas externas nas views (`src/main.js:1140-1171`).
- Preload mínimo via `contextBridge`: `src/preload.js` expõe só `window.panelApi` (canais IPC nomeados); handlers sensíveis passam pelo gate de bloqueio `withLockGate`/`blockedWhileLocked` (`src/main.js:389`).
- Cofre local cifrado com `safeStorage` (`src/main.js:578-622`), senha do app com scrypt + `timingSafeEqual` + lockout progressivo (`src/app-lock.js`), backup AES-256-GCM + scrypt (`src/backup-worker.js`, `src/backup-format.js:35`).
- ZIP de extensões com proteção contra path traversal e symlinks (`src/safe-zip.js`); remoção do `extract-zip` vulnerável registrada no README.

**O que falta:**

- **Proxy por sessão: não existe.** Nenhuma ocorrência de `session.setProxy` ou configuração de proxy em `src/`; cada partição (`persist:wa-account-<id>`, `src/main.js:646-648`) usa a rede direta do sistema.
- **CSP rígida só nas páginas locais.** Não há `session.webRequest.onHeadersReceived` injetando CSP (ou outros headers) nas views do WhatsApp Web — a CSP não cobre o conteúdo do WA.
- Auditoria formal das configurações (o item pede a auditoria em si) nunca foi documentada: não há checklist de `allowRunningInsecureContent`, `experimentalFeatures`, etc. (os padrões atuais são seguros por omissão, mas não há registro).

**Riscos encontrados (para a Fase 1):**

- **Extensões Chromium carregadas do disco têm privilégios amplos dentro da sessão do WhatsApp** (`loadExtension`, `src/main.js:1113`, com `allowFileAccess: false`, mas sem revisão de permissões do manifesto nem allowlist). A descoberta importa extensões instaladas nos navegadores do usuário (`discoverBrowserExtensions`, `src/main.js:1389-1409`): uma extensão maliciosa no Chrome/Edge do usuário pode ser importada para dentro do painel. Recomenda-se: exibir permissões do manifesto antes de importar e permitir bloquear extensões por conta.
- **Feed de atualização configurável pelo usuário** (`updateFeed`, `src/main.js:129`, `290-293`; `getUpdater`, `src/main.js:329-352`): qualquer URL `https://` pode ser apontada como feed do `NsisUpdater` genérico. Validar na Fase 1 se a verificação de assinatura do pacote está ativa e considerar pinning de origem/assinatura.
- **Janela de chamada usa `new BrowserWindow(options)`** (`src/main.js:1071`), com `options` vindas do `window.open` do Electron; o `overrideBrowserWindowOptions` (`src/main.js:1148-1169`) fixa `webPreferences` seguras, mas outras opções passam — revisar na Fase 1.
- **Lockout da senha do app é só em memória** (`src/app-lock.js`, comentário no próprio arquivo): reiniciar o app zera o bloqueio. Aceitável como freio interativo, mas não como controle anti-força-bruta.
- **scrypt do backup usa N=16384** (`src/backup-worker.js`); funciona, mas revisar o custo na Fase 1 (valores maiores custam mais CPU no backup/restauração).

### 2. Performance e Memória — 🟡 Parcialmente implementado

**Evidências:**

- **WebContentsView já é a arquitetura atual**: views do WhatsApp (`src/main.js:1131`), pop-ups de extensão (`src/main.js:1535`) e view oculta de captura (`src/main.js:1740`). Não há mais `BrowserView`/`<webview>`.
- **Monitoramento de memória em tempo real com ações automáticas existe**: `totalMemoryMb()` via `app.getAppMetrics()` (`src/main.js:210`), `startMemoryGuard()` (`src/main.js:211-225`) suspende sessões inativas quando passa de `memoryLimitMb` (padrão 1536 MB, `src/main.js:102`), `app:memory`/`app:metrics` (`src/main.js:1921-1926`) e `attributeMemoryByPid` (`src/session-health.js`, exportado em `:297`).
- Sessões ocultas usam `backgroundThrottling: true` nas chamadas e a política de memória é configurável na interface (`src/renderer.js:433-435`).

**O que falta:**

- **Cache V8/HTTP compartilhado entre sessões: não existe.** Cada conta tem partição própria persistente (`waPartition`, `src/main.js:646-648`), logo cada uma tem cache e storage isolados — o oposto de compartilhado. Compartilhar cache entre partições distintas não é suportado pelo Electron sem abrir mão do isolamento por conta; a Fase 1 deve decidir: manter isolamento (recomendado) e otimizar por outro caminho (ex.: pré-aquecimento, limite de views), ou documentar a troca.
- Não há métricas de consumo por sessão expostas de forma contínua na UI além do laboratório de observabilidade (`accounts:metrics`, `src/main.js:1962`).

### 3. UX e Produtividade — 🟡 Parcialmente implementado

**Evidências:**

- **Atalhos existem, mas NÃO são Ctrl+1–8**: a troca de sessão é **Ctrl+Shift+1–8** (`src/renderer.js:1214-1222`, e o hint em `src/index.html:22` e `src/renderer.js:446`). Há ainda paleta de comandos Ctrl+K (`src/sales-tools.js:637-646`), editor de atalhos configuráveis (`src/productivity.js:13-27`, `:87`, `:126-127`, persistidos em `localStorage` e incluídos no backup — `src/backup-format.js:269-273`). **São atalhos locais à janela, não globais**: não há `globalShortcut` em `src/` — com o painel minimizado, nada funciona.
- **Busca global existe, mas só sobre dados locais**: `src/operations.js:30` pesquisa perfis, leads, notas, tarefas e mensagens observadas (inbox local). **Não busca dentro das conversas do WhatsApp Web** — o conteúdo das conversas vive no DOM das views e só é lido pontualmente pelo health check.
- **Notificações existem, sem agrupamento e sem silencioso por conta**: notificação de SO por mensagem nova com deduplicação por fingerprint (`src/main.js:537-548`, limite de 80 fingerprints por conta), contador de não lidas no título/tray/overlay (`src/main.js:231-242`, `:515`), alertas de sessão (`src/main.js:489-498`). Não há agrupamento ("3 mensagens de 2 conversas"), resumo periódico, nem "não perturbe" por conta — o único silêncio por conta é o de **áudio** (`audioOutputEnabled`, ver item 17), não o de notificações.
- **Onboarding existe como cartão simples, não guiado**: `renderOnboarding` (`src/renderer.js:295-297`) mostra 3 passos (adicionar perfil → parear QR → criar retorno) quando não há contas, com dispensa persistida (`src/renderer.js:860`, `:1397`). Não há tour interativo, tooltips sequenciais nem checklist de progresso.

**O que falta:** Ctrl+1–8 (ou remapear o existente), atalhos globais de verdade, busca dentro das conversas do WA, notificações agrupadas + silencioso por conta, onboarding guiado.

### 4. Arquitetura e Manutenibilidade — 🔴 Não implementado

**Evidências:**

- Testes unitários existem e passam (132 testes, `node --test`, 18 arquivos em `tests/`), cobrindo backup, CSP, logger, session-health, app-lock, etc. — mas **não há nenhum teste E2E**: nenhuma dependência de Playwright/Spectron em `package.json`, nenhum diretório e2e, nenhuma referência a esses termos em `src/`, `README.md` ou `CHANGELOG.md`.
- **Telemetria de erros: não existe.** Não há Sentry ou similar; erros vão para o log local JSON com rotação de ~1 MB (`src/logger.js`) e para o console. Não há envio (nem opt-in) de relatórios de erro.
- **i18n: não existe.** Todo o texto está hardcoded em pt-BR; o único traço de localização são chamadas `toLocaleLowerCase('pt-BR')` espalhadas (`src/operations-core.js:2`, `src/sales-tools.js:54`, etc.). Não há arquivos de tradução, nem biblioteca de i18n, nem seletor de idioma.

**O que falta:** tudo do item (E2E, telemetria, i18n). A base de testes unitários é o ponto de partida para o E2E, não um substituto.

### 6. Distribuição e Atualizações — 🔴 Não implementado

**Evidências:**

- **Windows-only na prática**: `package.json` só define `build.win` (NSIS + portable) e scripts `dist:win*`; o workflow `.github/workflows/build-windows-release.yml` roda só em `windows-latest` e só publica `.exe`. Não há targets `mac`/`linux` no electron-builder nem jobs para esses SOs.
- O código tem **consciência de outras plataformas** (ex.: `osToken` com `darwin`/`Linux` em `src/main.js:37`; `app.on('activate')` e exceção `darwin` em `window-all-closed`, `src/main.js:2458-2461`; `getSystemMediaAccessStatus` aceita `darwin`, `src/main.js:469-474`), mas isso é compatibilidade incidental, não suporte: nada foi empacotado/testado para macOS ou Linux.
- **Atualizador existe, mas sem canais**: `NsisUpdater` com provider genérico e feed configurável (`src/main.js:329-352`), `autoDownload = false`, `autoInstallOnAppQuit = false`, com UI de verificar/baixar/instalar (`src/renderer.js:439`). **Só funciona no Windows instalado via NSIS** (`updaterSupported()`, `src/main.js:321-327` — retorna `false` no portable e fora do Windows). Não há `allowPrerelease`, nem seleção beta/stable, nem feeds separados.

**O que falta:** builds macOS/Linux (inclui assinatura/notarização no macOS e empacotamento Linux), canais beta/stable no updater (feed por canal + `allowPrerelease`), e teste do updater fora do Windows.

### 8. Gestão Profunda de Recursos — 🟡 Parcialmente implementado

**Evidências:**

- **A suspensão de sessões já é hibernação na prática**: `suspendWhatsAppView` (`src/main.js:1003-1025`) remove a view do `contentView` e **destrói o renderer** (`view.webContents.destroy()`), preservando cookies e dados locais na partição; a sessão volta a abrir sob demanda (`openWhatsAppView`, `src/main.js:1123`). Há suspensão manual por conta (`accounts:suspend`, `src/main.js:2046`), suspensão automática por inatividade (`startIdleGuard`, `src/main.js:162-171`, respeitando a sessão visível) e por limite de RAM (`startMemoryGuard`, `src/main.js:211-225`). A UI explica a diferença entre ocultar e suspender (`src/renderer.js:433`).
- **Limite de processos existe de forma indireta**: no máximo 32 perfis cadastrados (`MAX_ACCOUNTS = 32`, `src/main.js:47`) e **no máximo 8 sessões visíveis simultaneamente** (README, seção "Capacidade e desempenho"); restauração em lotes com concorrência 3 (`restoreSessionsInBatches`, `src/session-health.js:281-296`).

**O que falta:**

- O que o item chama de "hibernação" (destruir renderer após inatividade e **recarregar do cache**) é parcial: ao reabrir, a view recarrega `https://web.whatsapp.com` do zero (`openWhatsAppView` sempre faz `loadURL(WA_URL)`); não há restauração a partir de snapshot/cache local, nem distinção entre "suspenso há pouco" (restaurar rápido) e "hibernado há muito" (recarregar tudo).
- Não há **process pooling** explícito: cada view é um renderer próprio; não há teto configurável de processos simultâneos além do limite de 8 visíveis, nem priorização de quais sessões manter vivas.

### 10. UX Premium — 🟡 Parcialmente implementado

**Evidências:**

- **Modo Foco existe**: `toggleFocus` (`src/sales-tools.js:510-521`) esconde sidebar/topbar/conteúdo e deixa só o workspace (`styles.css:138`), com saída por Esc ou botão flutuante (`src/sales-tools.js:642`), atalho configurável `Ctrl+Shift+F` (`src/productivity.js:13`) e persistência via `layout.setChrome` (`src/main.js`, `preload.js`).

**O que falta:**

- **Picture-in-Picture para conversas: não existe.** Nenhuma referência a PiP em `src/` ou `package.json`.
- **Leitor de QR Code integrado: não existe.** O QR é exibido pelo próprio WhatsApp Web dentro da view e o health check só **detecta** o QR (canvas + texto, `src/session-health.js:248-267`) para reportar o estado `qr`. Não há `jsQR`/`html5-qrcode`, webcam ou leitura de QR de imagem/arquivo.

### 11. Backup e Resiliência — 🟡 Parcialmente implementado

**Evidências:**

- **Backup criptografado das sessões existe e é maduro (formato v2)**: envelope `painel-multisessao-backup-encrypted`, AES-256-GCM + scrypt N=16384 em worker thread (`src/backup-worker.js`), senha de 12–128 caracteres (`src/main.js:2267`, `:2383`), teto de 5 MB cifrado, escrita atômica `0o600`, snapshot pré-restauração + desfazer (`src/main.js:2291-2311`, `:2412-2420`), UI em `src/renderer.js:436` e `:525-529`. O v2 inclui perfis completos, leads, notas, respostas, lembretes, histórico, Links Rápidos, automações, atalhos, preferências, layout, **localStorage + conteúdo real do IndexedDB** (com cotas) e **cookies allowlist `*.whatsapp.com`** — documentado em `docs/backup-formato-v2.md`. Sessões suspensas são capturadas via view oculta temporária (`src/main.js:1740-1741`). O cofre local (`vault.bin`) usa `safeStorage` (`src/main.js:578-622`).
- Limite conhecido e documentado: extensões e tokens internos ficam fora; em outro computador o WhatsApp pode pedir novo QR (`src/renderer.js:436`).

**O que falta:**

- **Exportação de histórico (CSV/PDF): não existe.** Só há **importação** de CSV de leads (`src/sales-tools.js:169-232`, limite de 5 MB/10 mil linhas) e exportação de notas para `.txt` (`src/sales-tools.js:258`). Não há exportação de conversas/histórico/atividade para CSV ou PDF em nenhum lugar de `src/`.
- O backup é um arquivo cifrado próprio, não um `.zip` portátil com senha (isso é o item 29).

### 12. Gestão de Riscos — 🟡 Parcialmente implementado

**Evidências:**

- **Log de erros detalhado existe**: `src/logger.js` — JSON estruturado (`time`, `level`, `event`, `scope`, campos), arquivo `painel.log` com rotação (~1 MB + 1 backup), best-effort. Usado no processo principal (ex.: `session_health_no_match`, `src/main.js:555`; `whatsapp_black_pane_reload_suppressed`, `src/main.js:871`). Há laboratório de observabilidade/diagnóstico na UI.
- **Detecção de mudança de seletores existe parcialmente (não é self-healing)**: seletores do WhatsApp Web centralizados em `WA_HEALTH_SELECTORS` (`src/session-health.js:239-247`, com fallbacks por seletor e por texto visível) e injetados via `buildWhatsAppHealthCheckScript` (`src/session-health.js:248-267`); quando **nenhum seletor casa e não há QR**, o código registra `logger.warn('session_health_no_match', …)` com o que casou (`src/main.js:555-562`) e publica status `ready` em vez de fingir que está conectado. Ou seja: a mudança de DOM é **detectada e registrada**, mas **não há adaptação automática** (nenhum seletor alternativo é tentado em runtime, nenhum aviso explícito ao usuário do tipo "o WhatsApp mudou; atualize o app").

**O que falta:**

- **Termos de uso / modal de disclaimer no primeiro uso: não existe.** Nenhuma ocorrência de "termos de uso", "aviso legal" ou "disclaimer" em `src/`; o único consentimento existente é o OAuth do Google Agenda (`prompt: 'consent'`, `src/google-calendar.js:14`) e o bloqueio por senha (`src/app-lock.js`). Não há aceite registrado nem texto legal.
- Self-healing de verdade: tentar seletores alternativos, medir taxa de falha e alertar o usuário / sugerir atualização quando o DOM mudar.

### 14. Integração com Hardware/SO — 🟡 Parcialmente implementado

**Evidências:**

- **Tray com contador de não lidas existe**: `ensureTray` (`src/main.js:272-278`), `updateUnreadBadge` (`src/main.js:231-242`, overlay no Windows + tooltip + ícone com contador), menu com perfis e contagens (`refreshTrayMenu`, `src/main.js:243-270`), fechar-para-bandeja (`closeToTray`, `src/main.js:102`, `:1883-1885`).
- **Janela flutuante existe, mas para lembretes, não para resposta rápida**: `reminderFloaterWindow` (`src/main.js:1810-1823`, `src/reminder-floater.js/html/css`) — flutuante de lembretes, com pausa/retomada. Não há janela flutuante de resposta rápida de WhatsApp.

**O que falta:**

- **Stream Deck / macros: não existe.** Nenhuma referência em `src/` ou `package.json`.
- **Jump List do Windows: não existe.** Nenhuma chamada a `app.setJumpList` em `src/`.
- Mini-modo bandeja com resposta rápida: o tray existe, mas sem campo de resposta rápida a partir dele.

### 15. Plugins/Extensibilidade — 🟡 Parcialmente implementado

**Evidências:**

- **Extensões Chromium por conta existem** (não confundir com plugins de snippets): `loadSavedExtensions` (`src/main.js:1106-1115`), descoberta nas pastas de Chrome/Edge/Opera/Brave (`src/main.js:1294-1409`), importação com validação de manifesto e ZIP seguro, pop-up de extensão (`src/main.js:1535`), API no preload (`extensions: install/discover/importDiscovered/openPopup/closePopup/remove`, `src/preload.js`). As extensões são metadados no backup (sem caminho), conforme `docs/backup-formato-v2.md`.
- **Temas: só claro/escuro/sistema** via `nativeTheme` (`theme:set`, `src/main.js:1920`; `styles.css:13` com `body[data-theme="dark"]`). Não há injeção de CSS customizado.

**O que falta:**

- **Sandbox de extensões (snippets JS reagindo a eventos): não existe.** Não há execução de JS do usuário, sistema de eventos para snippets, nem isolamento de plugins. As extensões Chromium atuais são binários de terceiros, não snippets.
- **Temas customizáveis (injeção de CSS): não existe.** Não há editor de tema, CSS customizado por usuário, nem `insertCSS` em `src/`.

### 16. Rede e Proxies — 🟡 Parcialmente implementado

**Evidências:**

- **Ping/consumo por conta existe parcialmente**: tempo de resposta do health check por conta (`sessionResponseTimes`, `src/main.js:529`) exposto em `app:metrics` e `accounts:metrics` (`src/main.js:1921-1926`, `:1962`), e atribuição de memória por PID (`attributeMemoryByPid`, `src/session-health.js`). É latência de health check, não ping de rede nem consumo de banda.

**O que falta:**

- **Rotação de proxy automática: não existe** (ver item 1: nenhum `setProxy`).
- **Simulador de conexão (network throttling): não existe.** Não há `enableNetworkEmulation` nem simulação de rede lenta/offline.
- Não há medição de consumo de dados por conta, nem indicador de qualidade de conexão na UI.

### 17. Áudio e Chamadas — 🟡 Parcialmente implementado

**Evidências:**

- **Mute por conta existe**: `audioOutputEnabled` por perfil (`src/renderer.js:398`), aplicado via `webContents.setAudioMuted(...)` na view (`src/main.js:1226`), na janela de chamada (`src/main.js:1075`) e ao trocar a configuração (`src/main.js:2030-2037`). Permissões de microfone/câmera por conta (`src/main.js:443-467`) e status do SO (`src/main.js:469-474`).
- Chamadas abrem janela própria com limite de 2 por conta (`src/main.js:1144`, `createWhatsAppCallWindow`, `src/main.js:1067-1104`).

**O que falta:**

- **Auto-mute de sessões em segundo plano: não existe.** O mute é manual por conta; nada silencia automaticamente a sessão que sai de vista (só `backgroundThrottling` do Chromium, que não é mute).
- **Roteamento de áudio por conta: não existe.** A própria UI admite: "A saída usa o dispositivo padrão do Windows" (`src/renderer.js:400`); a permissão `speaker-selection` existe no modelo, mas não há seleção de dispositivo de saída por conta.

### 20. Acessibilidade e Bem-estar — 🔴 Não implementado

**Evidências:**

- Não há modo daltônico, filtros de cor, nem ajuste de contraste além do tema escuro (`styles.css:13`).
- Não há lembretes de pausa/bem-estar: o sistema de lembretes/agenda é genérico e comercial (`src/productivity.js`, `src/reminder-floater.js`) — lembretes de retorno a clientes, não pausas de saúde. Não há temporizador de pausa, nem sugestão de intervalo após X horas de uso.

**O que falta:** tudo do item. (O mais próximo, tema escuro e lembretes genéricos, não atende nenhum dos dois subitens.)

### 22. Companion App — 🔴 Não implementado

**Evidências:**

- Não há PWA, app mobile, servidor HTTP/WebSocket local, nem endpoint remoto: nenhuma ocorrência de `WebSocket`, `http.createServer`, `express`, PWA/manifest ou `serviceWorker` em `src/` ou `package.json`. O app é 100% desktop local; a única "ponte" externa é o OAuth do Google Agenda e o feed de atualização.

**O que falta:** tudo do item. Atenção de segurança para quando for feito: expor sessões de WhatsApp via WebSocket local exige autenticação forte e binding a localhost — sem isso, qualquer processo/app na rede local poderia ler e responder mensagens. Recomenda-se tratar como fase tardia e com revisão de segurança dedicada.

### 23. OCR Nativo — 🔴 Não implementado

**Evidências:**

- Não há `tesseract.js` (ou qualquer OCR) em `package.json` ou `src/`; não há botão "Copiar Texto da Imagem", nem menu de contexto de imagem com OCR. O menu de contexto das views só trata correção ortográfica (`attachSpellcheckContextMenu`, `src/main.js:659-663`).

**O que falta:** tudo do item. Nota: OCR sobre imagens do WhatsApp Web exigiria capturar a imagem da view (ou o arquivo) e rodar o OCR localmente; o `tesseract.js` soma dezenas de MB ao pacote — avaliar impacto no instalador.

### 24. Construtor Visual de Chatbot (Flow Builder) — 🔴 Não implementado

**Evidências:**

- Não há editor de fluxo, React Flow, nós/edges, nem automação visual: nenhuma ocorrência de `react-flow`, `flow` (como builder) ou canvas de fluxo em `src/` ou `package.json`. O que existe de automação são **regras locais simples** (incluídas no backup — `cleanAutomationRules`, `src/backup-format.js`) e respostas rápidas/comandos, sem editor visual e sem execução de fluxos.

**O que falta:** tudo do item. É o item de maior escopo da lista (novo subsistema: editor, modelo de fluxo, motor de execução, gatilhos nas mensagens observadas) e o que mais depende de decisão de produto: automação de respostas no WhatsApp Web tem risco de banimento da conta e de violação dos termos do WhatsApp — validar com o Leonardo antes de priorizar.

### 28. Ferramentas de Debug — 🟡 Parcialmente implementado

**Evidências:**

- **Recuperação inteligente existe em forma parcial**: o detector de painel preto tenta **repintura leve antes de recarregar** (reaplicar limites, `invalidate()`, reanexar a `WebContentsView`, recapturar após ~600 ms) e só recarrega como último recurso (`src/main.js:833-875`); o reload automático está **desligado por flag** (`BLACK_PANE_AUTO_RELOAD_ENABLED = false`, `src/main.js:62`, consolidado na v0.22.26 — ver CHANGELOG). Há ainda recuperação com backoff limitado a 5 tentativas (`scheduleSessionRecovery`, `src/main.js:1027-1050`), verificação após colar URL longa (`src/main.js:944-976`) e watchdog de 30 s só na vista ativa. Mas **não é "soft reload"**: o reload existente é o reload completo da página (`loadURL(WA_URL)`), que perde o estado visual da conversa — não há recarga que preserve estado (ex.: reanexar view sem reload, restaurar scroll/conversa).
- Log estruturado e laboratório de observabilidade existem (ver item 12).

**O que falta:**

- **Gravador de tela interno: não existe.** Não há `desktopCapturer`, captura de tela/vídeo, nem fluxo de "gravar 30 s + anexar logs e enviar bug" em `src/` ou `package.json`.
- Soft reload de verdade (preservar estado da sessão ao recarregar).

### 29. Migração e Portabilidade — 🟡 Parcialmente implementado

**Evidências:**

- **Build portable existe**: `electron-builder --win portable` (`package.json:16-17`, `:46-59`), e o workflow verifica que o artefato `*portable*.exe` foi gerado (`.github/workflows/build-windows-release.yml`). O instalador NSIS também existe.
- O backup cifrado v2 (item 11) já é, na prática, o veículo de migração entre computadores — com a ressalva documentada de que o WhatsApp pode pedir novo QR.

**O que falta:**

- **Modo "Portable" de dados: não existe.** Todos os dados passam por `dataPath()` → `app.getPath('userData')` (`src/main.js:113`), ou seja, `%APPDATA%` no Windows, mesmo no `.exe` portable. Não há detecção de pasta `data/` ao lado do executável nem redirecionamento de `userData`. Sintoma: `updaterSupported()` retorna `false` quando `PORTABLE_EXECUTABLE_DIR` está definido (`src/main.js:322`) — o app sabe que está portable, mas não usa isso para portabilidade de dados.
- **Backup portátil `.zip` com senha: não existe como formato.** O backup atual é um arquivo cifrado próprio (não `.zip`); o `safe-zip.js`/`yauzl` só leem ZIPs de extensões, não geram backup. Não há exportação `.zip` com senha reunindo backup + dados.

---

## Plano em fases (priorizado por impacto × risco)

Ordem: fundação de segurança/estabilidade primeiro; depois qualidade e rede; depois UX premium; depois extensibilidade pesada; por último distribuição e os itens de maior risco regulatório/técnico.

### Fase 1 — Fundação (definida; escopo fechado)

1. **Auditoria de segurança do Electron com correções**: revisar `contextIsolation`/`nodeIntegration`/`sandbox`/CSP em todas as superfícies (item 1 — base já boa, ver "Riscos encontrados": extensões sem revisão de permissões, feed de atualização genérico, `new BrowserWindow(options)` da chamada, scrypt N=16384, lockout em memória); injetar CSP via `webRequest` nas views do WA ou documentar por que não; checklist documentado.
2. **Atalhos de teclado Ctrl+1 a Ctrl+8**: remapear a troca de sessão (hoje Ctrl+Shift+1–8, `src/renderer.js:1214`) para Ctrl+1–8 como pedido, mantendo o antigo como alias temporário; avaliar `globalShortcut` para atalhos com o app em segundo plano.
3. **Notificações agrupadas + modo silencioso por conta**: agrupar por conversa/conta com resumo, e flag "silencioso" por conta (estender o modelo de `mediaSettings`); base: deduplicação e contadores já existentes (`src/main.js:537-548`).
4. **Hibernação de sessões**: estender a suspensão existente (`src/main.js:1003-1025`) com níveis (suspenso recente → restaurar rápido do cache; hibernado → recarregar) e política por conta.
5. **Backup criptografado de sessão**: estender o backup v2 (já inclui cookies/localStorage/IndexedDB) para cobrir restauração de login com menos fricção (reduzir casos de novo QR) e validar o fluxo entre computadores.
6. **Modal de disclaimer/termos no primeiro uso**: texto + aceite registrado (novo; não existe nada hoje).
7. **Log de erros detalhado + self-healing de seletores**: estender o `logger` e o `session_health_no_match` para tentar seletores alternativos, registrar taxa de falha e avisar o usuário quando o DOM do WhatsApp mudar.
8. **Soft reload**: recarga que preserve o estado da conversa (reanexo/restauração de view) antes de recorrer ao reload completo; base: a recuperação por repintura da v0.22.26.

### Fase 2 — Qualidade, rede e dados

- **Testes E2E (Playwright)** sobre os fluxos críticos (abrir/suspender/recuperar sessão, backup/restore, bloqueio por senha), aproveitando os 132 testes unitários existentes (item 4, parte 1).
- **Telemetria de erros opt-in** (ex.: Sentry) com envio só com consentimento e sem conteúdo de mensagens (item 4, parte 2). Sem isso, erros de campo continuam invisíveis.
- **i18n**: extrair strings para arquivos de tradução, começando pela infra (pt-BR como padrão), sem traduzir tudo de uma vez (item 4, parte 3).
- **Exportação de histórico (CSV/PDF)** — fecha o item 11.
- **Proxy por sessão + rotação automática e simulador de conexão (throttling) + ping/consumo por conta** — fecha os itens 1 (proxy) e 16. Atenção: proxy/rotação pode aumentar o risco de o WhatsApp sinalizar as sessões; testar com 1 conta antes de generalizar.

### Fase 3 — UX premium e bem-estar

- **Busca global dentro das conversas do WhatsApp** (estender a busca local de `src/operations.js:30` com leitura do DOM das views; documentar a fragilidade a mudanças de DOM).
- **Picture-in-Picture para conversas** e **leitor de QR Code integrado** (webcam/`jsQR`) — fecha o item 10 junto ao Modo Foco já existente.
- **Onboarding guiado** (tour interativo a partir do cartão atual, `src/renderer.js:295`).
- **Modo daltônico e lembretes de pausa** — fecha o item 20.
- **Temas customizáveis (injeção de CSS)** — fecha a metade de temas do item 15.

### Fase 4 — Extensibilidade e automação

- **Sandbox de extensões (snippets JS reagindo a eventos)** — fecha o item 15; exige desenho de segurança próprio (o que um snippet pode e não pode fazer; nunca dar acesso a `safeStorage`/cofre).
- **OCR nativo (tesseract.js + "Copiar Texto da Imagem")** — fecha o item 23; avaliar peso no instalador.
- **Flow Builder (editor visual de chatbot)** — fecha o item 24. **Depende de decisão do Leonardo** sobre risco de banimento/termos do WhatsApp antes de começar.

### Fase 5 — Sistema, hardware e suporte remoto

- **Stream Deck / macros, Jump List do Windows e mini-modo bandeja com janela flutuante de resposta rápida** — fecha o item 14 (tray e floater de lembretes já existem como base).
- **Áudio**: auto-mute de sessões em segundo plano + roteamento de áudio por conta — fecha o item 17.
- **Companion App (PWA/site local via WebSocket)** — fecha o item 22. **Com revisão de segurança dedicada** (autenticação, só localhost, sem expor sessões sem login).
- **Gravador de tela interno (30 s + logs) para reportar bug** — fecha a metade de debug do item 28.

### Fase 6 — Distribuição e portabilidade

- **Suporte multiplataforma (macOS/Linux)** com builds e testes no CI — fecha a metade de plataforma do item 6.
- **Canais de atualização beta/stable** no electron-updater (feeds por canal) — fecha o item 6.
- **Modo "Portable"** (dados em `data/` ao lado do `.exe`) e **backup portátil `.zip` com senha** — fecha o item 29. Atenção: mudar o local dos dados exige migração dos dados existentes em `%APPDATA%`.

### Fase 7 — Performance avançada (se ainda fizer sentido após as anteriores)

- **Cache compartilhado / otimização de cache entre sessões** e **process pooling com limite configurável** — fecha o que falta dos itens 2 e 8. Deixar por último porque a troca central (compartilhar cache enfraquece o isolamento por conta) precisa ser decidida com dados reais de consumo, não por hipótese.

## Itens inviáveis ou de risco (registro)

- **Busca dentro das conversas do WhatsApp (item 3, parte)**: viável tecnicamente (leitura do DOM), mas frágil a mudanças do WhatsApp Web e limitada ao que está carregado na view. Não prometer busca no histórico completo.
- **Cache V8/HTTP compartilhado (item 2, parte)**: tecnicamente conflitante com o isolamento por partição que garante sessões independentes. Recomenda-se não implementar como "compartilhado"; otimizar por limite de views e suspensão.
- **Flow Builder (item 24)**: risco de banimento de contas e de violação dos termos do WhatsApp por automação de respostas. Só avançar com decisão explícita do Leonardo.
- **Companion App via WebSocket (item 22)**: risco de segurança se mal autenticado; nunca expor sem autenticação forte e sem binding local.
- **Rotação de proxy (item 16)**: pode levar o WhatsApp a desconfiar das sessões (trocas de IP). Testar isolado antes de generalizar.
- **Tela preta**: segue aberta (stash `stash@{0}` preservado, não tocado). A v0.22.26 mitiga com repintura e desliga o reload automático, mas a causa raiz (composição da `WebContentsView`) não foi resolvida. Não misturar com o roadmap: tratar como bug à parte, com decisão própria.
