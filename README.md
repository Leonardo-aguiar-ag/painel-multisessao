# Painel Multi-sessão — código-fonte reconstruído e unificado

Esta pasta é a base-fonte reconstruída a partir dos dois `app.asar` enviados. A comparação dos dois arquivos mostrou os mesmos hashes em `main.js`, `renderer.js` e `productivity.js`; portanto, a base mantém o conjunto completo de funcionalidades do aplicativo original sem escolher uma versão menor em detrimento da outra.

## Funcionalidades preservadas

- múltiplas sessões WhatsApp isoladas;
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

O backup cifrado agora inclui um conjunto limitado de cookies da sessão WhatsApp por perfil, com restauração segura na partição isolada correspondente. Como o WhatsApp também usa IndexedDB e outros dados locais, alguns backups ainda podem exigir novo QR Code; a frase secreta deve ser guardada separadamente.

### Plano de evolução

- **Sprint 1 — segurança e confiabilidade:** concluído para ZIP, persistência serializada, cofre, bloqueio de IPC e recuperação de sessões com fila.
- **Sprint 2 — desempenho:** concluído para cache, debounce, polling condicional, sessões ocultas suspensas e worker para backups/importações.
- **Sprint 3 — experiência do usuário:** Inbox unificada, próxima melhor ação, onboarding inicial e presets de layout disponíveis.
- **Sprint 4 — evolução comercial:** estrutura de leads, respostas, agenda, métricas e extensões preservada para evoluir planos, permissões e indicadores comerciais.
