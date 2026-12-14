// Typed API error with consistent codes (blueprint §15: consistent error codes).
export class ApiError extends Error {
  code: string
  details?: any
  constructor(code: string, message: string, details?: any) { super(message); this.name = 'ApiError'; this.code = code; this.details = details }
}
// The written-out type lets TypeScript know that nothing after fail() runs.
export const fail: (code: string, message: string, details?: any) => never = (code, message, details) => { throw new ApiError(code, message, details) }
export const ensure = (cond: unknown, code: string, message: string, details?: any) => { if (!cond) fail(code, message, details) }
