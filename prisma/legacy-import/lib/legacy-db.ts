import mysql, { type Pool, type RowDataPacket } from 'mysql2/promise';

/**
 * Laravel's MySQL database, read only. Laravel stored every timestamp in
 * UTC (APP_TIMEZONE is not set in production), so they are read as UTC.
 */
export class LegacyDb {
  private constructor(private readonly pool: Pool) {}

  static async connect(url: string): Promise<LegacyDb> {
    const pool = mysql.createPool({
      uri: url,
      timezone: 'Z',
      // Decimals as strings: money never passes through a float.
      decimalNumbers: false,
      // Ids and counts (BIGINT) as numbers; a string only past 2^53.
      supportBigNumbers: true,
      bigNumberStrings: false,
      connectionLimit: 4,
    });
    pool.on('connection', (conn) => {
      void conn.query('SET SESSION TRANSACTION READ ONLY');
    });
    const db = new LegacyDb(pool);
    await db.rows('SELECT 1');
    return db;
  }

  async rows<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(sql, params);
    return rows as T[];
  }

  /** Whether a table exists (some only exist in some copies). */
  async hasTable(table: string): Promise<boolean> {
    const rows = await this.rows(
      'SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?',
      [table],
    );
    return rows.length > 0;
  }

  /**
   * Every row of a table in id order, a batch at a time (keyset paging, so
   * memory stays flat).
   */
  async *batches<T extends { id: number | string }>(
    table: string,
    options: { where?: string; size?: number; columns?: string } = {},
  ): AsyncGenerator<T[]> {
    const size = options.size ?? 1000;
    let after: string | number = 0;
    for (;;) {
      const rows: T[] = await this.rows<T>(
        `SELECT ${options.columns ?? '*'} FROM \`${table}\` WHERE id > ?${
          options.where ? ` AND (${options.where})` : ''
        } ORDER BY id LIMIT ${size}`,
        [after],
      );
      if (rows.length === 0) return;
      yield rows;
      after = rows[rows.length - 1]!.id;
      if (rows.length < size) return;
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
