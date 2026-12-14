-- Sign-in with JWT access tokens. A session's token is now its refresh token, replaced each time it is used;
-- the one before it is kept to notice a stolen copy. Everyone signs in again once.
DELETE FROM sessions;
ALTER TABLE sessions ADD prev_hash text, ADD rotated_at timestamptz;
CREATE UNIQUE INDEX sessions_prev_hash_key ON sessions (prev_hash);

-- Prisma keeps its own list of migrations.
DROP TABLE IF EXISTS schema_migrations;

-- Prisma needs this to know that a client has one sign-in.
CREATE UNIQUE INDEX users_tenant_id_client_id_key ON users (tenant_id, client_id);
