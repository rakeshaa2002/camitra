// The HTTP status of each error code; the app's other codes are 400 (frontend/docs/ARCHITECTURE.md §3).
export const STATUS: Record<string, number> = { VALIDATION: 422, UNAUTHENTICATED: 401, MFA_REQUIRED: 401, FORBIDDEN: 403, MAKER_CHECKER: 403, NOT_FOUND: 404, CONFLICT: 409, DUPLICATE: 409, EXPIRED: 410, RATE_LIMITED: 429, UNAVAILABLE: 503 }
import { ApiError, fail as appFail } from '../../frontend/src/domain/errors.ts' // one class, because the app's rules run here too

export { ApiError }
// Declared with its type, so TypeScript knows that code after fail() does not run.
export const fail: (code: string, message: string, details?: object) => never = appFail
