# Backup — Formato v2 (Fase 4)

Branch `fix/auditoria-estabilizacao-v02214`. Resolve A-04, A-05, M-02 e M-03
do diagnóstico (`docs/auditoria-diagnostico.md`). Nenhum dado real de
cliente é usado nos testes (só fictícios).

## O que mudou

| Item | Antes (v1) | Depois (v2) |
|---|---|---|
| Sessões suspensas | `localStorage: {}`, `indexedDb: []` | Capturadas (ver abaixo) |
| IndexedDB | Só `{name, version}`; nunca restaurado | Conteúdo real (stores/registros, com cotas); restaurado best-effort |
| Contas | Só `id/label/createdAt`; novas perdiam `extensions`/`mediaSettings`/`tags` | Registro completo; extensões como metadados `{id, name}` (sem caminho) |
| `contacts`/`campaigns`/`webhookUrl` | No cofre, fora do backup | Exportados e restaurados |
| Links Rápidos, regras, atalhos, `dashboardHidden`, presets, preferências, layout | Fora do backup | No backup |
| Restauração | Destrutiva, sem volta | Snapshot prévio cifrado + desfazer; atômica no núcleo |
| Cookies | Qualquer domínio do arquivo | Allowlist `whatsapp.com` / `*.whatsapp.com` |

## Criptografia (inalterada)

Envelope `painel-multisessao-backup-encrypted`, AES-256-GCM + scrypt
N=16384, teto de 5 MB cifrado, senha de 12–128 caracteres, escrita
atômica com `0o600`. O `encrypt` carimba `version: 2`; o `decrypt`
aceita envelopes **v1 e v2** (mesmo formato/kdf/cifra). O dado v2 tem
`format: 'painel-multisessao-backup-data'`, `version: 2`; a restauração
aceita dados **v1 e v2** (`normalizeBackupData`, em
`src/backup-format.js`). O gate de bloqueio por senha
(`withLockGate`/`blockedWhileLocked`) continua em `backup:export`,
`backup:restore`, `backup:undo-restore` e `backup:snapshot-status`.

## Sessões suspensas e IndexedDB (A-05)

Não há API pública do Electron para ler `localStorage`/IndexedDB de
uma partição sem carregar a origem numa view. Decisão adotada:

- **View ativa:** despejo direto via `executeJavaScript` (localStorage +
  IndexedDB real: `getAllKeys`/`getAll` com limite de 500 registros por
  store, 100 KB por registro, 1 MB de IndexedDB por conta; o resto é
  contado em `skipped`/`truncated` e nunca quebra a exportação).
- **Sessão suspensa/sem view:** abre-se uma `WebContentsView` oculta e
  temporária com a partição da conta, carrega-se o WhatsApp Web,
  despeja-se e destrói-se a view. Só quando a conta tem cookies (login
  plausível); orçamento global de 120 s para todas as capturas; por
  conta, timeout de 20 s + 1 s de acomodação. **Efeito colateral
  conhecido:** a sessão aparece brevemente online e o celular pode
  exibir a notificação "WhatsApp Web está ativo no momento". O diálogo
  de exportação avisa. Sem cookies, a captura é pulada
  (`capture: 'no-cookies'`). O campo `capture` por conta registra
  `active` / `suspended` / `no-cookies` / `failed` / `skipped-budget`.
- **Restauração do IndexedDB:** aplica os registros somente nos stores
  que já existem no banco atual (não cria bancos/stores — isso exigiria
  bump de versão no meio de uma sessão ao vivo). É best-effort, por
  registro, com contagem de aplicados/ignorados. Sem view aberta, o
  snapshot fica pendente e é aplicado no `did-finish-load` da próxima
  abertura da sessão. Se o login não voltar, o QR Code continua sendo
  o caminho — cookies + localStorage seguem como via principal.

Alternativa descartada: ler os arquivos LevelDB da partição direto do
disco — formato interno do Chromium, frágil e sujeito a travar com a
partição em uso.

## Restauração atômica, snapshot e desfazer (A-04)

Ordem em `backup:restore` / `applyNormalizedBackup` (`src/main.js`):

1. Decifra; `normalizeBackupData` valida formato, versão (1 ou 2) e
   limpa **todas** as seções; `mergeBackupAccounts` valida o limite de
   32 perfis. Qualquer falha aqui retorna antes de qualquer escrita.
2. Grava o snapshot do estado atual (`restore-snapshot.json`, em
   `userData`, cifrado com a **mesma** frase secreta, `0o600`,
   temp+rename). Se falhar, a restauração é abortada
   (`snapshot_failed`) e nada muda.
3. Aplica o núcleo — cofre (`writeVaultFromExplicitRestore`), contas
   (escrita síncrona e atômica via `writeAccountsNow`, para ter sinal
   de sucesso/falha), preferências (`applyRestoredPreferences`) e
   layout. Se uma etapa falhar, o estado anterior (cofre, contas,
   preferências, layout, guardados em memória) é revertido e o retorno
   traz `rolledBack: true/false`.
4. Cookies e armazenamento da sessão são aplicados **depois** do núcleo,
   best-effort, com contagens (`cookiesRestored`, `cookiesRejected`,
   `storage: {localApplied, localSkipped, idbApplied, idbSkipped,
   queued}`). Uma falha aqui não corrompe os dados.

`backup:undo-restore` (frase secreta) aplica o snapshot e o **consome**
(apaga o arquivo — desfazer de uso único; para voltar ao estado
pós-restauração, basta restaurar o arquivo de backup de novo).
`backup:snapshot-status` informa se há snapshot e quando foi criado.
Seções ausentes no arquivo decifrado significam "preservar o estado
atual" (`null`), nunca "apagar" — isso vale para backups v1, que não
têm as seções novas.

## Dados fora do backup antes (M-02)

- Links Rápidos/grupos, regras de automação (`local-automation-rules`),
  atalhos (`panel-shortcuts`), `dashboard-hidden` e presets de layout
  (`layout-presets`) vivem no `localStorage` do renderer: o renderer os
  envia no payload de exportação e os aplica do resultado da
  restauração (`backupPayload()` / `applyBackupResult()`, em
  `src/renderer.js`; `setRules` em `src/operations.js`,
  `getShortcuts`/`setShortcuts` em `src/productivity.js`).
- `preferences.json` e `layout.json` vivem no main e entram no backup
  direto dele. `startWithWindows=true` de um backup só é aplicado se a
  máquina for Windows instalado; senão, mantém-se o valor atual.
- Contas restauradas como **novas** passam a nascer com `tags`,
  `hiddenInSidebar`, `mediaSettings`, `messageStats` e `extensions`
  (metadados). Contas **existentes** mantêm `connected` (estado ao
  vivo) e demais campos não cobertos pelo formato. Os **arquivos** das
  extensões continuam fora do backup (estão em
  `userData/extensions/<id>`); numa máquina diferente, os registros de
  extensão voltam como metadados, sem recarregar arquivos inexistentes.

## Cookies (M-03)

`isAllowedBackupCookieDomain` / `cleanCookieGroups` (em
`src/backup-format.js`): aceita `whatsapp.com` e `*.whatsapp.com`
(após remover o ponto inicial, case-insensitive). `whatsapp.com.evil.com`
e `evilwhatsapp.com` são rejeitados. Rejeitados são contados em
`cookiesRejected` e mostrados no toast de restauração.

## Arquivos

- `src/backup-format.js` — formato v2 puro (sem Electron): constantes,
  limpadores, allowlist, merge de contas, `normalizeBackupData`.
  Os limpadores do cofre (`cleanBackup*`) foram movidos de `main.js`
  para cá sem mudar as regras.
- `src/backup-worker.js` — envelope v2 / leitura v1+v2.
- `src/main.js` — `buildBackupDataV2`, `exportWhatsAppStorageSnapshots`
  (+ `captureSuspendedSessionStorage`), `restoreWhatsAppSessionCookies`,
  `restoreWhatsAppStorageSnapshots` (+ `applySessionStorageSnapshot`),
  `applyNormalizedBackup`, `saveRestoreSnapshot`, `writeAccountsNow`,
  `applyRestoredPreferences`, handlers `backup:export/restore/
  undo-restore/snapshot-status`.
- `src/preload.js` — `backup.restore(passphrase, payload)`,
  `backup.undoRestore(passphrase)`, `backup.snapshotStatus()`.
- `src/renderer.js` — textos da seção de backup, `backupPayload()`,
  `applyBackupResult()`, ações `backup-undo` / `backup-undo-confirm`.
- `src/operations.js`, `src/productivity.js` — `setRules`,
  `getShortcuts`/`setShortcuts`.
- Testes: `tests/backup-format.test.js` (8), `tests/backup-worker-v2.test.js`
  (3), `tests/backup-restore-plan.test.js` (4). O plano de restauração
  (normalize + merge + cookies) é puro e testado sem Electron; a
  aplicação no main e a captura de sessão suspensa exigem o app e
  devem ser verificadas manualmente no Windows (exportar com sessões
  ativas e suspensas, restaurar v1 e v2, desfazer, senha errada).

## Pendências conhecidas

- `vault:load` continua sem expor `contacts`/`campaigns`/`webhookUrl`
  ao renderer (B-08): eles agora entram no backup, mas seguem sem
  exibição/edição na interface — fora do escopo desta fase.
- A captura de sessões suspensas não foi exercitada aqui (sem Electron
  com display neste ambiente): validar no Windows antes da release.
- O snapshot de desfazer é de uso único e vive em `userData` cifrado
  com a frase da restauração — se a frase for esquecida, o desfazer
  fica indisponível (mesma regra do backup).
