/**
 * Testes de ESPECIFICAÇÃO de src/app-lock.js (M-04, Fase 3.1).
 *
 * Estes testes descrevem o comportamento especificado no diagnóstico
 * (docs/auditoria-diagnostico.md, §6 Fase 3.1) e ainda NÃO implementado
 * neste clone — a Fase 3 o implementa em paralelo em outro clone. Até a
 * integração, estes testes FALHAM de propósito e funcionam como detector.
 *
 * Contrato especificado (e assumido aqui):
 *   - Senha mínima de 8 caracteres: configure() com menos de 8 rejeita
 *     com `{ ok: false, reason: 'password_too_short' }`; com 8 aceita.
 *   - Limitação de tentativas: após N falhas CONSECUTIVAS de verify()
 *     (N <= 10 — o número exato fica a critério da Fase 3), o bloqueio
 *     entra em vigor e verify() passa a devolver `{ ok: false, reason }`
 *     com reason indicando bloqueio ('locked', 'too_many_attempts',
 *     'blocked', ...); a senha CORRETA também é rejeitada enquanto durar
 *     o bloqueio.
 *   - O bloqueio é TEMPORÁRIO: expira em no máximo 10 minutos (tempo
 *     simulado com `t.mock.timers`, que avança setTimeout e Date) e a
 *     senha correta volta a funcionar.
 *   - Um verify() com sucesso zera o contador: após um acerto, são
 *     necessárias as mesmas N falhas para bloquear de novo.
 *
 * Interpretação registrada: o diagnóstico admite "atraso progressivo
 * e/ou bloqueio temporário". Estes testes codificam a variante
 * BLOQUEIO TEMPORÁRIO (a mais comum); se a Fase 3 implementar apenas
 * atraso progressivo sem bloqueio, o teste 2 sinalizará a divergência
 * e o contrato deverá ser alinhado com o Leonardo.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAppLock } = require('../src/app-lock');

const identityStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value) => Buffer.from(value, 'utf8'),
  decryptString: (value) => Buffer.from(value).toString('utf8'),
};

function makeLock(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-lock-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return createAppLock({ app: { getPath: () => dir }, safeStorage: identityStorage });
}

function isLocked(result) {
  return Boolean(result && result.ok === false && typeof result.reason === 'string' && /lock|blocked|too_many|attempt/i.test(result.reason));
}

/** Falhas consecutivas com senha errada até observar o bloqueio; null se não bloquear em 10. */
function failuresUntilLockout(lock, wrongPassword = 'senha-errada') {
  for (let attempt = 1; attempt <= 10; attempt++) {
    const result = lock.verify(wrongPassword);
    assert.equal(result.ok, false, `verify() com senha errada deveria falhar (tentativa ${attempt})`);
    if (isLocked(result)) return attempt;
  }
  return null;
}

const PASSWORD = 'senha-segura-123';

test('configure rejeita senha com menos de 8 caracteres e aceita com 8', (t) => {
  const lock = makeLock(t);
  assert.deepEqual(lock.configure('1234567'), { ok: false, reason: 'password_too_short' });
  assert.deepEqual(lock.configure('123456'), { ok: false, reason: 'password_too_short' });
  assert.deepEqual(lock.configure(''), { ok: true, configured: false });
  const configured = lock.configure('12345678');
  assert.equal(configured.ok, true);
  assert.equal(configured.configured, true);
  assert.equal(lock.verify('12345678').ok, true);
  assert.equal(lock.verify('12345679').ok, false);
});

test('verify bloqueia temporariamente após N falhas consecutivas (e a senha correta é rejeitada)', (t) => {
  const lock = makeLock(t);
  assert.equal(lock.configure(PASSWORD).ok, true);
  const attempts = failuresUntilLockout(lock);
  assert.notEqual(attempts, null, 'verify() deveria bloquear após no máximo 10 falhas consecutivas; nenhuma resposta indicou bloqueio');
  assert.ok(attempts >= 1 && attempts <= 10, `bloqueio após ${attempts} falhas (esperava 1..10)`);
  const whileLocked = lock.verify(PASSWORD);
  assert.equal(whileLocked.ok, false, 'a senha correta foi aceita durante o bloqueio temporário');
  assert.ok(isLocked(whileLocked), `resposta durante o bloqueio deveria indicar bloqueio: ${JSON.stringify(whileLocked)}`);
});

test('o bloqueio temporário expira e a senha correta volta a funcionar', (t) => {
  const lock = makeLock(t);
  assert.equal(lock.configure(PASSWORD).ok, true);
  // Os timers mockados precisam ser habilitados ANTES de disparar o bloqueio:
  // ao habilitar, o Date mockado recomeça em 0 — um bloqueio criado com o
  // relógio real nunca expiraria dentro dos 10 min simulados (verificado
  // empiricamente: Date.now() = 0 logo após enable(), 5000 após tick(5000)).
  t.mock.timers.enable();
  let unlockedAtSimMs = null;
  try {
    const attempts = failuresUntilLockout(lock);
    assert.notEqual(attempts, null, 'verify() deveria bloquear após no máximo 10 falhas consecutivas');
    assert.equal(lock.verify(PASSWORD).ok, false, 'a senha correta deveria ser rejeitada durante o bloqueio');

    // Avança o tempo simulado em passos de 5 s até 10 min.
    for (let simMs = 0; simMs <= 600000; simMs += 5000) {
      if (lock.verify(PASSWORD).ok) { unlockedAtSimMs = simMs; break; }
      t.mock.timers.tick(5000);
    }
  } finally {
    t.mock.timers.reset();
  }
  assert.notEqual(unlockedAtSimMs, null, 'o bloqueio não expirou em 10 minutos simulados');
  assert.ok(unlockedAtSimMs <= 600000, `bloqueio expirou após ${unlockedAtSimMs} ms simulados (limite: 10 min)`);
});

test('um acerto zera o contador: após sucesso, são necessárias as mesmas N falhas para bloquear', (t) => {
  const lock = makeLock(t);
  assert.equal(lock.configure(PASSWORD).ok, true);
  const firstLockoutAt = failuresUntilLockout(lock);
  assert.notEqual(firstLockoutAt, null, 'verify() deveria bloquear após no máximo 10 falhas consecutivas');

  // Novo bloqueio, mesma senha: falha (N-1) vezes, acerta (zera), e conta de novo.
  const lock2 = makeLock(t);
  assert.equal(lock2.configure(PASSWORD).ok, true);
  for (let i = 0; i < firstLockoutAt - 1; i++) assert.equal(lock2.verify('senha-errada').ok, false);
  assert.equal(lock2.verify(PASSWORD).ok, true, 'a senha correta deveria funcionar antes do bloqueio');
  const secondLockoutAt = failuresUntilLockout(lock2);
  assert.notEqual(secondLockoutAt, null, 'verify() deveria bloquear de novo após o acerto');
  assert.equal(secondLockoutAt, firstLockoutAt, `após um acerto, o bloqueio deveria exigir as mesmas ${firstLockoutAt} falhas (exigiu ${secondLockoutAt})`);
});
