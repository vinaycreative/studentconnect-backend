import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../db/schema/index.js';
import { env } from './env.js';
import { logger } from './logger.js';

export type AppDatabase = NodePgDatabase<typeof schema>;
export type DbTransaction = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];
export type DbExecutor = AppDatabase | DbTransaction;

export type ActorType = 'institute_member' | 'student' | 'platform_admin' | 'system';

export interface TenantDbContext {
  instituteId: string;
  actorType: ActorType;
  actorId?: string | null;
}

let pool: Pool | null = null;
let db: AppDatabase | null = null;

function resolveSslConfig(connectionString: string): false | { rejectUnauthorized: boolean } {
  try {
    const parsed = new URL(connectionString);
    const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    const sslMode = parsed.searchParams.get('sslmode');
    if (isLocal || sslMode === 'disable') return false;
  } catch {
    // Fall back to TLS when connection string is non-standard.
  }
  return { rejectUnauthorized: false };
}

/** Returns the shared PostgreSQL connection pool. */
export function getPool(): Pool {
  if (pool) return pool;
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required for database operations');
  }

  pool = new Pool({
    connectionString: env.DATABASE_URL,
    max: env.DATABASE_POOL_MAX,
    ssl: resolveSslConfig(env.DATABASE_URL),
  });

  pool.on('error', (err) => {
    logger.error({ err }, 'Unexpected PostgreSQL pool error');
  });

  return pool;
}

/** Returns the shared Drizzle ORM instance backed by the pg Pool. */
export function getDb(): AppDatabase {
  if (db) return db;
  db = drizzle(getPool(), { schema });
  return db;
}

/** Runs work inside a PostgreSQL ACID transaction. */
export async function withTransaction<T>(fn: (tx: DbTransaction) => Promise<T>): Promise<T> {
  return getDb().transaction(fn);
}

/**
 * Runs work inside an ACID transaction with transaction-local RLS context (`SET LOCAL`).
 * Safe for connection pooling and Supabase PgBouncer transaction mode.
 */
export async function withTenantContext<T>(
  context: TenantDbContext,
  fn: (tx: DbTransaction) => Promise<T>,
): Promise<T> {
  return getDb().transaction(async (tx) => {
    if (env.DATABASE_APP_ROLE) {
      if (!/^[a-z_][a-z0-9_]*$/.test(env.DATABASE_APP_ROLE)) {
        throw new Error('Invalid DATABASE_APP_ROLE identifier');
      }
      await tx.execute(sql.raw(`SET LOCAL ROLE ${env.DATABASE_APP_ROLE}`));
    }

    await tx.execute(
      sql`SELECT
        set_config('app.institute_id', ${context.instituteId}, true),
        set_config('app.actor_type', ${context.actorType}, true),
        set_config('app.actor_id', ${context.actorId ?? ''}, true)`,
    );

    return fn(tx);
  });
}

/** Verifies database connectivity. */
export async function checkDbConnection(): Promise<void> {
  await getPool().query('SELECT 1');
}

/** Drains the PostgreSQL pool during graceful shutdown. */
export async function closeDb(): Promise<void> {
  if (!pool) return;
  const activePool = pool;
  pool = null;
  db = null;
  await activePool.end();
}
