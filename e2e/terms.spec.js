// Testes do modal de termos/disclaimer do primeiro uso (Fase 1, item 12):
// o aceite é registrado e dispensa o modal nos próximos usos.
const { test, expect } = require('@playwright/test');
const {
  launchApp,
  closeApp,
  acceptTermsIfShown,
} = require('./helpers');

test.describe('termos do primeiro uso', () => {
  test('o modal de termos aparece no primeiro uso', async () => {
    const ctx = await launchApp();
    try {
      const { page } = ctx;
      const dialog = page.locator('#terms-dialog');
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByText('Antes de começar'),
      ).toBeVisible();
      await expect(
        dialog.getByText('não é afiliado ao WhatsApp ou à Meta'),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Concordo' }),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Sair do aplicativo' }),
      ).toBeVisible();
    } finally {
      await closeApp(ctx);
    }
  });

  test('aceitar os termos dispensa o modal e o aceite persiste no relançamento', async () => {
    const first = await launchApp();
    const { userDataDir } = first;
    try {
      await acceptTermsIfShown(first.page);
      await expect(first.page.locator('#terms-dialog')).toBeHidden();
      await expect(
        first.page.getByText('Termos aceitos. Bom uso do painel.'),
      ).toBeVisible();
    } finally {
      await first.app.close();
    }

    // Relança com o MESMO diretório de dados: o aceite deve persistir.
    const second = await launchApp({ userDataDir });
    try {
      // Aguarda a inicialização concluir (onboarding visível) antes de
      // afirmar que o modal não voltou: o modal só aparece durante o init.
      await expect(
        second.page.getByText('Configure seu painel em três etapas'),
      ).toBeVisible();
      await expect(second.page.locator('#terms-dialog')).toBeHidden();
      await expect(second.page.locator('.app-shell')).toBeVisible();
    } finally {
      await closeApp(second);
    }
  });
});
