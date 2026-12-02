'use strict';
const MAX_RECOVERY_ATTEMPTS = 5;
function recoveryDelay(attempt) { return Math.min(1500 * Math.max(1, Number(attempt) || 1), 7500); }
function canRecover(attempt) { return Number(attempt) <= MAX_RECOVERY_ATTEMPTS; }
function isTransientNavigationError(errorCode) { return Number(errorCode) === -2; }
module.exports = { MAX_RECOVERY_ATTEMPTS, recoveryDelay, canRecover, isTransientNavigationError };
