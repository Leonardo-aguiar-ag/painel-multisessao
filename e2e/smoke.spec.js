// Testes de fumaça: o app abre, mostra a janela principal e o estado de
// primeiro uso (sem contas, sem login no WhatsApp).
const { test, expect } = require('@playwright/test');
const { launchApp, closeApp, acceptTermsIfShown } = require('./helpers');

test.describe('fumaça — abertura do app', () => {
  let ctx;

  test.beforeEach(async () => {
    ctx = await launchApp();
  });

  test.afterEach(async () => {
    if (ctx) await closeApp(ctx);
  });

  test('o app abre e mostra a janela principal', async () => {
    const { page } = ctx;
    await expect(page).toHaveTitle('Painel Multi-sessão');
    // Estrutura principal: barra lateral, topo e área de conteúdo.
    await expect(page.locator('.app-shell')).toBeVisible();
    await expect(page.locator('.sidebar')).toBeVisible();
    await expect(page.locator('#topbar')).toBeVisible();
    await expect(page.locator('#page-content')).toBeVisible();
    // Sem contas cadastradas, o contador da navegação mostra 0.
    await expect(page.locator('#nav-account-count')).toHaveText('0');
  });

  test('sem contas, o onboarding de boas-vindas aparece', async () => {
    const { page } = ctx;
    await acceptTermsIfShown(page);
    await expect(
      page.getByText('Configure seu painel em três etapas'),
    ).toBeVisible();
    await expect(page.getByText('Adicionar perfil')).toBeVisible();
    await expect(page.getByText('Parear WhatsApp')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Começar onboarding' }),
    ).toBeVisible();
  });

  test('dispensar o onboarding esconde o cartão de boas-vindas', async () => {
    const { page } = ctx;
    await acceptTermsIfShown(page);
    await page.getByRole('button', { name: 'Agora não' }).click();
    await expect(
      page.getByText('Configure seu painel em três etapas'),
    ).toBeHidden();
    // A visão geral continua utilizável depois da dispensa.
    await expect(page.locator('#page-title')).toHaveText('Visão geral');
  });

  test('Ctrl+1 não quebra o app sem sessões', async () => {
    const { page, app } = ctx;
    await acceptTermsIfShown(page);
    await page.keyboard.press('Control+1');
    // O app segue vivo: janela aberta, título intacto e renderer respondendo.
    await expect(page).toHaveTitle('Painel Multi-sessão');
    await expect(page.locator('.app-shell')).toBeVisible();
    const title = await page.evaluate(() => document.title);
    expect(title).toBe('Painel Multi-sessão');
    // O atalho sozinho não abre nenhuma janela extra.
    expect(app.windows()).toHaveLength(1);
  });

  test('Ctrl+K abre a paleta de comandos e Esc fecha', async () => {
    const { page } = ctx;
    await acceptTermsIfShown(page);
    await page.keyboard.press('Control+k');
    await expect(page.locator('#command-dialog')).toBeVisible();
    await expect(page.getByText('Paleta de comandos')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#command-dialog')).toBeHidden();
  });
});
