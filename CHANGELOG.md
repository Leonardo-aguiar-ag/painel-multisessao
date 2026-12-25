# Changelog — Painel Multi-sessão

## [0.22.38] — Itens 2,3,5,6,7,8,9,10

- **2 Alerta lead novo do anúncio:** código de campanha (SM1/OF1/LEAD1/
  SITE1/RMKT1/NT1) na mensagem/etiqueta vira notificação prioritária
  "Lead novo RMKT1", sem esperar o throttle genérico.
- **3 Etiqueta automática por campanha:** lead com código completa
  Cliente Tráfego pago + campanha + Atendimento no evento do CRM e a
  caixa única mostra as etiquetas que faltam. Sem código, nada inventado.
- **5 Gravação:** botão "Testar gravação" com diagnóstico (Windows/
  loopback, MediaRecorder, formato, microfone) e passo do teste real.
- **6 Caixa única sem travar:** sessões coletadas em paralelo com
  timeout de 2,5s por sessão; sessão travada é pulada e avisada.
- **7 Respostas rápidas:** 8 templates sem saudação (triagem, CNPJ,
  proposta total/parcial, rede, clube+TotalPass à parte, documentos,
  fechamento, follow-up curto), inserir sem enviar.
- **8 Calculadora na conversa:** "Inserir na conversa" joga o resumo
  Smart Up no campo da conversa aberta, sem enviar.
- **9 Aviso quando WhatsApp cair:** transição conectado→QR/erro/
  restrito gera notificação uma vez (dedupe 10 min).
- **10 Backup das conversas:** snapshot diário local das conversas
  observadas em `conversas-backup/` (retenção 30 dias), além do backup
  cifrado já existente. Não é o histórico completo do WhatsApp.
- Release Windows automática ao subir versão na main.

## [0.22.37] — Proposta rápida: calculadora Smart Up

- Novo menu **Proposta rápida**: cidade/praça, idades (uma ou mais vidas)
  e PF/PJ/MEI geram o Smart Up com coparticipação **total e parcial** —
  valor por pessoa (com faixa etária), total do mês e 1ª mensalidade.
- Preços somente da tabela do CRM (`praca-prices.json`, dezembro/2026),
  extraídos para `src/proposal-calc-data.js` (1.460 valores conferidos
  contra a fonte). Praça/combinação sem tabela (ex.: Fortaleza, Goiânia,
  SJC, RJ empresarial, PF apartamento, 30+ vidas) **não recebe estimativa**:
  a tela diz que não tem tabela e manda cotar no CRM/NotreOne.
- Cobertura: SP capital, Santos, Campinas, Jundiaí, Mogi das Cruzes, São
  Bernardo do Campo, Sorocaba e Americana (PF enfermaria; PJ/MEI 1 vida e
  2–29 vidas, enfermaria e apartamento) e Rio de Janeiro PF (Smart Rio,
  enfermaria).
- Regras do cotador do CRM: **75% OFF na 1ª mensalidade só empresarial
  SP/RJ, 1–29 vidas, até 31/12/2026** (desliga sozinho fora da janela);
  desconto família PF de 7% com 2+ vidas já no valor, com tabela cheia ao
  lado; aviso de criança de 0–8 anos sozinha em SP.
- Botão **Copiar resumo**: texto pronto para colar no WhatsApp, sem
  saudação, valores escritos, total e parcial explicados em uma linha
  cada, fidelidade de 12 meses. Nada é enviado automaticamente.
- A calculadora padrão continua aritmética; o cartão dela agora aponta
  para a Proposta rápida. Sessões, caixa única, disparo protegido e
  gravação de chamadas intactos.

## [0.22.36] — Gravação de chamadas nativa

- **Gravar chamada** (botão na barra superior + menu Gravações): gravação
  manual do áudio da chamada do WhatsApp, sem extensão de terceiros.
  Captura o áudio do sistema (loopback do Windows, voz da outra parte) e
  o microfone, mixa os dois e salva em `gravacoes/` na pasta de dados do
  Painel, com data/hora e sessão no nome do arquivo.
- Indicador visual com tempo enquanto grava; página Gravações lista,
  reproduz, exclui e abre a pasta. Nada é enviado para a nuvem.
- Aviso de consentimento na primeira vez: avisar a outra parte antes de
  gravar. O Painel nunca grava automaticamente.
- Se o áudio do sistema não puder ser capturado na máquina, grava só o
  microfone e avisa na tela.

## [0.22.35] — Caixa única, disparo protegido, vínculo, áudio e documentos

- **Caixa única** (menu novo): não lidas de todas as sessões abertas,
  negociação e lead novo (etiqueta/campanha ou ficha vinculada) primeiro,
  filtro por sessão/status/só não lidas; clicar abre a conversa na sessão
  certa, sem enviar nada.
- **Busca global** ampliada: nome, telefone, cidade, campanha, status,
  etiqueta ou trecho da prévia, com os mesmos filtros; contato salvo só
  mostra cidade/status quando há vínculo manual — nada é inventado.
- **Disparo protegido** (menu novo): lote bloqueado no número principal
  2666, no banido, no restringido, no pessoal e em número desconhecido;
  sessão desconectada também bloqueia. Espaçamento mínimo de 60s (padrão
  90s), lista de não contatar salva, confirmação obrigatória e fila que
  abre uma conversa por vez preparando o texto — o envio continua manual.
- **Vínculo conversa ↔ ficha**: contato salvo sem telefone legível pode ser
  vinculado manualmente a uma ficha do CRM; o painel lembra depois, mostra
  a ficha ao abrir a conversa e permite desfazer. Nenhum telefone é
  inventado ou guardado no vínculo.
- **Recuperação de sessão**: crash recria só a view da sessão, travamento
  recarrega com backoff (2s→60s) e trava de tentativas, tela em branco
  repinta antes de escalar, memória alta suspende a sessão inativa mais
  pesada uma por vez (nunca a ativa). Estados claros: "Recuperando
  automaticamente" e "Recuperação esgotada — ação manual".
- **Integração CRM**: estado claro sem segredo/desligada/401 com orientação
  curta (Vercel `PAINEL_SYNC_SECRET` + Configurações → Integração CRM +
  testar conexão); segredo continua manual e só no processo principal.
- **Áudio do cliente na ficha**: colar a transcrição, resumo do ponto
  principal e salvamento no histórico do CRM, marcado como conferido ou
  "NÃO conferida". Transcrição automática ainda não configurada (sem
  serviço/chave): a tela diz isso e o caminho manual funciona.
- **Documentos na ficha**: checklist PF ou empresarial/MEI/CAEPF, arquivo
  (JPG/PNG/WebP/PDF até 10 MB) guardado localmente por ficha, estimativa
  de legibilidade para imagem (legível/duvidosa/ilegível, sempre pendente
  de confirmação humana) e nota no histórico do CRM. Nada é enviado ao
  cliente automaticamente; documento não vai para log.
- Lógica pura em `src/panel-plus.js`, testes em `tests/panel-plus.test.js`.

## [0.22.34] — Aba CRM dentro do painel

- Nova aba **CRM**: busca por nome/telefone, ficha resumida (telefone,
  cidade/UF, status, campanha, origem, plano/valor, último contato, retorno,
  próxima ação, observações e histórico — só o que o CRM devolver), status
  editável (Em Atendimento, Em Negociação, Perfil Inválido com motivo,
  Convertido), adicionar nota ao histórico, criar próxima ação/tarefa com
  data e abrir a conversa pelo seletor de sessão existente (sem enviar nada).
- Cadastro rápido de lead (nome, telefone, cidade, campanha opcional
  SM1/OF1/LEAD1/SITE1); se o telefone já existir, avisa e abre a ficha
  existente, sem duplicar.
- Conversa aberta ou mensagem nova com telefone legível (contato não salvo)
  casa automaticamente com a ficha e mostra na aba CRM; contato salvo mostra
  "sem telefone legível — busque manualmente", sem inventar número.
- Usa o mesmo segredo de Configurações → Integração CRM (POST
  `/api/painel-crm` na mesma origem, header `x-painel-secret`, só no main);
  sem segredo ou com a integração desligada, a aba pede a configuração e
  nada é chamado (fail-closed). Lógica pura em `src/crm-panel.js`, com
  testes em `tests/crm-panel.test.js`.

## [0.22.33] — Busca global de conversas + respostas rápidas

- Busca global (menu ou Ctrl+Shift+F, também dentro do WhatsApp): procura
  por nome, telefone, etiqueta ou trecho da última mensagem nos chats
  carregados de todas as sessões abertas de uma vez; clicar abre a
  conversa na sessão certa. Sessão não aberta/suspensa é listada como
  não buscada — a lista do WhatsApp Web é virtualizada, então conversa
  fora da tela pode não estar carregada.
- Respostas rápidas (botão na barra superior ou Ctrl+Shift+R, também
  dentro do WhatsApp; depois 1–4): templates do CRM por etapa — triagem
  cidade/idades, proposta Smart Up total+parcial com placeholders (sem
  valor inventado), objeção de preço e fechamento total/parcial. Inserir
  preenche o campo da conversa aberta da sessão escolhida, sem enviar.

## [0.22.32] — Painel conectado ao CRM (seletor com status + eventos)

- Seletor "Por qual WhatsApp falar?" com status por cor (verde conectado,
  amarelo QR/conectando, vermelho restrito/desconectado); sessão não
  conectada desabilitada com aviso. `&prefer=<numero>` no deep link destaca/
  ordena a sessão preferida, o último usado fica destacado e, com só uma
  sessão conectada, a conversa abre direto sem seletor.
- Integração CRM em Configurações (desligável): URL padrão do CRM, segredo
  só cifrado via safeStorage (header `x-painel-secret`), testar conexão,
  fila offline com retry e dedupe/throttle.
- Observer somente leitura da lista de conversas (poll de health existente)
  envia `message_new`, `label_status`, `history` e `followup_due` (2h30 em
  Negociação, uma vez, só com direção legível). Telefone/etiqueta ilegíveis
  no DOM não geram evento — nada é inventado (ver `docs/integracao-crm.md`).
- Notificação de mensagem nova por sessão respeita o modo silencioso do
  perfil também no sistema operacional, com limite de rajada.
- Tela preta: proteção contra reload automático sem mudança.

## [0.22.30] — seletor de sessão ao abrir conversa (CRM → painel)

- Novo deep link `painel-multisessao://conversa?phone=...&text=...&nome=...`:
  o CRM abre o painel já com número e mensagem do lead e o painel mostra
  **"Por qual WhatsApp falar?"** com todas as sessões/perfis. Ao escolher, a
  conversa abre direto no WhatsApp Web daquela sessão, com a mensagem
  preparada e sem enviar nada automaticamente.
- Botão WhatsApp de um lead dentro do painel também passa pelo seletor de
  sessão (antes abria direto na sessão selecionada/primeira).
- Links de conversa `wa.me` e `api.whatsapp.com/send` clicados dentro do
  painel (sessão, extensão ou link rápido) não saem mais para o navegador/
  "Abrir app": viram o mesmo seletor de sessão. Convite de grupo
  (`chat.whatsapp.com`) continua externo.
- Auditoria: sem issues/PRs abertos no GitHub; tela preta segue com a
  proteção contra reload automático (sem mudança nesta versão).

## [0.22.29] — modo silencioso por perfil

- Adiciona configuração local de modo silencioso por perfil na Inbox unificada.
- Mantém mensagens, agrupamento, busca e automações funcionando normalmente;
  apenas o aviso visual de novas mensagens é suprimido para perfis escolhidos.
- A preferência é armazenada no navegador local do painel e pode ser alterada a
  qualquer momento.

## [0.22.28] — segurança e observabilidade da Fase 1

- Adiciona aviso legal obrigatório no primeiro uso, com aceite salvo somente
  neste computador.
- Registra localmente erros de sessão no laboratório de diagnóstico, sem enviar
  conteúdo de conversas, cookies ou credenciais.
- Agrupa notificações de novas mensagens por perfil e exibe a quantidade
  acumulada para reduzir ruído operacional.
- Adiciona exportação CSV das notificações ativas para relatórios locais.
- Mantém o backup cifrado, a suspensão de sessões, o hardening do Electron e
  todos os testes existentes.

## [0.22.27] — proxies por sessão e atalhos globais

- Adiciona configuração de proxy independente por perfil, aceitando somente
  `http`, `https`, `socks4` e `socks5`, sem credenciais embutidas. A configuração
  é aplicada à partição persistente da sessão antes do carregamento do WhatsApp.
- Preserva o proxy sanitizado no backup cifrado sem exportar usuário ou senha.
- Adiciona atalhos globais `Ctrl/Cmd+1` a `Ctrl/Cmd+8` para alternar perfis e
  `Ctrl/Cmd+K` para abrir a busca global, mesmo quando o painel não está focado.
- Mantém o hardening existente: `contextIsolation`, `sandbox`,
  `nodeIntegration: false`, navegação restrita e CSP sem scripts inline.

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
