# Contribuindo — Painel Multi-sessão

Projeto proprietário, mantido pelo Leonardo Aguiar. Este guia vale para
quem for autorizado a contribuir.

## Fluxo de trabalho

- Nunca faça push direto na `main` e nunca faça merge sem aprovação do
  Leonardo para aquele merge.
- Crie uma branch a partir da `main` atual (ex.:
  `fix/auditoria-estabilizacao-v02214`), com commits pequenos e
  organizados, de preferência uma etapa por commit.
- Ao final, abra um pull request e aguarde a aprovação do Leonardo.
- Não crie tags nem publique releases automaticamente. A release da nova
  versão só é publicada depois do merge aprovado: merge do PR → tag
  `vX.Y.Z` → GitHub Release com os executáveis anexados.

## Antes de abrir o PR

- Rode `npm run check` e `npm test` — os dois precisam passar.
- Não use dados reais de clientes nos testes (só dados fictícios).
- Não enfraqueça a segurança para resolver incompatibilidades (ex.: não
  afrouxe a CSP com `unsafe-inline`/`unsafe-eval`).
- Não recrie o projeto do zero e não remova funcionalidades sem decisão
  registrada.

## Versionamento

- A versão segue o `package.json` (semântica, patch a cada correção).
- Ao subir a versão, sincronize o `default` da tag no workflow
  `.github/workflows/build-windows-release.yml` e a versão exibida no app
  (rodapé "Painel local · X.Y.Z", preenchida via `app:status`).
- O diretório `release/` é ignorado pelo git: executáveis gerados não
  entram no repositório; a distribuição é feita pela GitHub Release.
