# Segurança do Electron — checklist auditado (Fase 1)

> **Data:** 2026-12-10 · **Versão auditada:** v0.22.26 (base `77d6559`, branch `feat/roadmap-fase1`)
> **Escopo:** item 1 do `docs/roadmap-auditoria.md` — Segurança e Isolamento.
> **Como ler:** ✅ implementado e verificado · 🟡 parcial / com ressalva · 🔴 não implementado ou inviável nesta fase.

## Checklist por superfície

| # | Item | Status | Onde | Observação |
|---|------|--------|------|-----------|
| 1 | `contextIsolation: true` em todas as superfícies | ✅ | `src/main.js` — janela principal, views do WhatsApp, janelas de chamada, pop-ups de extensão, view oculta de captura, janela flutuante de lembretes | Verificado em todas as criações de `BrowserWindow`/`WebContentsView` |
| 2 | `nodeIntegration: false` em todas as superfícies | ✅ | `src/main.js` — mesmas superfícies do item 1 | Idem |
| 3 | `sandbox: true` em todas as superfícies | ✅ | `src/main.js` — mesmas superfícies do item 1 | Idem |
| 4 | `webSecurity: true` em todas as superfícies | ✅ | `src/main.js` — mesmas superfícies do item 1 | Idem |
| 5 | `allowRunningInsecureContent` | ✅ | `src/main.js` — janela de chamada (`sanitizeCallWindowOptions`, `src/seguranca-electron.js`) | Padrão do Electron já é `false`; agora também é fixado explicitamente nas janelas de chamada. Nas demais superfícies nunca é ligado (omissão = seguro) |
| 6 | `experimentalFeatures` | ✅ | `src/main.js` — janela de chamada (`sanitizeCallWindowOptions`) | Padrão já é `false`; agora fixado explicitamente nas janelas de chamada. Nunca é ligado em nenhuma superfície |
| 7 | CSP nas páginas locais | ✅ | `src/index.html:6`, `src/reminder-floater.html:6` | Meta tag: `default-src 'self'` etc. Testes de regressão em `tests/csp.test.js` e `tests/csp-regression.test.js` |
| 8 | CSP via `webRequest` nas views do WhatsApp | 🟡 | `src/seguranca-electron.js` (`buildWhatsAppResponseHeaders`) + `src/main.js` (`configureWhatsAppResponseHeaders`, flag `WA_RESPONSE_HEADERS_ENABLED = false`) | **Implementado com flag, desligado por padrão.** Motivo: o WA exige `unsafe-inline`/`unsafe-eval` e carrega recursos de vários hosts (`whatsapp.net`, `fbcdn.net`, `gstatic`); uma CSP aplicada sem teste de regressão pode quebrar login e mídia. O construtor de headers é testado (`tests/seguranca-electron.test.js`) e nunca sobrescreve uma CSP própria do WhatsApp; só ligar após teste manual de login/envio/recebimento de mídia |
| 9 | Permissões por sessão/conta | ✅ | `src/main.js:configureSessionPermissions` + `mediaPermissionAllowed` | Só aceita a origem `https://web.whatsapp.com` e só libera microfone/câmera conforme a configuração da conta |
| 10 | Navegação travada | ✅ | `src/main.js:allowedNavigation`, `will-navigate`, `setWindowOpenHandler` | Só `https://web.whatsapp.com` e `chrome-extension:` de extensões instaladas na conta; o resto vai para o navegador externo via `openExternalUrl` (só `http:`/`https:`) |
| 11 | Preload mínimo / IPC | ✅ | `src/preload.js` | Só expõe `window.panelApi` via `contextBridge` (canais IPC nomeados); handlers sensíveis passam pelo gate de bloqueio `withLockGate` |
| 12 | Cofre local cifrado | ✅ | `src/main.js` (`safeStorage`) | `vault.bin` cifrado com `safeStorage` |
| 13 | Senha do app (scrypt + `timingSafeEqual`) | ✅ | `src/app-lock.js` | Hash scrypt + comparação em tempo constante; senha mínima de 8 caracteres |
| 14 | Lockout da senha do app | ✅ (corrigido nesta fase) | `src/app-lock.js` | **Antes:** só em memória — reiniciar o app zerava o bloqueio. **Agora:** tentativas e `lockedUntil` persistem no mesmo arquivo cifrado da senha (`app-lock.bin`, via `safeStorage`, escrita atômica `0o600`). O bloqueio sempre expira (máx. 5 min) e um bloqueio expirado zera o contador — nunca há travamento permanente. Testes em `tests/app-lock.test.js` |
| 15 | Revisão de permissões de extensões | ✅ (corrigido nesta fase) | `src/seguranca-electron.js` (`isExtensionManifestAllowed`) + `src/main.js` (`loadSavedExtensions`, `registerExtension`, `discoverBrowserExtensions`) | Antes de carregar/importar, o manifesto é lido e as permissões registradas em log (`extension_manifest_review`). A importação é **recusada** quando o manifesto pede permissões perigosas (`<all_urls>`, `*://*/*`, `webRequestBlocking`, `debugger`, `nativeMessaging`, `management`, `proxy`) ou quando o manifesto é inválido/não-MV3. Extensões já instaladas **não são removidas**: no carregamento salvo, a extensão bloqueada apenas não é carregada e o usuário é avisado (`extension-load-error`). A descoberta também expõe `permissions` e `blockedPermissions` por candidata |
| 16 | Feed de atualização confiável | ✅ (corrigido nesta fase) | `src/seguranca-electron.js` (`isTrustedUpdateFeedUrl`) + `src/main.js` (`readAppPreferences`, `updatePreferences`, `applyRestoredPreferences`, `getUpdater`) | Allowlist: `github.com` e `objects.githubusercontent.com`; só `https:`, sem credenciais na URL, sem query/fragment. URL não confiável é **rejeitada** na configuração (`untrusted_update_feed`), **descartada** ao carregar preferências salvas e **não aplicada** na restauração de backup; `getUpdater` revalida antes de criar o `NsisUpdater` e registra erro sem alterar o feed. Hoje não há feed padrão (vazio) nem domínio próprio configurado — se o projeto publicar o feed num domínio próprio, adicione-o à allowlist em `src/seguranca-electron.js` |
| 17 | Janela de chamada (`window.open`) | ✅ (corrigido nesta fase) | `src/main.js:createWhatsAppCallWindow` + `src/seguranca-electron.js` (`sanitizeCallWindowOptions`) | As opções vindas do `window.open` passam por `sanitizeCallWindowOptions`, que volta a fixar `contextIsolation`, `nodeIntegration`, `sandbox`, `webSecurity`, `allowRunningInsecureContent` e `experimentalFeatures` depois de aplicar as opções recebidas (defesa em profundidade, além do `overrideBrowserWindowOptions` que já fixava `webPreferences` seguras). Demais opções (tamanho, título, `webContents`) passam intactas |
| 18 | Backup cifrado (AES-256-GCM + scrypt) | ✅ | `src/backup-worker.js`, `src/backup-format.js` | Envelope v2, escrita atômica `0o600`, snapshot pré-restauração |
| 19 | scrypt do backup (N=16384) | 🟡 | `src/backup-worker.js` | **Decisão desta fase: manter N=16384 por enquanto.** Medição em 2026-12-10 (neste ambiente): N=16384 ≈ 69 ms, N=32768 ≈ 130 ms, N=65536 ≈ 270 ms por derivação — subir para 32768 é barato e **viável**, mas exige tocar `src/backup-worker.js` e o formato do envelope (`kdf: 'scrypt-16384'`) com compatibilidade de leitura dos backups antigos, o que está fora dos arquivos desta tarefa. Registrado como follow-up: subir para N=32768 com aceitação dos dois `kdf` na leitura |
| 20 | ZIP de extensões seguro | ✅ | `src/safe-zip.js` | Proteção contra path traversal e symlinks; sem `extract-zip` |
| 21 | Proxy por sessão | 🔴 | — | Não existe (`session.setProxy` ausente). Fica para a Fase 2, com o aviso do roadmap: rotação de proxy pode levar o WhatsApp a desconfiar das sessões |

## O que foi corrigido nesta fase (resumo)

1. **Extensões** — revisão de manifesto com log de permissões + bloqueio de permissões perigosas na importação e no carregamento salvo (sem remover nada do usuário sem aviso).
2. **Feed de atualização** — allowlist de hosts confiáveis + validação `https:` em todos os pontos de entrada (configuração, carga de preferências, restauração de backup e criação do updater).
3. **Janela de chamada** — `webPreferences` seguras fixadas explicitamente após aplicar as opções do `window.open`.
4. **CSP via `webRequest`** — mecanismo implementado e testado, com flag desligada por padrão (risco real de quebrar o WA; ver item 8).
5. **scrypt do backup** — medido; aumento para N=32768 viável, mas fora dos arquivos desta fase (ver item 19).
6. **Lockout da senha do app** — persistido cifrado em disco; reiniciar não zera mais o bloqueio.
7. **Este documento** — checklist auditado.

## O que ficou registrado como inviável / fora desta fase

- **CSP restritiva aplicada por padrão nas views do WA** — inviável sem teste de regressão: o WhatsApp Web depende de `unsafe-inline`/`unsafe-eval` e de múltiplos hosts. O mecanismo existe, desligado por flag.
- **Aumento do scrypt do backup para N=32768** — viável tecnicamente, mas exige mudança de formato do envelope e compatibilidade com backups antigos; fora dos arquivos desta tarefa.
- **Proxy por sessão** — Fase 2 (item 16 do roadmap), com teste isolado antes de generalizar.

## Testes

- `tests/seguranca-electron.test.js` — 10 testes: feed confiável (aceitos/recusados, host extra), manifesto de extensão (permitido, inválido/MV2/incompleto, cada permissão bloqueada, `host_permissions`), `sanitizeCallWindowOptions` (fixa `webPreferences` perigosas, cria as seguras quando ausentes) e `buildWhatsAppResponseHeaders` (adiciona CSP/headers sem sobrescrever os existentes).
- `tests/app-lock.test.js` — 3 testes novos: bloqueio sobrevive a reinício, contador parcial sobrevive e bloqueio expirado zera o contador, remover a senha remove o bloqueio.
