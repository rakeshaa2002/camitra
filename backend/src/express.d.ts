// What signedIn() (src/auth.ts) adds to a request.
import type { Tenant, User } from '@prisma/client'
import type { FirmRoles } from './types.ts'

declare global {
  namespace Express {
    interface Request {
      user: User
      firm: Tenant | null
      session: { id: string; stage: string }
      // the firm's roles, read once and only when a check needs them; null for the super admin
      roles: () => Promise<FirmRoles> | null
    }
  }
}
export {}
