import pg from 'pg'

const INT8 = 20
const DATE = 1082
const NUMERIC = 1700

/**
 * Result typing shared by every query: money and counts (bigint) arrive as JS numbers
 * (guarded: a value beyond 2^53 is an error, never a silent rounding), calendar dates stay
 * plain 'YYYY-MM-DD' strings (no timezone shift), numeric(4,1) day counts arrive as numbers.
 */
const types = {
  getTypeParser(oid: number, format?: 'text' | 'binary') {
    if (oid === INT8) {
      return (value: string) => {
        const parsed = Number(value)
        if (!Number.isSafeInteger(parsed)) throw new Error('integer out of the safe range')
        return parsed
      }
    }
    if (oid === DATE) return (value: string) => value
    if (oid === NUMERIC) return (value: string) => Number(value)
    return pg.types.getTypeParser(oid, format as 'text')
  },
}

export type DatabaseOptions = {
  connectionString: string
  /** Connections per API/worker replica. PgBouncer multiplexes these onto PostgreSQL. */
  max?: number
  applicationName: string
}

/**
 * Opaque handle. The raw pool is deliberately not reachable from outside this
 * package: the only way to run queries is `withTenant` (or the narrow helpers
 * in auth-context), so row-level-security context is always set.
 */
export type Database = { close: () => Promise<void> }

const pools = new WeakMap<Database, pg.Pool>()

/** @internal Used by the other modules of this package only (not exported from index). */
export function poolOf(db: Database): pg.Pool {
  const pool = pools.get(db)
  if (!pool) throw new Error('Unknown database handle')
  return pool
}

/**
 * Creates the connection pool. Statement and idle-in-transaction timeouts are
 * set on the database roles (15 s / 30 s) rather than as startup parameters,
 * because PgBouncer in transaction mode does not forward startup options.
 */
export function createDatabase(options: DatabaseOptions): Database {
  const isRemote =
    !options.connectionString.includes('127.0.0.1') &&
    !options.connectionString.includes('localhost')
  const pool = new pg.Pool({
    connectionString: options.connectionString,
    max: options.max ?? 10,
    application_name: options.applicationName,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    ssl: isRemote ? { rejectUnauthorized: false } : undefined,
    types,
  })
  // An idle client error must not crash the process; the next checkout reconnects.
  pool.on('error', () => undefined)
  const db: Database = { close: () => pool.end() }
  pools.set(db, pool)
  return db
}

/** Readiness probe: true only if a trivial query completes within `timeoutMs`. */
export async function pingDatabase(db: Database, timeoutMs = 5_000): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined
  try {
    const query = poolOf(db).query('select 1 as ok')
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('database ping timed out')), timeoutMs)
    })
    const result = await Promise.race([query, timeout])
    return result.rows[0]?.ok === 1
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}
