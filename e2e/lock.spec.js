// Testes do bloqueio por senha (app-lock):
// - sem senha configurada, o app abre direto, sem tela de bloqueio;
// - com senha configurada nas Configurações, o relançamento exige a senha;
//   senha errada é recusada e a certa desbloqueia.
//
// A senha usada aqui é criada e descartada dentro do diretório temporário
// de cada teste; não há credencial real envolvida.
const { test, expect } = require('@playwright/test');
const {
  TEST_LOCK_PASSWORD,
  launchApp,
  closeApp,
  acceptTermsIfShown,
  goToPage,
} = require('./helpers');

test.describe('bloqueio por senha', () => {
  test('sem senha configurada, o app abre sem tela de bloqueio', async () => {
    const ctx = await launchApp();
    try {
      await acceptTermsIfShown(ctx.page);
      await expect(
        ctx.page.getByText('Configure seu painel em três etapas'),
      ).toBeVisible();
      await expect(
        ctx.page.getByText('Painel bloqueado'),
      ).toBeHidden();
    } finally {
      await closeApp(ctx);
    }
  });

  test('com senha configurada, o relançamento exige a senha para entrar', async () => {
    const first = await launchApp();
    const { userDataDir } = first;
    try {
      await acceptTermsIfShown(first.page);
      await goToPage(first.page, 'Configurações');
      await first.page.getByLabel(/Nova senha/i).fill(TEST_LOCK_PASSWORD);
      await first.page
        .getByRole('button', { name: 'Salvar bloqueio' })
        .click();
      await expect(
        first.page.getByText('Bloqueio por senha ativado.'),
      ).toBeVisible();
      await expect(
        first.page.getByText('Bloqueio configurado'),
      ).toBeVisible();
    } finally {
      // Fecha o app MANTENDO o diretório de dados (a senha persiste nele).
      await first.app.close();
    }

    const second = await launchApp({ userDataDir });
    try {
      const { page } = second;
      // A tela de bloqueio aparece no lugar do conteúdo do painel.
      await expect(page.getByText('Painel bloqueado')).toBeVisible();
      await expect(page.getByText('Informe a senha para continuar.')).toBeVisible();
      const passwordInput = page.locator('#unlock-password');
      await expect(passwordInput).toBeVisible();

      // Senha errada: recusada e o bloqueio continua.
      await passwordInput.fill('senha-errada-123');
      await page.getByRole('button', { name: 'Desbloquear' }).click();
      await expect(page.getByText(/Senha incorreta/)).toBeVisible();
      await expect(page.getByText('Painel bloqueado')).toBeVisible();

      // Senha certa: desbloqueia e o painel carrega normalmente.
      await passwordInput.fill(TEST_LOCK_PASSWORD);
      await page.getByRole('button', { name: 'Desbloquear' }).click();
      await expect(page.getByText('Painel desbloqueado.')).toBeVisible();
      await expect(
        page.getByText('Configure seu painel em três etapas'),
      ).toBeVisible();
      await expect(page.getByText('Painel bloqueado')).toBeHidden();
    } finally {
      await closeApp(second);
    }
  });
});
