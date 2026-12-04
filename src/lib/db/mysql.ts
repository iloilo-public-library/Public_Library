import mysql, { type Pool, type PoolOptions, type RowDataPacket, type ResultSetHeader } from "mysql2/promise";

let pool: Pool | null = null;

function requireEnv(name: "DB_HOST" | "DB_USER" | "DB_NAME"): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required MySQL environment variable: ${name}`);
  }
  return value;
}

function requirePassword(): string {
  const value = process.env.DB_PASSWORD;
  if (value === undefined) {
    throw new Error("Missing required MySQL environment variable: DB_PASSWORD");
  }
  return value;
}

function parsePort(): number {
  const raw = process.env.DB_PORT?.trim();
  if (!raw) return 3306;
  const port = Number(raw);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error("Invalid MySQL environment variable: DB_PORT");
  }
  return port;
}

function buildPoolOptions(): PoolOptions {
  const host = requireEnv("DB_HOST");
  const user = requireEnv("DB_USER");
  const password = requirePassword();
  const database = requireEnv("DB_NAME");
  const port = parsePort();

  const options: PoolOptions = {
    host,
    port,
    user,
    password,
    database,
    connectionLimit: 10,
    charset: "utf8mb4",
    timezone: "Z",
    waitForConnections: true,
  };

  if (process.env.DB_SSL?.trim().toLowerCase() === "true") {
    options.ssl = {};
  }

  return options;
}

/**
 * Lazily creates and returns the shared mysql2/promise connection pool.
 */
export function getMysqlPool(): Pool {
  if (!pool) {
    pool = mysql.createPool(buildPoolOptions());
  }
  return pool;
}

export type MysqlQueryParam = string | number | bigint | boolean | Date | null | Buffer;

/**
 * Executes a parameterized MySQL query using ? placeholders only.
 */
export async function query<T extends RowDataPacket[] | ResultSetHeader = RowDataPacket[]>(
  sql: string,
  params: ReadonlyArray<MysqlQueryParam> = []
): Promise<T> {
  const activePool = getMysqlPool();
  const [rows] = await activePool.execute<T>(sql, [...params]);
  return rows;
}

/**
 * Checks connectivity to the configured MySQL server.
 */
export async function ping(): Promise<void> {
  const activePool = getMysqlPool();
  await activePool.query("SELECT 1");
}

/**
 * Closes the shared MySQL pool and resets it (for tests and graceful shutdown).
 */
export async function closeMysql(): Promise<void> {
  if (pool) {
    const activePool = pool;
    pool = null;
    await activePool.end();
  }
}
