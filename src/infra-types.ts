/** Contratos iniciais da migração gradual dos módulos críticos para TypeScript. */
export type SessionState = 'idle' | 'loading' | 'qr' | 'ready' | 'connected' | 'suspended' | 'error';
export interface SessionStatus { accountId: string; state: SessionState; detail: string; updatedAt: string | null; alert: boolean; }
export interface BackupSessionStorage { accountId: string; localStorage: Record<string, string>; indexedDb: Array<{ name: string; version: number }>; }
export interface AppMetrics { activeSessions: number; totalSessions: number; totalMb: number; responseTimeMs: Record<string, number | null>; collectedAt: string; }
