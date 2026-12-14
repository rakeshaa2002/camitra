// Limits guessing. An attempt is counted before it is checked, outside any transaction, so parallel guesses and
// rolled-back requests still count. Keys are hashed: people sometimes type a password into the email box.
import { ApiError } from './errors.ts'
import { POLICY } from './config.ts'
import { sha256 } from './crypto.ts'
import type { Tx } from './types.ts'

export async function attempt(db: Tx, key: string, limit: number = POLICY.attempts) {
  // counts and reads in one step, which Prisma's upsert cannot do
  const [t] = await db.$queryRaw<{ hits: number; wait: number }[]>`
    INSERT INTO auth_throttle AS t (key, hits, reset_at) VALUES (${sha256(key)}, 1, now() + make_interval(mins => ${POLICY.windowMin}::int))
    ON CONFLICT (key) DO UPDATE SET
      hits = CASE WHEN t.reset_at <= now() THEN 1 ELSE t.hits + 1 END,
      reset_at = CASE WHEN t.reset_at <= now() THEN excluded.reset_at ELSE t.reset_at END
    RETURNING hits, ceil(extract(epoch FROM reset_at - now()))::int AS wait`
  if (t.hits > limit) throw new ApiError('RATE_LIMITED', `Too many attempts. Try again in ${Math.ceil(t.wait / 60)} minutes.`, { retryAfter: t.wait })
}
export const clearAttempts = (db: Tx, key: string) => db.authThrottle.deleteMany({ where: { key: sha256(key) } })
