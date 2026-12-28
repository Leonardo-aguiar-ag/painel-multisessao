# Integração da Fase 1 (núcleo) — ganchos em `src/main.js`

> **Escopo deste documento:** especificação EXATA do que a onda de
> integração deve aplicar em `src/main.js` para ligar o trabalho de núcleo
> da Fase 1 (itens 11 e 12 do roadmap). Nada aqui foi aplicado ainda: o
> núcleo (`src/session-health.js`, `src/logger.js`, `src/backup-worker.js`,
> `src/backup-format.js`) já exporta tudo o que os ganchos precisam, e
> `src/main.js` **não foi tocado** nesta entrega.
>
> **Base:** branch `feat/roadmap-fase1`, v0.22.26. As âncoras de linha são
> aproximadas (o arquivo muda); a âncora de função/trecho é a referência
> estável. Antes de aplicar cada gancho, confirmar a âncora no arquivo
> atual com `grep -n`.

## 1. O que o núcleo já entrega (não reimplementar)

| Recurso | Origem | Uso |
|---|---|---|
| `WA_HEALTH_SELECTORS_FALLBACK` + `WA_HEALTH_FALLBACK_TEXT_MARKERS` | `src/session-health.js` | Segundo conjunto de seletores, tentado pelo script só quando o principal não casa |
| `decideSelectorHealth(matches)` | `src/session-health.js` | Classifica em `ok` / `degraded` / `no-match` / `qr`; devolve `selectorMismatch: true` só no `no-match` |
| `recordSelectorCheck(group, selector, matched)`, `getSelectorFailureCounts()`, `resetSelectorFailureCounts()` | `src/session-health.js` | Contador de falhas por grupo/seletor (só memória do processo) |
| `logger.logError(event, error, context)` + `LOG_SCOPES` (`main`, `session-health`, `backup`, `updater`) | `src/logger.js` | Log de erro com mensagem/pilha truncadas e campos sensíveis redigidos (`[redacted]`) |
| `hasSessionCookies` por conta em `whatsappSessionCookies[]` + `getSessionCookieStatus(groups)` | `src/backup-format.js` | Integridade da sessão no backup: `false` = provável novo QR no restore |
| Validação pré-cifragem no worker (`invalid_backup_data` / `invalid_passphrase`) | `src/backup-worker.js` | Rejeita dado sem estrutura mínima antes de derivar a chave |

## 2. Gancho A — sinal `selectorMismatch` no health check

**Âncora:** `inspectWhatsAppStatus(accountId, view)` — `src/main.js`, por
volta das linhas 525–567. Hoje o trecho é:

```js
const detected = await view.webContents.executeJavaScript(buildWhatsAppHealthCheckScript());
// ...
const healthState = decideWhatsAppHealth(detected);
if (healthState === 'qr') publishSessionStatus(accountId, 'qr', 'QR disponível; escaneie com o WhatsApp do celular', true);
else if (healthState === 'connected') publishSessionStatus(accountId, 'connected', 'Lista de conversas visível nesta sessão');
else {
  logger.warn('session_health_no_match', { accountId, matched: { qr: ..., chatList: ..., received: ..., sent: ... } });
  publishSessionStatus(accountId, 'ready', 'WhatsApp Web carregado; confira se há QR ou se o login já está ativo');
}
```

**Mudança (aplicar no `else`, sem tocar nos ramos `qr` e `connected`):**

1. Importar no topo (junto ao `require('./session-health')` existente,
   `src/main.js:15`): `decideSelectorHealth`.
2. No `else`, antes do `logger.warn` atual, classificar:
   ```js
   const selectorHealth = decideSelectorHealth(detected);
   ```
   (`detected` já traz `chatList`, `fallbackMatched`,
   `fallbackTextMatched`, `qr` e `selectorMismatch` do script gerado —
   não é preciso remontar o objeto.)
3. Manter o `logger.warn('session_health_no_match', …)` existente, mas
   estender os campos com o que foi tentado:
   ```js
   logger.warn('session_health_no_match', {
     accountId,
     matched: { qr: Boolean(detected?.qr), chatList: Boolean(detected?.chatList), received: ..., sent: ... },
     selectorHealth: selectorHealth.status,                 // 'degraded' | 'no-match'
     fallbackMatched: selectorHealth.fallbackMatched,       // ex.: ['appShell'] ou ['text']
     attempted: selectorHealth.attempted                    // todos os grupos tentados
   });
   ```
4. Quando `selectorHealth.selectorMismatch === true` (nenhum seletor
   casou e não há QR), avisar o usuário na UI — não só no log:
   ```js
   publishSessionStatus(accountId, 'ready',
     'O WhatsApp Web mudou e não foi reconhecido; confira se há QR ou atualize o painel', true);
   ```
   O quarto argumento (`notifyUser = true`, ver `publishSessionStatus`,
   `src/main.js:481`) é o que faz o aviso chegar ao usuário; sem ele o
   estado fica só na lista de sessões. **Não** mudar o estado publicado
   (`ready`) nem o polling de 7 s (`SESSION_HEALTH_INTERVAL_MS`,
   `src/main.js:49`) e **não** reintroduzir reload automático — a
   recuperação do painel preto continua desligada
   (`BLACK_PANE_AUTO_RELOAD_ENABLED = false`, `src/main.js:62`).
5. Quando `selectorHealth.status === 'degraded'` (só o fallback casou),
   publicar `ready` com o texto atual e registrar um aviso distinto, para
   o degradado não se confundir com o sem-match:
   ```js
   logger.warn('session_health_selector_degraded', { accountId, fallbackMatched: selectorHealth.fallbackMatched });
   ```

**Verificação:** com o WhatsApp Web normal, nada muda (principal casa,
`status: 'ok'`, nenhum log novo). O `no-match` só aparece quando nem o
principal nem o alternativo casam e não há QR.

## 3. Gancho B — contador de falhas de seletores

**Âncora:** o mesmo `inspectWhatsAppStatus` (`src/main.js:525–567`) e o
laboratório de observabilidade (`app:metrics`, `src/main.js:1921–1926`;
`accounts:metrics`, `src/main.js:1962`).

**Mudança:**

1. Importar no topo (`src/main.js:15`): `recordSelectorCheck`,
   `getSelectorFailureCounts`.
2. Em `inspectWhatsAppStatus`, logo após o `executeJavaScript` (depois
   da linha ~528), registrar a verificação por grupo do conjunto
   principal — o que o script devolve (`chatList` booleano) diz se o
   grupo `chatList` casou; os demais grupos (`messageIn`, `messageOut`,
   `cellFrame`) são medidos pelo que o script contou:
   ```js
   recordSelectorCheck('chatList', 'primary', Boolean(detected?.chatList));
   recordSelectorCheck('messageIn', 'primary', Number(detected?.messageStats?.received) > 0);
   recordSelectorCheck('messageOut', 'primary', Number(detected?.messageStats?.sent) > 0);
   ```
   Usar o rótulo `'primary'` como seletor quando a medição é por grupo
   (o contador aceita qualquer rótulo; o detalhe por seletor individual
   fica para uma evolução que exponha os casamentos por seletor no
   script). **Não** registrar falha quando `detected` é nulo por erro de
   execução — o `catch` do health check (`src/main.js:563–566`) já cobre
   esse caso com `session_health_check_failed`.
3. Expor os contadores no laboratório de observabilidade, junto ao
   `responseTimeMs` que já existe em `app:metrics` (`src/main.js:1924`):
   ```js
   selectorFailures: getSelectorFailureCounts()
   ```
   Formato devolvido: `{ byGroup: { chatList: { checks, failures,
   failureRate } }, bySelector: { 'chatList:primary': n } }`. Não criar
   novo canal IPC para isso — reutilizar `app:metrics`.
4. O contador é só memória do processo (zera ao reiniciar o app) e não
   deve ser persistido em `accounts.json` nem no cofre.

## 4. Gancho C — `hasSessionCookies` no restore (aviso de novo QR)

**Âncoras:**

- Exportação: `buildBackupDataV2` (`src/main.js:2249–2265`) e
  `exportWhatsAppSessionCookies` (`src/main.js:1611–1620`). **Nenhuma
  mudança aqui** — o campo já nasce em `cleanCookieGroups`
  (`src/backup-format.js`) e viaja no backup sem intervenção.
- Restore: `backup:restore` (`src/main.js:2383–2410`, diálogo de
  confirmação) e `applyNormalizedBackup` (`src/main.js:2330–2380`,
  retorno com `cookiesRestored`/`cookiesRejected`, linhas ~2377–2378).
- Importar no topo (junto ao `require('./backup-format')` existente,
  `src/main.js:14`): `getSessionCookieStatus`.

**Mudança:**

1. Em `backup:restore`, depois de `normalizeBackupData(backup)`
   (linha ~2400), calcular o status da sessão por conta:
   ```js
   const sessionCookieStatus = getSessionCookieStatus(normalized.whatsappSessionCookies);
   const accountsWithoutSession = sessionCookieStatus.filter((entry) => !entry.hasSessionCookies);
   ```
2. No diálogo de confirmação (`dialog.showMessageBox`, ~linha 2403),
   estender o `detail` quando houver contas sem sessão capturada — sem
   mudar o texto quando todas têm cookies:
   ```js
   detail: `... (texto atual) ...` +
     (accountsWithoutSession.length
       ? ` Atenção: ${accountsWithoutSession.length} perfil(is) não tinha cookies de sessão no backup e provavelmente pedirá novo QR Code após a restauração: ${accountsWithoutSession.map((entry) => labelDaConta(entry.accountId)).join(', ')}.`
       : '')
   ```
   O rótulo da conta vem de `readAccounts().find((item) => item.id ===
   entry.accountId)?.label` — nunca exibir o UUID cru ao usuário.
3. Em `applyNormalizedBackup`, incluir o status no retorno (junto a
   `cookiesRestored`/`cookiesRejected`, ~linha 2377):
   ```js
   sessionCookieStatus: getSessionCookieStatus(normalized.whatsappSessionCookies)
   ```
   para o renderer (`src/renderer.js`, diálogo de restore) poder mostrar
   o aviso também **após** a restauração, por conta, e não só antes.
4. **Não** bloquear a restauração quando `hasSessionCookies === false`:
   o campo é um aviso, não uma validação — o backup pode ser legítimo
   (conta suspensa sem cookies, sessão expirada na origem) e a falta de
   cookies nunca deve impedir o restore dos demais dados. O usuário
   pareia novamente com QR Code, como já diz o `detail` atual do
   diálogo.
5. O campo `hasSessionCookies: false` também vale para backups v1
   antigos (sem o campo): `getSessionCookieStatus` trata grupo sem
   cookies como `false`, então backups legados passam a avisar
   corretamente sem migração de formato.

## 5. Gancho D — `logError` e escopos (troca mecânica, sem mudar texto)

**Âncora:** `src/main.js:20` — `const logger = createLogger('main', …)`.
Manter o logger `'main'` como está (o escopo `'main'` continua válido e
padronizado, ver `LOG_SCOPES` em `src/logger.js`).

**Mudança (opcional, mas recomendada na mesma onda):**

1. Nos `catch` do processo principal que hoje fazem
   `logger.warn('session_health_check_failed', { accountId, error:
   error?.message })` (`src/main.js:564`) e equivalentes de backup, trocar
   por `logger.logError('session_health_check_failed', error, {
   accountId })` — o helper trunca a mensagem, corta a pilha e redige
   campos sensíveis. **Não** mudar o nome do evento nem o nível
   (`error` em vez de `warn` é aceitável aqui porque o helper só existe
   no nível `error`; se a intenção for manter `warn`, manter o
   `logger.warn` atual).
2. Se a onda criar loggers novos (ex.: um logger dedicado ao backup em
   `backup:export`/`backup:restore`), usar os escopos padronizados
   `'backup'`, `'session-health'` ou `'updater'` — nunca inventar outro
   nome de escopo (`normalizeLogScope` em `src/logger.js` converte
   qualquer outro para `'main'`).
3. Nunca passar frase secreta, senha, token ou valor de cookie como
   campo de log: o `sanitizeLogContext` redige essas chaves, mas a regra
   continua sendo não logar o valor — a redação é rede de segurança, não
   permissão.

## 6. O que NÃO fazer nesta integração

- Não editar a lógica de recuperação do painel preto (`src/main.js:833–
  875`, `decideBlankPaneAction`, `BLACK_PANE_AUTO_RELOAD_ENABLED`):
  o `selectorMismatch` é aviso ao usuário, não gatilho de reload.
- Não mudar `decideWhatsAppHealth` nem os estados publicados (`qr` /
  `connected` / `ready` / `error`): o novo sinal é adicional.
- Não persistir o contador de falhas nem o `hasSessionCookies` fora do
  backup — o primeiro é memória do processo, o segundo já vive no
  arquivo de backup.
- Não tocar em `src/renderer.js` além do estritamente necessário para
  exibir o aviso do gancho C (o texto do diálogo de restore é montado no
  main; o renderer só lê o `sessionCookieStatus` do retorno).
- Não alterar `WA_HEALTH_SELECTORS` nem os seletores do conjunto
  alternativo sem atualizar os testes em `tests/session-health.test.js`
  (o teste "main.js não duplica seletores" verifica que o main não contém
  os literais do conjunto principal).

## 7. Checklist de verificação da onda de integração

- [ ] `npm run check` OK; `npm test` sem falhas.
- [ ] WhatsApp Web normal: nenhum log novo, estados iguais aos de antes.
- [ ] Simular DOM sem `chatList` e sem QR (ex.: página em branco):
  `session_health_no_match` com `selectorHealth: 'no-match'` e aviso
  na UI via `publishSessionStatus(..., true)`.
- [ ] `app:metrics` devolve `selectorFailures` com `byGroup`/`bySelector`.
- [ ] Restore de backup sem cookies numa conta: diálogo avisa o novo QR
  provável com o rótulo da conta (não o UUID); restore com cookies não
  mostra o aviso.
- [ ] Restore de backup v1 (sem `hasSessionCookies`): aviso aparece
  corretamente, sem erro.
- [ ] `backup:export` com dado inválido (não reproduzível pela UI
  normal) é rejeitado pelo worker com `invalid_backup_data`.


---

## 8. Integração da Fase 1 (interface/renderer) — ganchos em `src/main.js`

> **Escopo desta seção:** especificação EXATA do que a onda de
> integração deve aplicar em `src/main.js`, `src/preload.js` e
> `src/backup-format.js` para ligar o trabalho de INTERFACE/RENDERER da
> Fase 1 (itens 3, 10-parte, 11-parte e 12-parte do roadmap). Nada aqui
> foi aplicado ainda: o renderer **já envia** os valores novos pelos
> canais existentes e **já lê** os campos novos quando o main os devolve.
> Até a integração, cada valor tem um espelho local em `localStorage`
> marcado com `TODO (Fase 1 — integração)` em `src/renderer.js` — remover
> os espelhos depois que o main passar a persistir.

### 8.1 Preferências novas (`app:preferences:update` / `app:preferences:load`)

O renderer já inclui as três chaves no patch enviado a
`app:preferences:update` (canal existente, sem mudança no preload) e já
as exibe na tela de Configurações. Hoje o main as ignora silenciosamente.

#### 8.1.1 `groupNotifications` (boolean, padrão `false`)

- **Onde:** `readAppPreferences()` (`src/main.js`, perto da linha 116) —
  ler `Boolean(value.groupNotifications)`; `appPreferences` inicial
  (linha 109) — incluir `groupNotifications: false`.
- **Onde:** `updatePreferences(patch)` (linha 280) — aceitar a chave
  (incluir no mesmo laço dos booleanos `closeToTray`, `preventSleep`,
  `autoSuspendInactive`, `restoreSessionsOnLaunch`).
- **Onde:** `applyRestoredPreferences(prefs)` (linha 304) — mesma regra.
- **Onde:** `cleanAppPreferences()` (`src/backup-format.js:312`) — incluir
  a chave no laço de booleanos, para o backup levar e restaurar a
  preferência.
- **Comportamento (main):** quando `true`, as notificações de novas
  mensagens de uma mesma conta devem ser agrupadas em um único resumo
  ("N mensagens de M conversas") em vez de uma notificação por mensagem.
  A dedução de fingerprints existente (`src/main.js:537-548`) é a base;
  a lógica de agrupamento em si é da onda de integração.

#### 8.1.2 `hibernateAfterMinutes` (inteiro 0–1440, padrão `0` = desligado)

- **Onde:** `readAppPreferences()` — ler com o mesmo padrão de
  `autoSuspendAfterMinutes` (clamp 0–1440, inteiro).
- **Onde:** `updatePreferences(patch)` — validar como
  `autoSuspendAfterMinutes` e rejeitar fora do intervalo com
  `{ ok: false, reason: 'invalid_hibernate_timeout' }` (o renderer já
  trata esse `reason` no toast de `save-preferences`).
- **Onde:** `applyRestoredPreferences(prefs)` e `cleanAppPreferences()` —
  mesma regra de clamp 0–1440.
- **Comportamento (main):** limiar de inatividade, em minutos, a partir do
  qual a sessão é hibernada (ver 8.1.3). Não confundir com
  `autoSuspendAfterMinutes`, que continua comandando a suspensão automática
  atual (ocultar a view). Se os dois estiverem ativos, vale o menor
  limiar; a decisão final é da integração.

#### 8.1.3 `hibernateDestroy` (boolean, padrão `false`)

- **Onde:** mesmos quatro pontos de 8.1.1 (`readAppPreferences`,
  `updatePreferences`, `applyRestoredPreferences`,
  `cleanAppPreferences`).
- **Comportamento (main):** quando `true` e uma sessão atinge
  `hibernateAfterMinutes` sem interação, destruir o processo da view
  (`view.webContents.destroy()`, como já faz `suspendWhatsAppView`,
  `src/main.js:1003-1025`), preservando cookies e dados locais na
  partição; a sessão volta a abrir sob demanda (`openWhatsAppView`).
  Quando `false`, a suspensão automática mantém o comportamento atual
  (ocultar sem destruir o processo). A lógica de níveis (suspenso recente
  → restaurar rápido; hibernado → recarregar) é da onda de integração.

### 8.2 Silêncio por conta — campo `notificationsSilent`

O renderer já envia o campo em `accounts:update-profile` (canal existente,
sem mudança no preload) e já o exibe no cartão de cada conta
("Silenciar notificações desta conta"). Hoje o main o ignora.

#### 8.2.1 Aceitar o campo em `accounts:update-profile` (`src/main.js:1987`)

```js
account.notificationsSilent = Boolean(profile.notificationsSilent);
```

Colocar junto às demais atribuições do handler (`label`, `tags`,
`hiddenInSidebar`), antes de `writeAccounts(accounts)`. O handler já
devolve `{ ok: true, account, accounts }`; com o campo persistido, o
renderer passa a lê-lo de `accounts:list()` sem precisar do espelho local.

#### 8.2.2 Preservar o campo no backup (`src/backup-format.js`)

- `cleanBackupAccount(record)` (linha 232): incluir
  `notificationsSilent: Boolean(record.notificationsSilent)` no objeto
  devolvido.
- `mergeBackupAccounts()` (linha 253): na mescla de conta existente,
  incluir `match.notificationsSilent = clean.notificationsSilent;`
  (ao lado de `match.hiddenInSidebar = clean.hiddenInSidebar;`).

#### 8.2.3 Comportamento (main)

Quando `account.notificationsSilent === true`, o processo principal não
deve emitir notificação de SO nem som para mensagens novas dessa conta.
O silêncio é só de notificações: não afeta o áudio da sessão
(`audioOutputEnabled`) nem o recebimento das mensagens. O contador de não
lidas na interface continua (decisão da integração se ele também some).

### 8.3 Sair do aplicativo a partir do modal de termos — IPC `app:quit`

O modal de disclaimer (primeiro uso) tem o botão "Sair do aplicativo".
Não existe hoje nenhum canal de encerramento no preload; o renderer chama
`window.panelApi?.app?.quit?.()` quando existir, com fallback para
`window.close()` — que, com "Fechar para a bandeja" ativo, apenas oculta
a janela (`src/main.js:1958`), sem encerrar o app.

#### 8.3.1 Novo canal no main (`src/main.js`, junto aos demais `ipcMain.handle`)

```js
ipcMain.handle('app:quit', () => { app.quit(); return { ok: true }; });
```

Sem payload. Não precisa de gate de bloqueio: o modal só aparece com o
app desbloqueado e o aceite ainda não registrado.

#### 8.3.2 Expor no preload (`src/preload.js`, junto a `status`/`preferences`)

```js
app: { quit: () => ipcRenderer.invoke('app:quit') },
```

Depois disso, remover o fallback `window.close()` de `quitApp()` em
`src/renderer.js` (manter a chamada a `window.panelApi.app.quit()`).

### 8.4 Checklist de verificação da integração (interface)

- [ ] `npm run check` OK; `npm test` sem falhas.
- [ ] Marcar "Agrupar notificações por conta", recarregar o app: o
  interruptor continua marcado (valor vindo do main, sem o espelho).
- [ ] Marcar "Hibernar (destruir o processo)" + 30 minutos, recarregar:
  valores persistem; sessão inativa por 30 min é destruída e reabre.
- [ ] Silenciar uma conta, recarregar: o interruptor continua marcado e
  mensagens novas dela não notificam; as demais continuam notificando.
- [ ] Restaurar um backup feito antes da integração: as contas ganham
  `notificationsSilent: false` (padrão) sem erro.
- [ ] No primeiro uso (localStorage limpo): o modal de termos aparece;
  "Sair do aplicativo" encerra o processo (não só oculta na bandeja).
- [ ] Remover os espelhos locais marcados com `TODO (Fase 1 — integração)`
  em `src/renderer.js`: `notifications-silent:<id>`,
  `pref-group-notifications`, `pref-hibernate-after-minutes`,
  `pref-hibernate-destroy`.

---

## 9. Resultado da integração (Fase 1 fechada — 0.23.0, 2026-12-10)

Onda de integração aplicada na branch `feat/roadmap-fase1` sobre a base
v0.22.26, cobrindo o trabalho dos três agentes (segurança, atalhos e
interface/renderer + núcleo) + os ganchos deste documento. Um único commit
`feat(roadmap): Fase 1 — segurança, atalhos, notificações, hibernação,
backup, disclaimer, self-healing e soft reload (0.23.0)`.
Validação final: `npm run check` OK; `npm test` — **191/191 passando**
(166 da base + 25 novos: 7 de agrupamento, 9 de política de hibernação,
9 de integração). Nenhum teste existente foi editado.

### Aplicado, por item

1. **Preferências** — `groupNotifications`, `hibernateAfterMinutes`
   (clamp 0–1440; `invalid_hibernate_timeout` fora do intervalo) e
   `hibernateDestroy` aceitos em `readAppPreferences`,
   `updatePreferences` e `applyRestoredPreferences`, e incluídos em
   `cleanAppPreferences`. Espelhos locais removidos do renderer
   (o valor agora vem do main via `app:preferences:load/update`).
2. **Conta silenciosa** — `accounts:update-profile` aceita
   `profile.notificationsSilent` (só quando o campo vem no patch — ver
   "Desvios" abaixo) e o campo viaja no backup
   (`cleanBackupAccount`/`mergeBackupAccounts`). Conta silenciada não
   emite notificação de SO de mensagem nova (nem pelo health check nem
   pelo título da página); contador de não lidas, badge e central de
   notificações continuam. Espelho local removido.
3. **Notificações agrupadas** — novo módulo puro
   `src/notification-grouping.js` (`groupUnreadChats`,
   `formatGroupedNotification`, debounce de 2,5 s). Com
   `groupNotifications` ativo, as mensagens novas de uma conta viram um
   único resumo ("3 novas mensagens na conta Vendas" / "5 novas mensagens
   em 2 conversas"), na central de notificações e no SO; sem agrupamento,
   o comportamento atual (uma notificação por mensagem) fica inalterado.
   Com agrupamento ativo, a notificação por título de página é suprimida
   para não furar o resumo.
4. **Hibernação em níveis** — novo módulo puro `src/hibernate-policy.js`
   (`decideHibernateAction`, `describeSessionRestore`). Nível leve
   (`hideWhatsAppView`): só oculta a vista sem destruir o renderer — a
   sessão segue viva em segundo plano e reabre sem `loadURL`
   (restauração rápida, registrada em log como
   `whatsapp_session_fast_restored`); nível profundo: destrói o renderer,
   como a suspensão atual. Quando os dois limiares estão ativos, vale o
   menor — a sessão pode ocultar primeiro e ser destruída depois.
   A restauração rápida reusa o caminho já existente de
   `openWhatsAppView` (vista viva → sem `loadURL`); não foi preciso
   criar restauração por snapshot/cache.
5. **Soft reload** — `softReloadWhatsAppView` + IPC `accounts:soft-reload`
   + exposição no preload + botão "Recarregar (suave)" no cartão da
   conta. Repintura leve primeiro (reanexo + `invalidate()` + recaptura,
   reutilizando a técnica da recuperação por repintura); só recarrega
   com `loadURL(WA_URL)` se continuar preto. A decisão reusa a função
   pura existente `decideBlankPaneAction` (já testada) com
   `reloadAllowed: true` — o reload aqui é explícito, pedido pelo usuário.
6. **Self-healing** — Gancho A: `decideSelectorHealth` em
   `inspectWhatsAppStatus`, `session_health_no_match` estendido
   (`selectorHealth`, `fallbackMatched`, `attempted`) e aviso na UI com
   `notifyUser = true` quando `selectorMismatch`, log próprio
   `session_health_selector_degraded` no degradado, estado `ready` e
   polling de 7 s inalterados, sem reload. Gancho B: `recordSelectorCheck`
   por grupo do conjunto principal e `selectorFailures` em `app:metrics`.
   Gancho C: `getSessionCookieStatus` no diálogo de `backup:restore`
   (aviso com rótulo da conta, nunca UUID; o rótulo vem do próprio backup,
   com fallback para o painel) e no retorno de `applyNormalizedBackup`
   (`sessionCookieStatus`, exibido pelo renderer no aviso pós-restauração);
   nunca bloqueia o restore. Gancho D: o `catch` do health check usa
   `logger.logError('session_health_check_failed', error, { accountId })`.
7. **IPC `app:quit`** — sem payload, exposto em `src/preload.js` como
   `app: { quit }`; o fallback `window.close()` foi removido de `quitApp()`
   no renderer.
8. **`src/seguranca-electron.js` no `check`** — incluído, junto com os
   dois módulos puros novos (`notification-grouping.js`,
   `hibernate-policy.js`).
9. **Versão 0.23.0** — `package.json`, `package-lock.json` (dois pontos,
   mesmo padrão dos bumps 0.22.x) e entrada no `CHANGELOG.md` listando a
   Fase 1 e o que fica para as próximas fases.

### Desvios da especificação (decisões da integração)

- **8.2.1 (`notificationsSilent` incondicional):** a especificação manda
  `account.notificationsSilent = Boolean(profile.notificationsSilent);`
  sem guarda. O diálogo "Editar perfil" chama `updateProfile` sem o
  campo — o `Boolean(undefined)` apagaria o silêncio a cada edição de
  nome/etiquetas. Aplicado com guarda:
  `if (Object.hasOwn(profile, 'notificationsSilent')) …`. O fluxo do
  interruptor (que sempre envia o campo) não muda.
- **`app:quit` sem `forceQuit`:** a especificação manda só `app.quit()`.
  O `close` da janela principal só oculta na bandeja quando "Fechar para
  a bandeja" está ativo — sem `forceQuit = true` antes, o botão "Sair do
  aplicativo" não encerraria o processo e falharia o checklist da seção
  8.4. Aplicado com `forceQuit = true` (mesmo padrão do "Sair
  completamente" da bandeja).
- **Gancho C, rótulo da conta:** a especificação manda buscar o rótulo
  em `readAccounts()`, mas a conta do backup pode ainda não existir no
  painel. O rótulo vem primeiro de `normalized.accounts` (o próprio
  backup), com fallback para `readAccounts()` e para "Perfil sem nome".
- **Gancho D, escopo:** aplicado só ao `catch` do health check
  (`session_health_check_failed`); os demais `catch` de backup ficaram
  como estão (a troca era opcional no documento).
- **Restauração rápida por tempo:** a especificação 8.1.3 fala em
  "suspenso há pouco → restaurar rápido; hibernado há muito → recarregar".
  A implementação resolve isso pelos níveis: o nível leve mantém a vista
  viva (restauração rápida sempre possível) e o nível profundo destrói
  (recarrega). Não foi criada janela de tempo que force reload de vista
  viva — seria destruir um renderer saudável sem benefício observável.

### Não feito (follow-ups documentados)

- **Restauração a partir de snapshot/cache local:** não implementada. A
  restauração rápida da Fase 1 é o reuso da vista viva (nível leve); a
  sessão destruída sempre recarrega `https://web.whatsapp.com` do zero.
  Snapshot de DOM/estado local continua como evolução futura (Fase 7 ou
  item 8 do roadmap), com o mesmo cuidado de isolamento por partição.
- **Contador de falhas por seletor individual:** o `recordSelectorCheck`
  usa o rótulo `'primary'` por grupo (chatList/messageIn/messageOut),
  como especifica a seção 3 — o detalhe por seletor individual exigiria
  expor os casamentos por seletor no script de health check. Fica para
  evolução do laboratório de observabilidade.
- **Aviso de `selectorMismatch` além da UI:** o aviso chega via
  `publishSessionStatus(..., true)` (status na UI + notificação de SO
  quando a janela não está focada). Não foi criado canal novo (e-mail,
  toast persistente) — fora do escopo da Fase 1.
- **Teste E2E do fluxo completo:** a suíte continua unitária
  (`node --test`); o fluxo real (abrir/suspender/recuperar sessão,
  backup/restore com QR) segue dependendo de teste manual no Windows —
  os ganchos novos têm cobertura por testes de função pura e por
  asserções de presença no fonte do main, no padrão já usado em
  `tests/session-health.test.js`.

