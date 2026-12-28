# Changelog — Painel Multi-sessão

## [0.23.1] — memória otimizada + indicador Minitela

- Padrão econômico de memória (migração `memoryPolicyVersion` 3, só para
  quem nunca configurou hibernação): perfil inativo há 15 min destrói o
  renderer e recarrega logado ao focar — a sessão do WhatsApp não cai
  (cookies/storage persistem). Perfil com não lidas, notificação nos
  últimos 10 min, chamada aberta ou QR/carregando/erro nunca hiberna.
  Configurável em Configurações > Hibernação de sessões e memória
  (0 = desligado; desligar depois da migração é respeitado).
- `backgroundThrottling` dinâmico: perfil visível sem throttle, inativo
  com throttle (timers desaceleram; websocket e contador de não lidas
  pelo título continuam). Health-check adaptativo: 7 s visível, 15 s
  inativo, 30 s com a janela oculta. Guardas de inatividade/memória de
  15 s para 30 s; reconciliação de limites de 500 ms para 1 s, pulando
  janela oculta/minimizada.
- Cache do Chromium limitado por switches de boot (disco 64 MB, mídia
  32 MB; serviços não usados desligados) e limpeza leve do cache da
  partição de perfil suspenso acima do limite configurável
  (`cacheLimitMb`, padrão 96 MB, 0 = nunca; não apaga cookies/storage).
- Indicador "Minitela: ligada/desligada" no rodapé da barra lateral e na
  bandeja: ligada = `%LOCALAPPDATA%\minitela-leo\painel.json` gravado há
  menos de 60 s (heartbeat de 30 s junto ao exportador). Não afirma que
  o app da Minitela leu o arquivo.
- Novo módulo puro `src/memory-policy.js` com testes; `check` passa a
  cobrir `memory-policy.js` e `minitela-export.js`.

## [0.23.0] — Fase 1 do roadmap (auditoria + segurança + atalhos + notificações + hibernação + backup + disclaimer + self-healing + soft reload)

- Auditoria de segurança do Electron (item 1): revisão de permissões de
  manifesto de extensões antes de importar/carregar (com bloqueio e aviso
  ao usuário), allowlist de hosts confiáveis para o feed de atualização,
  sanitização das opções da janela de chamada e injeção opcional de
  CSP/headers nas respostas do WhatsApp Web (desligada por padrão —
  `WA_RESPONSE_HEADERS_ENABLED = false` — até teste de regressão manual);
  checklist e decisões em `docs/seguranca-electron.md`.
- Atalhos de teclado Ctrl+1 a Ctrl+8 para trocar de sessão (item 3),
  mantendo Ctrl+Shift+1–8 como alias; atalhos configuráveis continuam no
  editor existente.
- Notificações agrupadas por conta (item 3): com "Agrupar notificações por
  conta" ativo, mensagens novas próximas (debounce de 2,5 s) viram um único
  resumo ("3 novas mensagens na conta Vendas" / "5 novas mensagens em 2
  conversas"); sem agrupamento, o comportamento atual não muda. Modo
  silencioso por conta: silencia a notificação de SO das mensagens novas
  daquela conta, mantendo contador de não lidas, badge e central de
  notificações.
- Hibernação de sessões em níveis (item 8): `hibernateAfterMinutes`
  (0–1440, 0 = desligado) e `hibernateDestroy`. Nível leve oculta a vista
  sem destruir o renderer (a sessão segue viva em segundo plano e reabre
  sem `loadURL` — restauração rápida); nível profundo destrói o renderer,
  como a suspensão atual. Quando os dois limiares estão ativos, vale o
  menor — a sessão pode ocultar primeiro e ser destruída depois.
- Backup (item 11): o campo `notificationsSilent` por conta e as três
  preferências novas viajam no backup cifrado v2 e voltam na restauração;
  o restore avisa (sem bloquear) quando o backup não trouxe cookies de
  sessão de alguma conta — ela provavelmente pedirá novo QR Code — antes
  no diálogo de confirmação e depois, por conta, no aviso final.
- Modal de disclaimer/termos no primeiro uso (item 12), com aceite
  registrado; o botão "Sair do aplicativo" encerra o processo de verdade
  (novo IPC `app:quit`), em vez de só ocultar na bandeja.
- Log de erros detalhado + self-healing de seletores (item 12): o health
  check classifica o resultado com `decideSelectorHealth` (ok / degradado
  / sem-match), registra o contador de falhas por grupo em `app:metrics`
  (`selectorFailures`) e avisa o usuário na UI quando nenhum seletor casa
  e não há QR ("O WhatsApp Web mudou e não foi reconhecido…"), sem mudar
  estados de sessão e sem reintroduzir reload automático — a recuperação
  do painel preto continua desligada.
- Soft reload (item 28): novo IPC `accounts:soft-reload` e botão
  "Recarregar (suave)" no cartão da conta. Tenta primeiro a repintura
  leve (reanexar a vista + `invalidate()` + recaptura) e só recarrega a
  página se a repintura não resolver; o reload é explícito, pedido pelo
  usuário.
- O script `check` passa a cobrir `src/seguranca-electron.js` e os novos
  módulos puros `src/notification-grouping.js` e `src/hibernate-policy.js`.
- Suíte automatizada: 3 arquivos novos de testes de integração da Fase 1
  (agrupamento, política de hibernação, ganchos e formatos de backup).

Fica para as próximas fases (ver `docs/roadmap-auditoria.md`): testes E2E
(Playwright), telemetria de erros opt-in e i18n; exportação de histórico
(CSV/PDF); proxy por sessão, rotação e throttling; busca global dentro das
conversas do WhatsApp; PiP, leitor de QR integrado e onboarding guiado;
modo daltônico e lembretes de pausa; temas customizáveis; sandbox de
snippets e OCR nativo; Flow Builder (depende de decisão do Leonardo);
Stream Deck, Jump List e mini-modo bandeja; auto-mute e roteamento de
áudio; Companion App; gravador de tela para reportar bug; builds
macOS/Linux, canais beta/stable e modo Portable. A tela preta continua
aberta como bug à parte (stash `stash@{0}` preservado, não tocado).

## [0.22.26] — proteção permanente contra reload ao colar links

- Consolida a correção do commit `915b3b3`: o detector de painel preto nunca
  recarrega automaticamente o WhatsApp Web, inclusive após colar URLs curtas
  ou longas. A recuperação continua limitada à repintura e ao reanexamento da
  `WebContentsView`, preservando a conversa e a prévia do link.
- Adiciona uma flag explícita (`BLACK_PANE_AUTO_RELOAD_ENABLED = false`) para
  impedir regressões futuras. Falhas reais de navegação e queda do renderer
  continuam usando os fluxos controlados de recuperação.
- A versão portable e o instalador Windows x64 são publicados pela esteira de
  release do GitHub Actions.

## [0.22.24] — painel preto ao abrir e após colar qualquer URL

- Causa primária de a 0.22.23 não resolver: a URL da Affix tem 95
  caracteres e `LONG_URL_REFRESH_THRESHOLD` é 100 — `isLongHttpUrl`
  devolvia `false`, `shouldRefreshAfterLongUrlPaste` devolvia `false` e
  `scheduleWhatsAppViewRefreshAfterLongUrlPaste` nunca rodava. A pipeline
  inteira de recuperação nunca chegou a engajar para essa URL. Agora
  qualquer paste de URL http(s) agenda a verificação do painel preto
  (`shouldCheckBlankPaneAfterUrlPaste`, sem limiar de comprimento); o fluxo
  completo de 3 etapas (450/1200/2400 ms) continua reservado às URLs longas.
- Segunda causa, medida no print novo: o painel "preto" não é preto puro
  (0,0,0) e sim uniformemente #1d1f1e (brilho médio ~30), sem cabeçalho,
  mensagens ou caixa de digitação — o detector ≤18 não enxergaria esse tom
  mesmo com o gatilho corrigido. A detecção por região agora cobre também
  o painel uniformemente cinza-escuro (brilho médio na faixa (22, 40] e
  uniformidade ≥0,90, com filtro de cabeçalho/rodapé para não confundir com
  uma conversa vazia normal). O fundo pintado normal #0b141a (brilho ~19)
  continua fora da faixa e não dispara falso positivo. Validado contra o
  recorte real do print: detectado como `uniform-dark`, lista viva.
- Repintura leve antes do reload: ao detectar o painel preto, o app tenta
  primeiro reaplicar limites, `invalidate()` e reanexar a vista — o mesmo
  efeito de trocar de conversa e voltar, que o Leonardo confirmou que
  restaura o painel —, recaptura após ~600 ms e só recarrega a página se
  continuar preto.
- Verificação fora do paste: na carga (`did-finish-load` + ~2 s), ao exibir
  a sessão (~1,2 s) e watchdog lento de 30 s só para a vista ativa. O
  polling de 7 s continua só com seletores, sem `capturePage`.
- Trava contra loop de reload: no máximo 3 reloads por painel preto em 10
  minutos por conta (`shouldReloadBlankPane`, função pura e testável); ao
  exceder, registra `whatsapp_black_pane_reload_exhausted` e para de tentar.
  O `sessionRecoveryAttempts` não serve de limite porque é zerado a cada
  `did-finish-load`.
- Log em arquivo: as mesmas linhas JSON do console agora vão também para
  `%APPDATA%\painel-multisessao-wa\logs\painel.log`, com rotação de ~1 MB
  (1 backup, `painel.log.1`). O caminho aparece em `app:status`
  (`logFilePath`).
- O evento de reload passa a incluir o gatilho:
  `whatsapp_long_url_black_frame_reload` com `{ region, trigger }`, onde
  `trigger` é `'paste' | 'load' | 'visible' | 'poll'`.
- A suíte automatizada passou com 132 testes (11 novos, incluindo a
  reprodução do estado do print novo e o paste da URL exata da Affix).

## [0.22.23] — conversa preta com lista visível após colar link

- Causa raiz: o detector de frame preto da 0.22.22 só enxergava a tela
  toda preta (≥98,5% dos pixels escuros no frame inteiro). No estado do
  print de 09/12/2026 a lista de conversas está viva e só o painel da
  conversa está preto — a lista derruba a proporção de escuros e o reload
  de último recurso nunca disparava. A detecção agora é por região: lista
  viva + conversa preta dispara o mesmo reload controlado (uma vez, na
  última etapa, só na URL do WhatsApp Web), com a região registrada no log.
- O fundo pintado do tema escuro (#0b141a, brilho ~19) fica acima do
  limiar de preto (18) e não dispara falso positivo; o mesmo vale para
  conversa com conteúdo e para frame inteiro preto (que continua coberto
  pelo detector antigo).
- A reconciliação de limites de 500 ms agora só reaplica `setBounds` /
  `setZoomFactor` quando os limites realmente mudaram, em vez de cutucar
  a superfície nativa com valores idênticos sem parar — um resize
  síncrono no meio da geração da prévia já foi a causa raiz da 0.22.15.
- A suíte automatizada passou com 121 testes (7 novos, incluindo a
  reprodução do estado do print).

## [0.22.22] — fallback para frame preto após colagem

- O WhatsApp agora recebe eventos de `resize` e `scroll` após a prévia assíncrona, forçando a atualização interna da área da conversa.
- A captura da `WebContentsView` identifica um frame uniformemente preto. Se a área continuar preta após as tentativas de recomposição, a mesma sessão é recarregada uma única vez na URL atual.
- O recarregamento é condicionado ao diagnóstico visual, não ocorre em colagens normais e não recria a sessão nem altera os dados persistidos.
- A suíte automatizada passou com 114 testes.

## [0.22.21] — correção da recomposição da WebContentsView

- Removida a alternância `setVisible(false/true)` usada na recuperação de URLs longas. Essa operação pode deixar a `WebContentsView` apenas com o fundo pintado.
- Após a prévia assíncrona, a mesma view agora é removida e readicionada ao `contentView`, com os limites reaplicados. O `webContents`, a sessão, o histórico e as mensagens não são destruídos nem recarregados.
- Mantida a proteção do clipboard e a invalidação condicional quando a API existe.

## [0.22.20] — correção da tela preta e clipboard

- Corrigida a leitura insegura do clipboard durante colagens por teclado e pelo menu contextual. Retornos inesperados e falhas da API agora são tratados como clipboard vazio sem derrubar o processo principal.
- A detecção de URLs longas cobre os casos Vercel Analytics, Meta Ads Manager e GitHub, preservando integralmente parâmetros, caracteres especiais e o fragmento final.
- A recuperação visual aguarda a prévia assíncrona, reconcilia os limites e usa `webContents.invalidate()` somente quando disponível, com `View.setVisible()` como estímulo de composição compatível com o Electron 45.
- Os timers de recuperação continuam sendo substituídos por sessão e cancelados durante o encerramento do aplicativo.
- A suíte automatizada passou com 113 testes.

## [0.22.19] — correção em desenvolvimento

- Corrigida a recuperação visual após colar URLs longas em conversas do WhatsApp.
- A detecção cobre Ctrl+V e o menu contextual, sem depender da troca para o modo Computador.
- Após a geração assíncrona da prévia, os limites da sessão ativa são reconciliados e a superfície Chromium recebe invalidação de repaint em três etapas (450 ms, 1.200 ms e 2.400 ms), sem recarregar nem recriar a sessão.
- Os timers de recuperação visual são cancelados ao encerrar o aplicativo; adicionados testes para URLs longas e integração do repaint.


## [0.22.18] — lançada em 09/12/2026

- Corrigida a persistência da área vazia após colar links. Enquanto a
  Central WhatsApp está aberta, os limites da sessão são reconciliados
  periodicamente e reaplicados após o carregamento da página.

## [0.22.17] — lançada em 09/12/2026

- Reforçada a correção da tela vazia ao colar URLs longas com parâmetros ou
  fragmentos. O painel agora recalcula os limites da sessão mesmo quando o
  modo Computador já está selecionado.

## [0.22.16] — lançada em 09/12/2026

- Corrigida a área vazia ao colar links em uma conversa: a troca para o
  modo computador agora aguarda a prévia do WhatsApp Web, usa debounce,
  também cobre a opção Colar do menu contextual e sincroniza os controles
  do painel com o layout aplicado.

## [0.22.15] — lançada em 08/12/2026

- Colar um link não troca mais o layout no meio do evento de colar: a
  mudança para o modo computador agora é adiada para fora do evento, para
  não disputar com a geração da prévia de link do WhatsApp Web. A colagem
  em si nunca foi impedida. Nova cobertura de teste para a decisão
  (`shouldSwitchToDesktopOnUrlPaste`).

## [0.22.14] — lançada em 08/12/2026

Auditoria, correção e estabilização do painel (8 fases), sobre a versão
0.22.13. Nenhuma funcionalidade foi removida; as mudanças abaixo são
correções e ampliações sobre a arquitetura atual.

### Segurança

- Bloqueio por senha passa a proteger os dados de verdade: o processo
  principal é a autoridade, todos os IPCs que leem/alteram estado passam
  pelo gate de bloqueio, o cofre e as contas só carregam após o desbloqueio
  e o floater de lembretes é escondido enquanto bloqueado. Senha mínima de
  8 caracteres e bloqueio progressivo após 5 falhas (30 s, dobrando até
  5 min).
- CSP mantida restritiva (sem `unsafe-inline`/`unsafe-eval`): removidos os
  handlers e estilos inline que quebravam o arrastar-e-soltar da semana,
  as barras do dashboard e o fallback de favicon.

### Google Agenda

- `pull()` com paginação completa (`nextPageToken`, até 10 páginas) e
  `nextSyncToken` salvo só no fim; 410 com uma única nova tentativa;
  401/403/429/5xx com backoff (até 4 tentativas, 1 s/4 s/16 s) e erros
  estruturados `{ ok: false, reason }` sem enfileirar erros permanentes.
- 401 limpa só os tokens (o syncToken sobrevive à reautenticação; só o
  410 o invalida).

### Backup

- Formato v2: inclui sessões suspensas e o conteúdo real do IndexedDB
  (antes só inventário), links rápidos, favoritos, preferências, layout,
  regras de automação, atalhos, contatos/campanhas/webhookUrl e metadados
  de extensões. Backups v1 continuam legíveis.
- Restauração atômica com snapshot prévio cifrado e desfazer (uso único);
  cookies só de `*.whatsapp.com` entram no backup. AES-256-GCM + scrypt
  mantidos.

### Sessões

- RAM real por conta (atribuição por pid do renderer; processo
  compartilhado é dividido e marcado, nunca integral por conta).
- Seletores do WhatsApp Web centralizados (`WA_HEALTH_SELECTORS`) e log
  quando nenhum seletor casa.
- Restauração de sessões em lotes (concorrência 3) com resumo de falhas;
  `accounts.json` tem o flush aguardado no `before-quit`.

### Interface

- Nomes de perfil na sidebar quebram em até 2 linhas (antes cortados no
  meio da palavra); barra superior não corta mais controles na borda
  direita (recolhimento progressivo em telas estreitas).
- Mensagens de limite de perfis usam o limite real (32 cadastrados).
- Título da janela com singular/plural de não lidas; menu padrão do
  Electron removido da janela principal.

### CRM

- Mensagem de boas-vindas do Leonardo como modelo de resposta rápida
  aprovado ("Boas-vindas — novo seguidor/cliente"), semeada uma única vez
  por texto exato. O painel só copia o modelo; o envio continua manual.

### Repositório

- Versão 0.22.14 sincronizada em `package.json`, `package-lock.json` e
  no workflow de release manual (o default estava em `v0.22.5`).
- Executável `release/Painel-Multi-sessao-0.16.0-portable.exe` (~93 MB)
  removido do rastreamento (o histórico do git ainda o contém; a
  reescrita do histórico é decisão separada do Leonardo).
- Workflow passa a rodar `npm audit --audit-level=high` (inclui o
  Electron, antes excluído por `--omit=dev`).
- Removido código morto: `encryptBackup`/`decryptBackup`/
  `deriveBackupKey` (o backup usa o worker) e `src/infra-types.ts`.
- Modelo de atualização mantido: feed genérico (`NsisUpdater`) com URL
  configurada nas preferências; a GitHub Release serve para download
  manual e não publica `latest.yml`.

### Testes

- 106 testes (`npm test`), todos passando (base: 18). `npm run check`
  agora cobre os 16 `.js` de `src/`.

## [0.22.13]

- Versão auditada (produção, confirmada pelo print do Leonardo).
- Última tag antes desta auditoria.
