# Painel Multi-sessão — código-fonte reconstruído e unificado

Este repositório contém a base-fonte reconstruída a partir dos dois `app.asar` enviados. O código da aplicação fica em `src/`, os testes em `tests/`, os workflows em `.github/workflows/` e os artefatos de release em `release/`. A comparação dos dois arquivos mostrou os mesmos hashes em `main.js`, `renderer.js` e `productivity.js`; portanto, a base mantém o conjunto completo de funcionalidades do aplicativo original sem escolher uma versão menor em detrimento da outra.

## Funcionalidades preservadas

- até 32 perfis WhatsApp cadastrados, com abertura sob demanda e no máximo 8 sessões visíveis simultaneamente para preservar CPU/RAM;
- QR/login, recuperação e suspensão de sessões;
- extensões Chromium;
- números, visão geral, saúde das sessões e configurações;
- lembretes flutuantes;
- Lembretes e Agenda comercial com lista, calendário e dashboard;
- cofre local cifrado e backup/restauração;
- notificações, métricas, layout, tray e atualizações;
- integração Google Agenda por OAuth;
- nomes editáveis, etiquetas por perfil e ocultação individual na barra lateral;
- Links Rápidos com grupos, favoritos, categorias, pesquisa, ordenação, destaque, favicon, arrastar/soltar e importação de favoritos HTML do navegador.

## Google Agenda

Acesse **Configurações → Google Agenda**, informe as credenciais OAuth de um aplicativo desktop criado no Google Cloud, salve e conecte. O aplicativo sincroniza criação, edição, conclusão e exclusão de lembretes e compromissos.

## Build Windows

```bash
npm install
npm run check
npm run dist:win
# ou gere somente o portátil .exe
npm run dist:win:portable
```

Os artefatos são gravados em `release/`. Para gerar somente o portátil, use `npm run dist:win:portable`; para somente o instalador, use `npm run dist:win:installer`.

Os Links Rápidos são armazenados localmente no armazenamento da interface deste computador; eles não são enviados para a nuvem. A opção **Importar favoritos** aceita arquivos HTML exportados do Chrome, Edge, Firefox e navegadores compatíveis; as pastas são convertidas em grupos e duplicados são ignorados.

O instalador não embute credenciais Google. Elas são configuradas pelo usuário e armazenadas pelo `safeStorage` do Electron.

## Melhorias de segurança, confiabilidade e desempenho

A versão atual implementa a primeira rodada dos sprints solicitados:

- remove `extract-zip@2.0.1`, que possuía falhas de path traversal por links simbólicos; a importação ZIP agora valida caminhos, bloqueia links simbólicos e aplica limites de tamanho e quantidade de arquivos;
- mantém contas em memória, serializa gravações com arquivo temporário e debounce de 120 ms, reduzindo colisões e gravações síncronas durante métricas e alterações de perfis;
- cacheia a descoberta de extensões por 30 segundos e invalida o cache após mudanças;
- usa gravações assíncronas serializadas no cofre cifrado;
- evita polling de sessões não visíveis e pausa sincronizações do renderer quando a janela está oculta ou bloqueada;
- aplica debounce de 150 ms nas buscas de lembretes e Links Rápidos e reduz renderizações integrais causadas por métricas/status;
- preserva a Inbox operacional unificada, próxima ação, presets de layout e fluxo de confirmação/permissões de extensões já existentes no produto.
- separa sessão apenas oculta de sessão suspensa: navegar para outra tela oculta a view sem destruí-la, enquanto bloquear o painel, suspender manualmente, exceder RAM ou atingir o tempo configurado encerra a view e preserva os dados locais;
- permite configurar suspensão automática por inatividade em **Configurações → Tray e uso de memória**, com proteção para a sessão atualmente visível.
- aplica throttling do Chromium às views ocultas e, na atualização para a política de memória, usa suspensão após 10 minutos, limite de 1536 MB e não reabre todos os perfis automaticamente; essas opções podem ser alteradas nas configurações.

O backup cifrado agora inclui um conjunto limitado de cookies da sessão WhatsApp por perfil, com restauração segura na partição isolada correspondente. O backup agora inclui cookies, localStorage e o inventário dos bancos IndexedDB por perfil, sempre cifrado; dados internos não exportáveis do WhatsApp e extensões continuam podendo exigir novo QR Code. A frase secreta deve ser guardada separadamente.

## Organização e release

O código de execução permanece na raiz por ser carregado diretamente pelo Electron; testes ficam em `tests/` e os binários gerados ficam em `release/`, que não é empacotada dentro do aplicativo. Antes de publicar uma versão, execute `npm run check` e `npm test`, revise `git diff --check` e gere os artefatos com `npm run dist:win`. O commit deve conter apenas código, testes, documentação e metadados da versão; binários de release são anexados à release do GitHub.

### Plano de evolução

- **Sprint 1 — segurança e confiabilidade:** concluído para ZIP, persistência serializada, cofre, bloqueio de IPC e recuperação de sessões com fila.
- **Sprint 2 — desempenho:** concluído para cache, debounce, polling condicional, sessões ocultas suspensas e worker para backups/importações.
- **Sprint 3 — experiência do usuário:** Inbox unificada, próxima melhor ação, onboarding inicial e presets de layout disponíveis.
- **Sprint 4 — evolução comercial:** estrutura de leads, respostas, agenda, métricas e extensões preservada para evoluir planos, permissões e indicadores comerciais.

## Capacidade e desempenho

O limite de cadastro é 32 perfis. Para evitar que a quantidade de números comprometa a infraestrutura local, apenas até 8 sessões podem ficar visíveis ao mesmo tempo; os demais perfis permanecem salvos e são abertos sob demanda. Sessões inativas são suspensas conforme as políticas de RAM/inatividade, e o health check usa reconexão automática com backoff limitado a cinco tentativas. O painel expõe memória total, sessões ativas e tempo de resposta no laboratório de observabilidade.

## Atualizações e assinatura

O workflow `.github/workflows/build-windows-release.yml` usa `windows-latest`, valida testes e gera NSIS e portable em cada tag `v*`. Para distribuição confiável, configure no GitHub Actions os segredos `CSC_LINK` e `CSC_KEY_PASSWORD` com o certificado de assinatura de código; o electron-builder assina os artefatos quando esses segredos estão presentes. O instalador usa `electron-updater` e valida a assinatura do pacote antes de instalar; não distribua certificados no repositório.
