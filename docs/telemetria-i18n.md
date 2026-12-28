# Telemetria opt-in e i18n — Fase 2, item 4

> **Base:** branch `feat/roadmap-fase2`, v0.23.0. Esta entrega é só o núcleo:
> `src/telemetry.js` e `src/i18n/` ainda não estão ligados ao app. A ligação
> está especificada em `docs/roadmap-fase2-integracao.md` (ganchos A–C).

## 1. Telemetria de erros opt-in (`src/telemetry.js`)

Módulo puro (CommonJS, sem dependência do Electron no núcleo) que envia
relatórios de erro técnico para um provedor externo (Sentry, via
`@sentry/electron`) **só quando o usuário consentir e houver um DSN**.

### Como ativar

1. **Opt-in do usuário** — desligado por padrão. A UI de consentimento
   (interruptor em Configurações) é aplicada pela integração
   (`docs/roadmap-fase2-integracao.md`, gancho B) e persiste a preferência
   em `preferences.json` (`telemetryEnabled`).
2. **DSN configurado** — sem DSN, nada é enviado mesmo com o opt-in ativo.
   O DSN é definido pela organização que distribui o painel (placeholder
   vazio por padrão); o usuário final não precisa digitar nada.
3. **SDK instalado (opcional)** — o `@sentry/electron` **não** está instalado
   e **não** foi adicionado ao `package.json`. O módulo carrega o SDK
   dinamicamente (`require` em try/catch, só na primeira captura com
   opt-in + DSN). Sem o SDK, o erro só vai para o log local (`painel.log`)
   e o app continua funcionando. O agente de integração decide se instala
   a dependência; até lá, a telemetria opera em modo "só log local".

### API

```js
const { createTelemetry } = require('./telemetry');
const telemetry = createTelemetry({
  enabled: false,              // padrão: desligado
  dsn: '',                     // padrão: vazio (nada é enviado)
  release: '0.23.0',           // versão do app, vai no payload
  platform: process.platform,  // opcional; padrão é process.platform
  logger,                      // opcional; padrão é o console
  loadSdk: () => require('@sentry/electron'), // opcional; injetável nos testes
});
telemetry.captureError(err, { scope: 'main', feature: 'backup' });
telemetry.setEnabled(true);
telemetry.isEnabled();   // boolean
telemetry.setDsn('https://...@sentry.io/1');
telemetry.getDsn();
telemetry.getStatus();   // { enabled, hasDsn, release, platform, sdkLoaded }
```

`captureError(error, context)` devolve `{ sent, reason, payload }`, onde
`reason` é um de: `disabled` (opt-in desligado), `no_dsn` (sem DSN),
`no_sdk` (SDK ausente ou com falha de init — erro registrado no log local),
`sdk_unsupported` (SDK sem `captureException`/`captureMessage`),
`sdk_error` (falha no envio — registrada no log local) ou `sent`.

### O que é enviado (e o que nunca é)

O payload usa **allowlist** — só entram estes campos:

| Campo | Conteúdo |
|---|---|
| `event` | sempre `'error'` |
| `errorName` | nome da classe do erro (ex.: `TypeError`), até 100 caracteres |
| `errorStack` | pilha truncada a 2000 caracteres, **sem a primeira linha** (`Error: <mensagem>`) |
| `release` | versão do app |
| `platform` | `win32` / `darwin` / `linux` |
| `scope` | escopo do log (`main`, `session-health`, `backup`, `updater`) |
| `accountId` | id local opaco do perfil (UUID do app — não é telefone) |
| `feature`, `action`, `code`, `state`, `reason` | classificações técnicas do código |

**Nunca é enviado:** `error.message` (pode conter dado do usuário),
conteúdo de mensagens, `text`, `body`, nomes de contatos, números de
telefone, e-mails, endereços, senhas, tokens, cookies e qualquer chave fora
da allowlist. O contexto passado pelo chamador passa por
`sanitizeContext()`: chaves fora da allowlist são descartadas, valores de
string são truncados a 500 caracteres e objetos aninhados só mantêm o
primeiro nível de chaves permitidas.

### Decisões

- **Sem SDK instalado:** sem acesso garantido a DSN/chave, instalar o SDK
  agora seria carregar uma dependência morta (nunca inicializada sem DSN).
  O carregamento dinâmico mantém o núcleo testável e o app íntegro sem o
  pacote; a integração instala o `@sentry/electron` quando houver um DSN
  real para apontar.
- **Sem `error.message` no payload:** a mensagem do erro é o campo que mais
  vaza dado pessoal (caminhos de arquivo com nome de usuário, texto de
  conversa embutido em erro de parsing, etc.). A pilha sem a primeira linha
  preserva o diagnóstico técnico (arquivo/linha) sem esse risco.
- **`accountId` é permitido:** é um UUID gerado pelo app, sem relação com
  telefone ou identidade — serve só para correlacionar erros de uma mesma
  sessão local.

## 2. i18n (`src/i18n/`)

| Arquivo | Conteúdo |
|---|---|
| `src/i18n/pt-BR.json` | Dicionário base, com os textos reais da interface extraídos de `src/renderer.js` e `src/index.html` (não inventados) |
| `src/i18n/en.json` | Mesmas chaves, traduzidas para inglês |
| `src/i18n/es.json` | Mesmas chaves, traduzidas para espanhol |
| `src/i18n/index.js` | `t(key, lang, vars)` + fallback + `listLanguages()` |

Conjunto inicial (representativo, ~90 chaves): navegação (`nav.*`),
onboarding (`onboarding.*`), modal de termos (`terms.*`), visão geral
(`overview.*`), cartões de conta (`accounts.*`, incluindo o silêncio por
conta e seus toasts com interpolação `{label}`), configurações
(`settings.notifications.*`, `settings.hibernate.*`, `settings.media.*`,
`settings.appLock.*`, `settings.backup.*`, `settings.updates.*`,
`settings.tray.*`, `settings.privacy.*`), saúde das sessões (`health.*`),
Central WhatsApp (`workspace.*`), botões comuns (`common.*`) e as chaves
novas da UI de telemetria/idioma (`settings.telemetry.*`,
`settings.language.*`, `language.*`).

### API

```js
const { t, listLanguages, normalizeLanguage, listKeys } = require('./i18n');
t('onboarding.title');                        // 'Configure seu painel em três etapas'
t('onboarding.title', 'en');                  // 'Set up your panel in three steps'
t('accounts.silencedToast', 'pt-BR', { label: 'Vendas' });
// → 'Notificações de “Vendas” silenciadas.'
t('chave.inexistente');                       // devolve a própria chave
normalizeLanguage('en-US');                   // 'en'
normalizeLanguage('fr');                      // 'pt-BR' (fallback)
listLanguages();                              // [{ code: 'pt-BR', label: 'Português (Brasil)' }, ...]
listKeys('pt-BR');                            // todas as chaves achatadas ('a.b.c')
```

Regras: pt-BR é o idioma padrão e o fallback de qualquer chave ausente em
outro idioma; chave inexistente até em pt-BR devolve a própria chave
(nunca lança); interpolação `{nome}` com o terceiro argumento; idioma
desconhecido ou variante (`en-US`, `es-MX`) resolve para o idioma suportado
mais próximo, senão pt-BR.

### Como adicionar um idioma

1. Copie `src/i18n/pt-BR.json` para `src/i18n/<código>.json` (ex.:
   `fr.json`) e traduza **todas** as chaves — sem remover nem renomear
   nenhuma.
2. Adicione a entrada em `SUPPORTED_LANGUAGES` em `src/i18n/index.js`
   (`{ code: 'fr', label: 'Français' }`).
3. Rode `npm test`: o teste de paridade (`tests/i18n.test.js`) falha se
   faltar ou sobrar qualquer chave em relação a pt-BR.
4. A UI de seleção de idioma (gancho B da integração) passa a listar o
   novo idioma automaticamente via `listLanguages()`.

### Como migrar uma tela para `t()`

A migração é da integração (gancho C), mas o padrão é este — trocar a
string literal pela chamada, sem mudar o texto exibido:

```js
// antes
return `<h2>Configure seu painel em três etapas</h2>`;
// depois
return `<h2>${t('onboarding.title', currentLang)}</h2>`;
```

Regras da migração: uma tela por vez, começando pelo onboarding e pelo
modal de termos; manter o texto em pt-BR idêntico ao atual (o teste de
paridade garante que a chave existe nos três idiomas); strings com
interpolação usam o terceiro argumento de `t()`; nunca interpolar dado do
usuário dentro da chave — só no valor (`{label}`).

## 3. Testes

- `tests/telemetry.test.js` (8 testes): desligado por padrão, nada sem DSN,
  `setEnabled`/`isEnabled`, sanitização (campos pessoais, `error.message`
  e primeira linha da pilha fora do payload), allowlist de contexto, SDK
  ausente não quebra (registra no log local, aviso só uma vez), falha de
  envio não derruba o app, troca de DSN invalida o SDK anterior.
- `tests/i18n.test.js` (8 testes): paridade total de chaves pt-BR ↔ en/es
  (sem falta nem órfã), nenhuma tradução vazia ou igual à chave, tradução
  por idioma, fallback para pt-BR quando a chave falta, chave inexistente
  devolve a própria chave, interpolação, normalização de idioma,
  `listLanguages()`.

Ambos usam só `node:test` + `node:assert/strict`, sem rede e sem Electron.
