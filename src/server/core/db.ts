import { Kysely, MysqlDialect } from 'kysely';
import { createPool } from 'mysql2';
import type { Database } from '../db/schema';
import type { DbConfig } from './config';

export type Db = Kysely<Database>;

export function createDb(config: DbConfig): Db {
  const pool = createPool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    connectionLimit: 10,
    charset: 'utf8mb4',
    // Store and read DATETIME as UTC regardless of the host's timezone.
    timezone: 'Z',
  });

  return new Kysely<Database>({ dialect: new MysqlDialect({ pool }) });
}
