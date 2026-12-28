// Auxiliares compartilhados pelos testes E2E do Painel Multi-sessão.
//
// Cada teste lança o app Electron real com um diretório de dados isolado
// (`--user-data-dir` temporário), ou seja: primeiro uso, sem contas, sem
// senha e sem termos aceitos. Nada aqui depende de login no WhatsApp.
const { _electron: electron } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Raiz do repositório = o app Electron (package.json com "main": "src/main.js").
// O Playwright NÃO assume o diretório atual como app: sem esse argumento
// ele abre a página padrão de boas-vindas do Electron, não o painel.
const APP_PATH = path.resolve(__dirname, '..');

// Senha usada SOMENTE nos testes de bloqueio. Não é credencial real:
// é criada e descartada dentro do diretório temporário de cada teste.
const TEST_LOCK_PASSWORD = 'senha-teste-123';

/**
 * Lança o app com um diretório de dados novo e devolve { app, page, userDataDir }.
 * @param {object} [options]
 * @param {string} [options.userDataDir] - reutiliza um diretório existente
 *   (ex.: para relançar o app após configurar a senha de bloqueio).
 */
async function launchApp({ userDataDir } = {}) {
  const dir =
    userDataDir ||
    fs.mkdtempSync(path.join(os.tmpdir(), 'painel-multisessao-e2e-'));
  const app = await electron.launch({
    args: [
      APP_PATH,
      `--user-data-dir=${dir}`,
      // Sem aceleração de GPU: ambiente de CI/Xvfb não tem GPU.
      '--disable-gpu',
      '--disable-dev-shm-usage',
    ],
    env: {
      ...process.env,
      ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
    },
  });
  const page = await app.firstWindow({ timeout: 60 * 1000 });
  await page.waitForLoadState('domcontentloaded');
  return { app, page, userDataDir: dir };
}

/** Fecha o app e remove o diretório de dados temporário do teste. */
async function closeApp({ app, userDataDir }) {
  try {
    await app.close();
  } catch {
    // O app pode já ter encerrado (ex.: botão "Sair do aplicativo").
  }
  if (userDataDir) {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

/**
 * Aceita o modal de termos do primeiro uso, se ele estiver visível.
 * O aceite persiste em localStorage, então um relançamento com o mesmo
 * diretório de dados não mostra o modal de novo.
 */
async function acceptTermsIfShown(page) {
  const acceptButton = page.getByRole('button', { name: 'Concordo' });
  if (await acceptButton.isVisible().catch(() => false)) {
    await acceptButton.click();
    await expectTermsDialogHidden(page);
  }
}

async function expectTermsDialogHidden(page) {
  await page.locator('#terms-dialog').waitFor({ state: 'hidden', timeout: 10 * 1000 });
}

/** Vai para uma página da navegação lateral e aguarda o título mudar. */
async function goToPage(page, name) {
  await page.getByRole('button', { name, exact: true }).first().click();
  await page.locator('#page-title', { hasText: name }).waitFor({ timeout: 10 * 1000 });
}

module.exports = {
  TEST_LOCK_PASSWORD,
  launchApp,
  closeApp,
  acceptTermsIfShown,
  expectTermsDialogHidden,
  goToPage,
};
