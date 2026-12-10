const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { MAX_RECOVERY_ATTEMPTS, recoveryDelay, canRecover, isTransientNavigationError, safeReadClipboardText, isLikelyBlankFrame, isConversationPaneBlank, describeConversationBlank, boundsEqual, isUrlPasteShortcut, shouldSwitchToDesktopOnUrlPaste, LONG_URL_REFRESH_THRESHOLD, isLongHttpUrl, shouldRefreshAfterLongUrlPaste, shouldCheckBlankPaneAfterUrlPaste, shouldReloadBlankPane, recordBlankPaneReload, decideBlankPaneAction, attributeMemoryByPid, WA_HEALTH_SELECTORS, buildWhatsAppHealthCheckScript, decideWhatsAppHealth, restoreSessionsInBatches } = require('../src/session-health');
test('leitura segura do clipboard preserva strings exatamente e neutraliza falhas', () => {
  const value = 'https://example.test/path?a=1&b=2#';
  assert.equal(safeReadClipboardText(() => value), value);
  assert.equal(safeReadClipboardText(() => undefined), '');
  assert.equal(safeReadClipboardText(() => ({ text: value })), '');
  assert.equal(safeReadClipboardText(() => { throw new Error('clipboard unavailable'); }), '');
  assert.equal(safeReadClipboardText(null), '');
});
test('frame uniforme preto é detectado sem classificar conteúdo visível como preto', () => {
  const black = Buffer.alloc(64 * 64 * 4, 0);
  for (let i = 3; i < black.length; i += 4) black[i] = 255;
  const visible = Buffer.from(black);
  for (let i = 0; i < visible.length; i += 4) { visible[i] = 120; visible[i + 1] = 150; visible[i + 2] = 180; visible[i + 3] = 255; }
  assert.equal(isLikelyBlankFrame({ width: 64, height: 64, pixels: black }), true);
  assert.equal(isLikelyBlankFrame({ width: 64, height: 64, pixels: visible }), false);
  assert.equal(isLikelyBlankFrame({ width: 0, height: 0, pixels: black }), false);
});
test('reconexão automática usa backoff limitado e para após cinco tentativas', () => {
  assert.equal(canRecover(1), true);
  assert.equal(canRecover(MAX_RECOVERY_ATTEMPTS), true);
  assert.equal(canRecover(MAX_RECOVERY_ATTEMPTS + 1), false);
  assert.equal(recoveryDelay(1), 1500);
  assert.equal(recoveryDelay(5), 7500);
  assert.equal(recoveryDelay(50), 7500);
});

test('ERR_FAILED (-2) é tratado como falha transitória de navegação', () => {
  assert.equal(isTransientNavigationError(-2), true);
  assert.equal(isTransientNavigationError(-3), false);
  assert.equal(isTransientNavigationError(-105), false);
});

test('colagem de URL pode restaurar a área completa da conversa', () => {
  assert.equal(isUrlPasteShortcut({ type: 'keyDown', key: 'V', control: true }, 'https://exemplo.com/proposta'), true);
  assert.equal(isUrlPasteShortcut({ type: 'keyDown', key: 'V', control: true }, 'texto comum'), false);
  assert.equal(isUrlPasteShortcut({ type: 'keyDown', key: 'V', control: true, shift: true }, 'https://exemplo.com'), false);
});

test('troca para o modo computador só quando cola URL fora do modo computador', () => {
  const paste = { type: 'keyDown', key: 'V', control: true };
  assert.equal(shouldSwitchToDesktopOnUrlPaste(paste, 'https://exemplo.com/proposta', 'mobile'), true);
  assert.equal(shouldSwitchToDesktopOnUrlPaste(paste, 'https://exemplo.com/proposta', 'desktop'), false);
  assert.equal(shouldSwitchToDesktopOnUrlPaste(paste, 'texto comum', 'mobile'), false);
  assert.equal(shouldSwitchToDesktopOnUrlPaste({ type: 'keyDown', key: 'V', control: true, shift: true }, 'https://exemplo.com', 'mobile'), false);
});

test('URLs longas HTTP(S) são identificadas sem aceitar texto comum ou outros protocolos', () => {
  const longUrl = 'https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=1524724069485732&business_id=1449148790504902&nav_entry_point=ads_ecosystem_navigation_menu&nav_source=ads_manager#';
  assert.equal(LONG_URL_REFRESH_THRESHOLD, 100);
  assert.equal(isLongHttpUrl(longUrl), true);
  assert.equal(isLongHttpUrl('https://vercel.com/amels1/hapvida-saude/analytics?group_by=path&tab=bounceRate&source_type=utm&search_param=utm_content'), true);
  assert.equal(isLongHttpUrl('https://github.com/Leonardo-aguiar-ag/painel-multisessao?tab=License-1-ov-file'), false);
  assert.equal(isLongHttpUrl('https://exemplo.com/curto'), false);
  assert.equal(isLongHttpUrl('javascript:alert(1)'.padEnd(180, 'x')), false);
  assert.equal(isLongHttpUrl('x'.repeat(200)), false);
});
test('colagem de URL longa agenda atualização visual sem depender da troca de layout', () => {
  const paste = { type: 'keyDown', key: 'V', control: true };
  const longUrl = 'https://vercel.com/amels1/hapvida-saude/analytics?group_by=path&tab=bounceRate&source_type=utm&search_param=utm_content';
  assert.equal(shouldRefreshAfterLongUrlPaste(paste, longUrl), true);
  assert.equal(shouldRefreshAfterLongUrlPaste(paste, 'https://exemplo.com/curto'), false);
  assert.equal(shouldRefreshAfterLongUrlPaste({ ...paste, shift: true }, longUrl), false);
});
test('memória é atribuída por conta pelo pid do renderer, sem repetir o mesmo valor', () => {
  const metrics = [
    { pid: 101, type: 'Renderer', memoryMb: 120 },
    { pid: 202, type: 'Renderer', memoryMb: 300 },
    { pid: 303, type: 'Browser', memoryMb: 90 },
  ];
  const result = attributeMemoryByPid(metrics, new Map([['conta-a', 101], ['conta-b', 202]]));
  assert.deepEqual(result['conta-a'], { memoryMb: 120, shared: false, sharedWith: [] });
  assert.deepEqual(result['conta-b'], { memoryMb: 300, shared: false, sharedWith: [] });
});

test('processo renderer compartilhado entre duas contas é dividido e marcado, nunca integral para cada uma', () => {
  const metrics = [{ pid: 101, type: 'Renderer', memoryMb: 200 }];
  const result = attributeMemoryByPid(metrics, { 'conta-a': 101, 'conta-b': 101 });
  assert.deepEqual(result['conta-a'], { memoryMb: 100, shared: true, sharedWith: ['conta-b'] });
  assert.deepEqual(result['conta-b'], { memoryMb: 100, shared: true, sharedWith: ['conta-a'] });
});

test('conta sem view, pid inválido ou métrica ausente devolve null em vez de valor inventado', () => {
  const metrics = [{ pid: 101, type: 'Renderer', memoryMb: 120 }];
  const result = attributeMemoryByPid(metrics, new Map([['conta-a', 101], ['conta-sem-processo', 999], ['conta-pid-invalido', -1]]));
  assert.equal(result['conta-a'].memoryMb, 120);
  assert.equal(result['conta-sem-processo'], null);
  assert.equal(result['conta-pid-invalido'], null);
  // Conta sem view nem aparece no mapa de pids: o main preenche com null.
  assert.equal(attributeMemoryByPid(metrics, new Map())['conta-ausente'], undefined);
});

test('seletores do health check são centralizados, congelados e cobrem QR/lista/mensagens', () => {
  assert.equal(Object.isFrozen(WA_HEALTH_SELECTORS), true);
  for (const group of Object.values(WA_HEALTH_SELECTORS)) assert.equal(Object.isFrozen(group), true);
  assert.ok(WA_HEALTH_SELECTORS.chatList.includes('[data-testid="chat-list"]'));
  assert.ok(WA_HEALTH_SELECTORS.chatList.includes('#pane-side'));
  assert.ok(WA_HEALTH_SELECTORS.messageIn.some((sel) => sel.includes('.message-in')));
  assert.ok(WA_HEALTH_SELECTORS.cellFrame.includes('[data-testid="cell-frame-container"]'));
  assert.ok(WA_HEALTH_SELECTORS.unreadBadge.some((sel) => sel.includes('unread')));
});

test('script do health check é gerado a partir dos seletores centralizados e é JS válido', () => {
  const script = buildWhatsAppHealthCheckScript();
  // O JSON embutido no script, decodificado, deve ser exatamente a
  // constante centralizada (as aspas vão escapadas no texto do script).
  const embedded = script.match(/const S = (\{.*\});$/m)?.[1];
  assert.ok(embedded, 'script deve embutir os seletores como JSON');
  assert.deepEqual(JSON.parse(embedded), JSON.parse(JSON.stringify(WA_HEALTH_SELECTORS)));
  assert.doesNotThrow(() => new Function(script));
});

test('decisão do health check: QR vence, depois lista de conversas, senão ready', () => {
  assert.equal(decideWhatsAppHealth({ qr: true, chatList: true }), 'qr');
  assert.equal(decideWhatsAppHealth({ qr: true, chatList: false }), 'qr');
  assert.equal(decideWhatsAppHealth({ qr: false, chatList: true }), 'connected');
  assert.equal(decideWhatsAppHealth({ qr: false, chatList: false }), 'ready');
  assert.equal(decideWhatsAppHealth({}), 'ready');
  assert.equal(decideWhatsAppHealth(null), 'ready');
  assert.equal(decideWhatsAppHealth(undefined), 'ready');
});

test('main.js não duplica seletores do WhatsApp Web em literal: usa o gerador centralizado', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src/main.js'), 'utf8');
  assert.ok(main.includes('buildWhatsAppHealthCheckScript()'), 'main deve chamar o gerador de script');
  assert.ok(main.includes('decideWhatsAppHealth(detected)'), 'main deve usar a decisão centralizada');
  assert.ok(main.includes("session_health_no_match"), 'main deve registrar quando nenhum seletor casa');
  for (const group of Object.values(WA_HEALTH_SELECTORS)) {
    for (const selector of group) assert.ok(!main.includes(selector), `main.js não deve conter o literal ${selector}`);
  }
});

test('restauração em lotes respeita a concorrência de 3 aberturas por vez', async () => {
  const accounts = Array.from({ length: 7 }, (_, i) => ({ id: `conta-${i + 1}` }));
  let inFlight = 0;
  let maxInFlight = 0;
  const openFn = async () => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 10));
    inFlight--;
    return { ok: true };
  };
  const summary = await restoreSessionsInBatches(accounts, openFn, 3);
  assert.equal(maxInFlight, 3);
  assert.equal(summary.ok, true);
  assert.deepEqual(summary.restored, accounts.map((account) => account.id));
  assert.deepEqual(summary.failed, []);
});

test('restauração em lotes resume falhas por conta sem abortar as demais', async () => {
  const accounts = [{ id: 'ok-1' }, { id: 'falha-1' }, { id: 'ok-2' }, { id: 'falha-2' }];
  const openFn = async (account) => {
    if (account.id === 'falha-1') return { ok: false, reason: 'timeout' };
    if (account.id === 'falha-2') throw new Error('view destruída');
    return { ok: true };
  };
  const summary = await restoreSessionsInBatches(accounts, openFn, 3);
  assert.equal(summary.ok, false);
  assert.deepEqual(summary.restored, ['ok-1', 'ok-2']);
  assert.deepEqual(summary.failed, [{ id: 'falha-1', reason: 'timeout' }, { id: 'falha-2', reason: 'view destruída' }]);
});

test('restauração em lotes com lista vazia devolve resumo de sucesso vazio', async () => {
  const summary = await restoreSessionsInBatches([], async () => ({ ok: true }), 3);
  assert.deepEqual(summary, { ok: true, restored: [], failed: [] });
});

test('main.js restaura com concorrência limitada e registra o bloqueio por autoSuspendInactive', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src/main.js'), 'utf8');
  assert.ok(main.includes('restoreSessionsInBatches(readAccounts()'), 'main deve usar o restaurador em lotes');
  assert.ok(!main.includes('setTimeout(resolve, 500)'), 'main não deve mais ter o intervalo sequencial de 500 ms');
  assert.ok(main.includes("restore_saved_sessions_blocked"), 'main deve registrar o bloqueio da restauração');
  assert.ok(main.includes("reason: 'auto_suspend_active'"), 'main deve devolver o motivo do bloqueio');
});

test('colagem de URL agenda o redimensionamento e cobre o menu contextual', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src/main.js'), 'utf8');
  assert.ok(main.includes('scheduleDesktopLayoutAfterUrlPaste'), 'main deve centralizar a troca de layout após colar');
  assert.ok(main.includes("view.webContents.on('context-menu'"), 'main deve tratar colagem pelo menu contextual');
  assert.ok(main.includes('}, 350);'), 'a troca deve aguardar a prévia do link');
  assert.ok(main.includes("'layout-updated'"), 'main deve sincronizar o layout automático com o renderer');
  assert.ok(!main.includes("viewLayout.mode === 'desktop' || !view"), 'a correção deve recalcular limites mesmo se o modo já estiver como desktop');
});

test('limites da sessão são reaplicados após o carregamento e enquanto a Central está visível', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src/main.js'), 'utf8');
  assert.ok(main.includes('workspaceBoundsTimer'), 'main deve manter um reconciliador de limites');
  assert.ok(main.includes('setInterval(() => { if (workspaceVisible) updateViewBounds(); }, 500)'), 'main deve reaplicar limites durante a conversa');
  assert.ok(main.includes("did-finish-load', async () => { sessionRecoveryAttempts.delete(id); updateViewBounds();"), 'main deve reaplicar limites após o carregamento');
});

test('before-quit aguarda o flush de accounts.json antes de sair (B-07)', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src/main.js'), 'utf8');
  const handler = main.match(/app\.on\('before-quit'[\s\S]*?\n\}\);/)?.[0];
  assert.ok(handler, 'main deve ter handler de before-quit');
  assert.ok(handler.includes('event.preventDefault()'), 'before-quit deve adiar a saída para aguardar o flush');
  assert.ok(handler.includes('flushAccountsWrites()'), 'before-quit deve aguardar o flush');
  assert.ok(handler.includes('app.quit()'), 'before-quit deve retomar a saída após o flush');
  assert.ok(handler.includes('appQuitting'), 'before-quit deve ter guarda contra loop');
  assert.ok(handler.includes('cleanupBeforeQuit()'), 'before-quit deve manter a limpeza de timers/floater');
  assert.ok(!handler.includes('void flushAccountsWrites()'), 'before-quit não deve descartar o flush sem await');
  // O debounce de 120 ms continua existindo; é a janela que o flush cobre.
  assert.ok(main.includes('}, 120)'), 'writeAccounts deve manter o debounce de 120 ms');
  const cleanup = main.match(/function cleanupBeforeQuit\(\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(cleanup, 'main deve ter cleanupBeforeQuit');
  assert.ok(cleanup.includes('clearInterval(memoryGuardTimer)'), 'limpeza deve parar o guard de memória');
  assert.ok(cleanup.includes('clearInterval(idleGuardTimer)'), 'limpeza deve parar o guard de ociosidade');
  assert.ok(cleanup.includes('reminderFloaterWindow.destroy()'), 'limpeza deve destruir o floater');
});

test('main reconcilia a superfície da WebContentsView após colar URL longa em etapas', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src/main.js'), 'utf8');
  assert.ok(main.includes('scheduleWhatsAppViewRefreshAfterLongUrlPaste'));
  assert.ok(main.includes("typeof view.webContents.invalidate === 'function'"));
  assert.ok(main.includes('reattachWhatsAppViewForCompositor'));
  assert.ok(main.includes('mainWindow.contentView.removeChildView(view)'));
  assert.ok(main.includes('mainWindow.contentView.addChildView(view)'));
  assert.equal(main.includes('view.setVisible(false)'), false);
  assert.equal(main.includes('view.setVisible(true)'), false);
  assert.ok(main.includes('const delays = [450, 1200, 2400]'));
  assert.ok(main.includes('shouldRefreshAfterLongUrlPaste(input, clipboardText)'));
  assert.ok(main.includes('isLongHttpUrl(clipboardText)'));
  assert.ok(main.includes("window.dispatchEvent(new Event('resize'))"));
  assert.ok(main.includes('view.webContents.capturePage()'));
  assert.ok(main.includes('whatsapp_black_pane_reload_suppressed'));
  assert.equal(main.includes('await view.webContents.reload()'), false);
});

// Reprodução do print de 09/12/2026 (0.22.22): a lista de conversas está
// viva à esquerda e o painel da conversa está preto à direita. O detector
// de frame inteiro não enxerga esse estado — a lista derruba a proporção
// de pixels escuros abaixo de 98,5% — e o reload de último recurso nunca
// dispara. A detecção por região existe para esse estado.
function buildTestFrame(width, height, paint) {
  const pixels = Buffer.alloc(width * height * 4, 0);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      const color = paint(x, y);
      pixels[offset] = color[0]; pixels[offset + 1] = color[1]; pixels[offset + 2] = color[2]; pixels[offset + 3] = color[3];
    }
  }
  return { width, height, pixels };
}
test('conversa preta com lista visível: frame inteiro não detecta, região da conversa detecta', () => {
  const frame = buildTestFrame(200, 120, (x) => (x < 70 ? [120, 150, 180, 255] : [0, 0, 0, 255]));
  assert.equal(isLikelyBlankFrame(frame), false);
  assert.equal(isConversationPaneBlank(frame), true);
});
test('frame inteiro preto é detectado pelo teste de frame inteiro, não pelo de região', () => {
  const frame = buildTestFrame(64, 64, () => [0, 0, 0, 255]);
  assert.equal(isLikelyBlankFrame(frame), true);
  assert.equal(isConversationPaneBlank(frame), false);
  assert.equal(isLikelyBlankFrame(frame) || isConversationPaneBlank(frame), true);
});
test('painel da conversa pintado no tema escuro (#0b141a) não é confundido com frame preto', () => {
  const frame = buildTestFrame(200, 120, (x) => (x < 70 ? [120, 150, 180, 255] : [26, 20, 11, 255]));
  assert.equal(isLikelyBlankFrame(frame), false);
  assert.equal(isConversationPaneBlank(frame), false);
});
test('conversa com conteúdo visível não é detectada como preta', () => {
  const frame = buildTestFrame(200, 120, (x, y) => (x < 70 ? [120, 150, 180, 255] : (y % 16 < 8 ? [200, 200, 200, 255] : [26, 20, 11, 255])));
  assert.equal(isConversationPaneBlank(frame), false);
});
test('frames inválidos ou pequenos não disparam detecção de conversa preta', () => {
  assert.equal(isConversationPaneBlank({ width: 0, height: 0, pixels: Buffer.alloc(0) }), false);
  assert.equal(isConversationPaneBlank({ width: 10, height: 10, pixels: Buffer.alloc(400, 0) }), false);
  assert.equal(isConversationPaneBlank({}), false);
});
test('boundsEqual compara limites por valor exato', () => {
  assert.equal(boundsEqual({ x: 0, y: 0, width: 100, height: 100 }, { x: 0, y: 0, width: 100, height: 100 }), true);
  assert.equal(boundsEqual({ x: 0, y: 0, width: 100, height: 100 }, { x: 1, y: 0, width: 100, height: 100 }), false);
  assert.equal(boundsEqual({ x: 0, y: 0, width: 100, height: 100 }, { x: 0, y: 0, width: 99, height: 100 }), false);
  assert.equal(boundsEqual({ x: 0, y: 0, width: 100, height: 100 }, {}), false);
});
test('main.js usa detecção por região na recuperação após colar URL longa e só reaplica limites que mudaram', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src/main.js'), 'utf8');
  assert.ok(main.includes('isConversationPaneBlank'), 'main deve detectar a conversa preta por região');
  assert.ok(main.includes("region: conversationBlank ? 'conversation' : 'full'"), 'main deve registrar qual região estava preta');
  assert.ok(main.includes('boundsEqual'), 'main deve comparar limites antes de reaplicar');
});

// URL exata da Affix (print de 09/12/2026, 0.22.23): 95 caracteres — abaixo
// do limiar de 100 de LONG_URL_REFRESH_THRESHOLD. Por isso a pipeline de
// recuperação da 0.22.23 nunca engajava para ela: isLongHttpUrl devolvia
// false e scheduleWhatsAppViewRefreshAfterLongUrlPaste nunca rodava.
const AFFIX_URL = 'https://hannah-affix-contratar.kuint.com.br/adesao/01a25668-6090-761b-8b19-d44906b60653/sucesso';
test('URL da Affix tem 95 caracteres e não é "longa" pelo limiar antigo, mas dispara a verificação de painel preto', () => {
  const paste = { type: 'keyDown', key: 'V', control: true };
  assert.equal(AFFIX_URL.length, 95);
  assert.equal(isLongHttpUrl(AFFIX_URL), false);
  assert.equal(shouldRefreshAfterLongUrlPaste(paste, AFFIX_URL), false);
  assert.equal(shouldCheckBlankPaneAfterUrlPaste(paste, AFFIX_URL), true);
  assert.equal(shouldCheckBlankPaneAfterUrlPaste(paste, 'texto comum'), false);
  assert.equal(shouldCheckBlankPaneAfterUrlPaste({ ...paste, shift: true }, AFFIX_URL), false);
  assert.equal(shouldCheckBlankPaneAfterUrlPaste(paste, 'https://exemplo.com/curto'), true);
});

// Print novo da 0.22.23 (medido do JPEG): a conversa é uniformemente
// #1d1f1e (brilho ~30), sem cabeçalho, mensagens ou caixa de digitação; a
// lista está viva. O detector de preto puro (≤18) não enxerga esse tom —
// 99,65% dos pixels da conversa têm brilho ≤32 — então a detecção por
// uniformidade na faixa (22, 40] é o que cobre esse estado.
test('painel da conversa uniformemente #1d1f1e (print novo) é detectado, sem confundir com o fundo normal #0b141a', () => {
  const frame = buildTestFrame(400, 240, (x) => (x < 140 ? [120, 150, 180, 255] : [29, 31, 30, 255]));
  assert.equal(isLikelyBlankFrame(frame), false);
  assert.equal(isConversationPaneBlank(frame), true);
  assert.equal(describeConversationBlank(frame), 'uniform-dark');
  const normalBackground = buildTestFrame(400, 240, (x) => (x < 140 ? [120, 150, 180, 255] : [26, 20, 11, 255]));
  assert.equal(isConversationPaneBlank(normalBackground), false);
  assert.equal(describeConversationBlank(normalBackground), null);
});
test('conversa vazia normal (cabeçalho + fundo + caixa de texto) e conversa com mensagens não são detectadas como painel preto', () => {
  const emptyChat = buildTestFrame(800, 600, (x, y) => {
    if (x < 280) return [120, 150, 180, 255];
    if (y < 55) return [51, 44, 32, 255];
    if (y > 545) return [66, 57, 42, 255];
    return [26, 20, 11, 255];
  });
  assert.equal(isConversationPaneBlank(emptyChat), false);
  assert.equal(describeConversationBlank(emptyChat), null);
  const normalChat = buildTestFrame(800, 600, (x, y) => {
    if (x < 280) return [120, 150, 180, 255];
    if (y < 55) return [51, 44, 32, 255];
    if (y > 545) return [66, 57, 42, 255];
    if (x > 360 && x < 560 && y > 150 && y < 210) return [200, 200, 200, 255];
    if (x > 420 && x < 640 && y > 300 && y < 360) return [180, 220, 190, 255];
    return [26, 20, 11, 255];
  });
  assert.equal(isConversationPaneBlank(normalChat), false);
  assert.equal(describeConversationBlank(normalChat), null);
});
test('conversa preta pura continua detectada como black e a lista viva é exigida', () => {
  const frame = buildTestFrame(400, 240, (x) => (x < 140 ? [120, 150, 180, 255] : [0, 0, 0, 255]));
  assert.equal(isConversationPaneBlank(frame), true);
  assert.equal(describeConversationBlank(frame), 'black');
  const allDark = buildTestFrame(400, 240, () => [29, 31, 30, 255]);
  assert.equal(isConversationPaneBlank(allDark), false);
});
test('trava de reload do painel preto: no máximo 3 reloads em 10 minutos por conta', () => {
  const now = Date.now();
  const tenMinutes = 10 * 60 * 1000;
  assert.equal(shouldReloadBlankPane([], now), true);
  assert.equal(shouldReloadBlankPane([now, now], now), true);
  assert.equal(shouldReloadBlankPane([now, now, now], now), false);
  assert.equal(shouldReloadBlankPane([now, now, now, now], now), false);
  assert.equal(shouldReloadBlankPane([now - tenMinutes - 1000, now - tenMinutes - 1000, now - tenMinutes - 1000], now), true);
  assert.equal(shouldReloadBlankPane([now - tenMinutes + 1000, now - tenMinutes + 1000, now - tenMinutes + 1000], now), false);
  const recorded = recordBlankPaneReload([now - tenMinutes - 1000], now);
  assert.deepEqual(recorded, [now]);
  assert.equal(shouldReloadBlankPane(recordBlankPaneReload(recorded, now + 1000), now + 1000), true);
  assert.equal(shouldReloadBlankPane(recordBlankPaneReload(recordBlankPaneReload(recorded, now + 1000), now + 2000), now + 2000), false);
});
test('decisão da recuperação do painel preto: repintura primeiro, reload só se continuar preto e dentro da trava', () => {
  assert.equal(decideBlankPaneAction({ blank: false }), 'ok');
  assert.equal(decideBlankPaneAction({ blank: true }), 'repaint');
  assert.equal(decideBlankPaneAction({ blank: true, blankAfterRepaint: false }), 'repainted');
  assert.equal(decideBlankPaneAction({ blank: true, blankAfterRepaint: true, reloadAllowed: true }), 'reload');
  assert.equal(decideBlankPaneAction({ blank: true, blankAfterRepaint: true, reloadAllowed: false }), 'exhausted');
});
test('main.js verifica o painel preto na carga, ao exibir e por watchdog, sem reload destrutivo', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src/main.js'), 'utf8');
  assert.ok(main.includes('scheduleBlackPaneCheck'), 'main deve agendar a verificação do painel preto');
  assert.ok(main.includes("scheduleBlackPaneCheck(id, view, 'load'"), 'main deve verificar na carga');
  assert.ok(main.includes("scheduleBlackPaneCheck(id, view, 'visible'"), 'main deve verificar ao exibir a sessão');
  assert.ok(main.includes("verifyWhatsAppPane(id, view, 'poll')"), 'main deve ter watchdog lento da vista ativa');
  assert.ok(main.includes('BLACK_PANE_WATCHDOG_INTERVAL_MS = 30000'), 'watchdog deve ser lento (30 s), não o polling de 7 s');
  assert.ok(main.includes('startBlackPaneWatchdog(id, view)'), 'main deve iniciar o watchdog ao criar a vista');
  assert.ok(main.includes('shouldCheckBlankPaneAfterUrlPaste(input, clipboardText)'), 'main deve verificar o painel após colar qualquer URL');
  assert.ok(main.includes('isHttpUrl(clipboardText)'), 'main deve cobrir colagem de URL curta pelo menu contextual');
  assert.ok(main.includes('whatsapp_black_pane_repaint_attempt'), 'main deve tentar repintura leve');
  assert.ok(main.includes('whatsapp_black_pane_repaint_recovered'), 'main deve registrar quando a repintura resolve');
  assert.ok(main.includes('whatsapp_black_pane_reload_suppressed'), 'main deve impedir reload automático do painel preto');
  assert.ok(!main.includes('whatsapp_long_url_black_frame_reload'), 'painel preto não deve recarregar a página');
  assert.ok(!main.includes('await view.webContents.reload()'), 'a recuperação visual não deve chamar reload');
  assert.ok(main.includes("verifyWhatsAppPane(accountId, view, 'paste')"), 'o fluxo de paste deve registrar o gatilho paste');
  assert.ok(main.includes('decideBlankPaneAction'), 'main deve usar a máquina de estados da recuperação');
  assert.ok(main.includes('clearBlackPaneTimers(id)'), 'main deve limpar os timers do painel preto ao suspender/remover');
  assert.ok(main.includes("logs', 'painel.log'"), 'main deve gravar o log em arquivo sob userData');
  assert.ok(main.includes('logFilePath: getLogFilePath()'), 'main deve expor o caminho do log no app:status');
});
