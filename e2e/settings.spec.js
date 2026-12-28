// Testes de configurações: abrir a página, navegar para fora e voltar.
const { test, expect } = require('@playwright/test');
const { launchApp, closeApp, acceptTermsIfShown, goToPage } = require('./helpers');

test.describe('configurações', () => {
  let ctx;

  test.beforeEach(async () => {
    ctx = await launchApp();
    await acceptTermsIfShown(ctx.page);
  });

  test.afterEach(async () => {
    if (ctx) await closeApp(ctx);
  });

  test('abrir Configurações mostra a página e voltar para Visão geral funciona', async () => {
    const { page } = ctx;
    await goToPage(page, 'Configurações');
    await expect(page.getByText('PREFERÊNCIAS LOCAIS')).toBeVisible();
    await expect(page.getByText('Bloqueio por senha')).toBeVisible();

    await goToPage(page, 'Visão geral');
    await expect(page.locator('#page-title')).toHaveText('Visão geral');
    await expect(
      page.getByText('Configure seu painel em três etapas'),
    ).toBeVisible();
  });

  test('a página de Configurações expõe as preferências locais', async () => {
    const { page } = ctx;
    await goToPage(page, 'Configurações');
    await expect(
      page.getByText('Fechar janela para a bandeja do sistema'),
    ).toBeVisible();
    await expect(
      page.getByText('Ativar suspensão automática de sessões inativas'),
    ).toBeVisible();
    await expect(
      page.getByLabel(/Nova senha/i),
    ).toBeVisible();
  });
});
