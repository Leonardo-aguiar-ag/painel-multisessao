# Integração Painel ↔ CRM (0.22.32)

## CRM → Painel (abrir conversa)

Deep link `painel-multisessao://conversa?phone=&text=&nome=&prefer=`:

- `prefer=<número da sessão>` (opcional): destaca e ordena primeiro a sessão
  desse número (ex.: último número usado com o lead). Inválido é ignorado.
- O seletor "Por qual WhatsApp falar?" mostra o status de cada sessão por
  cor: **verde** conectado, **amarelo** aguardando QR/conectando,
  **vermelho** restrito/desconectado. Sessão não conectada fica
  **desabilitada**, com aviso.
- O último número usado fica destacado ("Último usado") e ordenado logo
  depois do preferido.
- Com **só uma sessão conectada**, a conversa abre direto nela, sem seletor.
- Nada é enviado automaticamente: o texto vai apenas preparado na caixa.

## Painel → CRM (eventos)

Configuração em **Configurações → Integração CRM** (desligável): URL
(padrão `https://crm-recuperacao.vercel.app/api/meta-alerts?action=painel-sync`)
e segredo enviado no header `x-painel-secret`. O segredo é guardado só
cifrado via `safeStorage` do sistema — nunca em texto puro em disco, log ou
leitura por IPC. Botão **Testar conexão** faz POST `{event:"ping"}`.

Eventos POST (JSON): `message_new`, `label_status`, `history`,
`followup_due`, com `{event, type, phone, name, sessionPhone, sessionLabel,
labels, campaign, status, lastMessagePreview (≤240), ts}`.

- `campaign`: `SM1`/`OF1`/`LEAD1`/`SITE1` de etiqueta ou do código na
  primeira mensagem observada.
- `status`: mapeado das etiquetas (Em Atendimento, Em Negociação,
  Convertido, Perfil Inválido). Etiqueta desconhecida fica só em `labels`.
- `history`: linha de base ao observar pela primeira vez uma conversa já
  etiquetada (não-lida antiga não vira `message_new` retroativo).
- `label_status`: quando o conjunto de etiquetas visível muda.
- `message_new`: preview novo não lido observado na lista.
- `followup_due`: conversa em **Negociação**, última mensagem nossa há
  **2h30** sem resposta, **uma vez** por mensagem enviada.
- Dedupe/throttle de 10 min por evento idêntico e **fila offline**
  persistente (`crm-queue.json`, teto 200) com retry/backoff (máx. 8
  tentativas). Desligar a integração pausa observação e envio.

## Limitações do DOM do WhatsApp Web (sem invenção)

A observação é somente leitura da lista de conversas, no poll de health já
existente, só em sessão conectada. Sem clique, sem envio, sem mídia.

- **Telefone**: só é legível quando o contato **não está salvo** (o nome na
  lista é o número). Contato salvo mostra só o nome — sem número legível,
  **nenhum evento é enviado** (telefone nunca é inventado/adivinhado).
- **Etiquetas**: só quando o chip/título da etiqueta está visível na linha
  da lista e é uma etiqueta conhecida; etiqueta ilegível/ausente não gera
  `label_status` nem status/campanha.
- **Direção da última mensagem**: só é considerada "nossa" com ícone de
  status (✓/✓✓) ou prefixo "Você:" no preview. Direção desconhecida nunca
  dispara `followup_due` (sem falso positivo); o relógio de 2h30 conta da
  primeira observação da mensagem enviada, não do horário exibido.
- Só as ~40 conversas visíveis na lista são observadas por poll; conversa
  fora da lista não gera evento até reaparecer.
- `sessionPhone` vem do rótulo do perfil quando ele contém o número
  (ex.: "Atendimento (11) 93415-2666"); sem número no rótulo, vai vazio e
  `sessionLabel` identifica a sessão. Incluir o número no rótulo do perfil
  também faz o `&prefer=` casar com a sessão.

## Notificações

Mensagem nova notifica por sessão (título/unread + DOM), respeitando o
**modo silencioso por perfil** (Inbox unificada) também na notificação do
sistema operacional, com limite de rajada de 30 s por sessão.
