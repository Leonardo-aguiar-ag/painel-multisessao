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
