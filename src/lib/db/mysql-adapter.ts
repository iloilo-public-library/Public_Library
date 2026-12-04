import type { SupabaseClient } from "@supabase/supabase-js";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getMysqlPool, type MysqlQueryParam } from "@/lib/db/mysql";

type DbError = {
  code: string;
  message: string;
  details?: string | null;
  hint?: string | null;
};

type QueryResultPayload = {
  data: unknown;
  error: DbError | null;
  count?: number | null;
  status?: number;
  statusText?: string;
};

const IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

const BOOLEAN_COLUMNS: Record<string, ReadonlySet<string>> = {
  account_requests: new Set(["renewal1_checked", "renewal2_checked"]),
  announcements: new Set(["pinned"]),
  book_returns: new Set(["fine_paid", "fine_waived"]),
  books: new Set(["is_borrowable"]),
  error_logs: new Set(["resolved"]),
  event_categories: new Set(["is_system"]),
  event_exceptions: new Set(["all_day"]),
  events: new Set(["all_day"]),
  library_card_books: new Set(["fine_paid", "fine_waived"]),
  library_cards: new Set(["renewal1_checked", "renewal2_checked"]),
  notification_reads: new Set(["dismissed"]),
  system_settings: new Set(["lockdown_enabled", "maintenance_enabled"]),
  users: new Set([
    "is_active",
    "is_approved",
    "is_government",
    "is_locked",
    "otp_enabled",
    "pin_enabled",
  ]),
};

const DATE_COLUMNS: Record<string, ReadonlySet<string>> = {
  account_requests: new Set(["renewal1_date", "renewal2_date"]),
  book_copies: new Set(["acquired_at"]),
  book_returns: new Set(["return_date"]),
  books: new Set(["date_received"]),
  borrow_requests: new Set(["requested_return_date"]),
  event_exceptions: new Set(["end_date", "event_date", "original_date"]),
  event_reminder_log: new Set(["occurrence_date"]),
  events: new Set(["end_date", "event_date", "recurrence_until"]),
  library_cards: new Set([
    "date_issued",
    "date_return",
    "renewal1_date",
    "renewal2_date",
  ]),
  library_holidays: new Set(["holiday_date"]),
};

const JSON_TEXT_COLUMNS: Record<string, ReadonlySet<string>> = {
  events: new Set(["recurrence_weekdays"]),
};

function assertIdentifier(name: string): string {
  const clean = name.trim();
  if (!IDENTIFIER_RE.test(clean)) {
    throw new Error(`Invalid SQL identifier: ${name}`);
  }
  return `\`${clean}\``;
}

function formatDateOnly(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getManilaToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function toMysqlDateTime(value: string | Date): string {
  if (value instanceof Date) {
    return value.toISOString().slice(0, 19).replace("T", " ");
  }
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 19).replace("T", " ");
  }
  return trimmed;
}

function normalizeWriteValue(
  table: string,
  col: string,
  value: unknown
): MysqlQueryParam {
  if (value === undefined || value === null) return null;
  if (JSON_TEXT_COLUMNS[table]?.has(col)) {
    if (typeof value === "string") return value;
    return JSON.stringify(value);
  }
  if (BOOLEAN_COLUMNS[table]?.has(col)) {
    if (typeof value === "boolean") return value ? 1 : 0;
    if (typeof value === "number") return value ? 1 : 0;
    if (value === "true") return 1;
    if (value === "false") return 0;
  }
  if (DATE_COLUMNS[table]?.has(col)) {
    if (value instanceof Date) return formatDateOnly(value);
    const s = String(value).trim();
    if (!s) return null;
    return s.length >= 10 ? s.slice(0, 10) : s;
  }
  if (value instanceof Date) {
    return toMysqlDateTime(value);
  }
  if (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/.test(
      value.trim()
    )
  ) {
    return toMysqlDateTime(value);
  }
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "object") return JSON.stringify(value);
  return value as MysqlQueryParam;
}

function normalizeReadRow(
  table: string,
  row: Record<string, unknown>
): Record<string, unknown> {
  const boolCols = BOOLEAN_COLUMNS[table];
  const dateCols = DATE_COLUMNS[table];
  const jsonCols = JSON_TEXT_COLUMNS[table];
  const out: Record<string, unknown> = {};

  for (const [key, raw] of Object.entries(row)) {
    if (raw === null || raw === undefined) {
      out[key] = raw;
      continue;
    }
    if (boolCols?.has(key)) {
      out[key] = raw === true || raw === 1 || raw === "1" || raw === "true";
      continue;
    }
    if (dateCols?.has(key)) {
      if (raw instanceof Date) {
        out[key] = formatDateOnly(raw);
      } else {
        const s = String(raw);
        out[key] = s.length >= 10 ? s.slice(0, 10) : s;
      }
      continue;
    }
    if (jsonCols?.has(key) && typeof raw === "string") {
      try {
        out[key] = JSON.parse(raw);
      } catch {
        out[key] = raw;
      }
      continue;
    }
    if (raw instanceof Date) {
      out[key] = raw.toISOString();
      continue;
    }
    out[key] = raw;
  }

  return out;
}

function mapMysqlError(err: unknown): DbError {
  if (
    err &&
    typeof err === "object" &&
    "code" in err &&
    "message" in err &&
    typeof (err as { code?: unknown }).code === "string" &&
    ["P0001", "23505", "23514", "23503", "42P01", "PGRST116"].includes(
      String((err as { code: string }).code)
    )
  ) {
    const e = err as { code: string; message: string };
    return { code: e.code, message: e.message };
  }

  const e = err as { code?: string; errno?: number; message?: string } | undefined;
  const code = String(e?.code ?? "");
  const message = String(e?.message ?? "MySQL query failed");

  if (code === "ER_DUP_ENTRY" || e?.errno === 1062) {
    return { code: "23505", message };
  }
  if (
    code === "ER_NO_REFERENCED_ROW_2" ||
    code === "ER_ROW_IS_REFERENCED_2" ||
    e?.errno === 1451 ||
    e?.errno === 1452
  ) {
    return { code: "23503", message };
  }
  if (code === "ER_CHECK_CONSTRAINT_VIOLATED" || e?.errno === 4025) {
    return { code: "23514", message };
  }
  if (code === "ER_NO_SUCH_TABLE" || e?.errno === 1146) {
    return { code: "42P01", message };
  }
  return { code: code || "MYSQL_ERROR", message };
}

function splitTopLevelCommas(expr: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  let inQuotes = false;

  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr[i];
    if (ch === '"' && expr[i - 1] !== "\\") {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }
    if (!inQuotes) {
      if (ch === "(") depth += 1;
      else if (ch === ")" && depth > 0) depth -= 1;
      else if (ch === "," && depth === 0) {
        if (current.trim()) parts.push(current.trim());
        current = "";
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function unquotePostgrestValue(raw: string): string {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 2 &&
    trimmed.startsWith('"') &&
    trimmed.endsWith('"')
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function coerceFilterScalar(
  table: string,
  col: string,
  raw: string
): MysqlQueryParam {
  const s = unquotePostgrestValue(raw);
  if (BOOLEAN_COLUMNS[table]?.has(col)) {
    if (s === "true") return 1;
    if (s === "false") return 0;
  }
  return normalizeWriteValue(table, col, s);
}

function parseSinglePostgrestClause(
  table: string,
  clause: string
): { sql: string; params: MysqlQueryParam[] } {
  const trimmed = clause.trim();
  if (trimmed.startsWith("and(") && trimmed.endsWith(")")) {
    const inner = trimmed.slice(4, -1);
    const sub = splitTopLevelCommas(inner).map((c) =>
      parseSinglePostgrestClause(table, c)
    );
    return {
      sql: `(${sub.map((s) => s.sql).join(" AND ")})`,
      params: sub.flatMap((s) => s.params),
    };
  }
  if (trimmed.startsWith("or(") && trimmed.endsWith(")")) {
    const inner = trimmed.slice(3, -1);
    const sub = splitTopLevelCommas(inner).map((c) =>
      parseSinglePostgrestClause(table, c)
    );
    return {
      sql: `(${sub.map((s) => s.sql).join(" OR ")})`,
      params: sub.flatMap((s) => s.params),
    };
  }

  const firstDot = trimmed.indexOf(".");
  if (firstDot <= 0) {
    throw new Error(`Unsupported PostgREST filter clause: ${clause}`);
  }
  const colName = trimmed.slice(0, firstDot).trim();
  const colSql = assertIdentifier(colName);
  const rest = trimmed.slice(firstDot + 1);

  let negate = false;
  let opAndVal = rest;
  if (opAndVal.startsWith("not.")) {
    negate = true;
    opAndVal = opAndVal.slice(4);
  }

  const secondDot = opAndVal.indexOf(".");
  if (secondDot <= 0) {
    throw new Error(`Unsupported PostgREST operator in clause: ${clause}`);
  }
  const op = opAndVal.slice(0, secondDot).trim();
  const rawVal = opAndVal.slice(secondDot + 1);

  let sql = "";
  let params: MysqlQueryParam[] = [];

  switch (op) {
    case "eq":
      sql = `${colSql} = ?`;
      params = [coerceFilterScalar(table, colName, rawVal)];
      break;
    case "neq":
      sql = `${colSql} <> ?`;
      params = [coerceFilterScalar(table, colName, rawVal)];
      break;
    case "gt":
      sql = `${colSql} > ?`;
      params = [coerceFilterScalar(table, colName, rawVal)];
      break;
    case "gte":
      sql = `${colSql} >= ?`;
      params = [coerceFilterScalar(table, colName, rawVal)];
      break;
    case "lt":
      sql = `${colSql} < ?`;
      params = [coerceFilterScalar(table, colName, rawVal)];
      break;
    case "lte":
      sql = `${colSql} <= ?`;
      params = [coerceFilterScalar(table, colName, rawVal)];
      break;
    case "like":
      sql = `${colSql} LIKE ?`;
      params = [unquotePostgrestValue(rawVal)];
      break;
    case "ilike":
      sql = `LOWER(${colSql}) LIKE LOWER(?)`;
      params = [unquotePostgrestValue(rawVal)];
      break;
    case "is": {
      const v = unquotePostgrestValue(rawVal).toLowerCase();
      if (v === "null") sql = `${colSql} IS NULL`;
      else if (v === "true") {
        sql = `${colSql} = ?`;
        params = [1];
      } else if (v === "false") {
        sql = `${colSql} = ?`;
        params = [0];
      } else {
        throw new Error(`Unsupported .is value: ${rawVal}`);
      }
      break;
    }
    case "in": {
      const inner =
        rawVal.startsWith("(") && rawVal.endsWith(")")
          ? rawVal.slice(1, -1)
          : rawVal;
      const items = splitTopLevelCommas(inner).map((item) =>
        coerceFilterScalar(table, colName, item)
      );
      if (items.length === 0) {
        sql = "1 = 0";
      } else {
        sql = `${colSql} IN (${items.map(() => "?").join(", ")})`;
        params = items;
      }
      break;
    }
    default:
      throw new Error(`Unsupported PostgREST filter operator: ${op}`);
  }

  return {
    sql: negate ? `NOT (${sql})` : sql,
    params,
  };
}

function parseSelectColumns(columns?: string): string {
  if (!columns || columns.trim() === "" || columns.trim() === "*") {
    return "*";
  }
  const parts = columns
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  if (parts.length === 0 || parts.includes("*")) return "*";
  return parts
    .map((part) => {
      const clean = part.replace(/^[^.]+\./, "");
      if (clean === "*") return "*";
      return assertIdentifier(clean);
    })
    .join(", ");
}

class MysqlQueryBuilder implements PromiseLike<QueryResultPayload> {
  private readonly table: string;
  private readonly tableSql: string;
  private mode: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private selectCols = "*";
  private returnAfterWrite = false;
  private countMode: "exact" | "planned" | "estimated" | null = null;
  private headOnly = false;
  private writePayload: Record<string, unknown>[] = [];
  private upsertConflictCols: string[] = [];
  private readonly whereParts: { sql: string; params: MysqlQueryParam[] }[] = [];
  private readonly orderParts: string[] = [];
  private limitVal: number | null = null;
  private offsetVal: number | null = null;
  private singleMode: "none" | "single" | "maybeSingle" = "none";

  constructor(table: string) {
    this.table = table.trim();
    this.tableSql = assertIdentifier(this.table);
  }

  select(
    columns = "*",
    options?: { count?: "exact" | "planned" | "estimated"; head?: boolean }
  ): this {
    if (
      this.mode === "insert" ||
      this.mode === "update" ||
      this.mode === "upsert" ||
      this.mode === "delete"
    ) {
      this.returnAfterWrite = true;
    } else {
      this.mode = "select";
    }
    this.selectCols = parseSelectColumns(columns);
    if (options?.count) this.countMode = options.count;
    if (options?.head) this.headOnly = Boolean(options.head);
    return this;
  }

  insert(values: Record<string, unknown> | Record<string, unknown>[]): this {
    this.mode = "insert";
    this.writePayload = Array.isArray(values) ? values : [values];
    return this;
  }

  update(values: Record<string, unknown>): this {
    this.mode = "update";
    this.writePayload = [values];
    return this;
  }

  upsert(
    values: Record<string, unknown> | Record<string, unknown>[],
    options?: { onConflict?: string }
  ): this {
    this.mode = "upsert";
    this.writePayload = Array.isArray(values) ? values : [values];
    this.upsertConflictCols = (options?.onConflict ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return this;
  }

  delete(): this {
    this.mode = "delete";
    return this;
  }

  private addWhere(sql: string, ...params: MysqlQueryParam[]): this {
    this.whereParts.push({ sql, params });
    return this;
  }

  eq(col: string, val: unknown): this {
    return this.addWhere(
      `${assertIdentifier(col)} = ?`,
      normalizeWriteValue(this.table, col, val)
    );
  }

  neq(col: string, val: unknown): this {
    return this.addWhere(
      `${assertIdentifier(col)} <> ?`,
      normalizeWriteValue(this.table, col, val)
    );
  }

  gt(col: string, val: unknown): this {
    return this.addWhere(
      `${assertIdentifier(col)} > ?`,
      normalizeWriteValue(this.table, col, val)
    );
  }

  gte(col: string, val: unknown): this {
    return this.addWhere(
      `${assertIdentifier(col)} >= ?`,
      normalizeWriteValue(this.table, col, val)
    );
  }

  lt(col: string, val: unknown): this {
    return this.addWhere(
      `${assertIdentifier(col)} < ?`,
      normalizeWriteValue(this.table, col, val)
    );
  }

  lte(col: string, val: unknown): this {
    return this.addWhere(
      `${assertIdentifier(col)} <= ?`,
      normalizeWriteValue(this.table, col, val)
    );
  }

  like(col: string, pattern: string): this {
    return this.addWhere(`${assertIdentifier(col)} LIKE ?`, pattern);
  }

  ilike(col: string, pattern: string): this {
    return this.addWhere(`LOWER(${assertIdentifier(col)}) LIKE LOWER(?)`, pattern);
  }

  is(col: string, val: null | boolean): this {
    const c = assertIdentifier(col);
    if (val === null) return this.addWhere(`${c} IS NULL`);
    return this.addWhere(`${c} = ?`, val ? 1 : 0);
  }

  in(col: string, values: ReadonlyArray<unknown>): this {
    const c = assertIdentifier(col);
    if (!Array.isArray(values) || values.length === 0) {
      return this.addWhere("1 = 0");
    }
    const normalized = values.map((v) =>
      normalizeWriteValue(this.table, col, v)
    );
    return this.addWhere(
      `${c} IN (${normalized.map(() => "?").join(", ")})`,
      ...normalized
    );
  }

  not(col: string, operator: string, value: unknown): this {
    const c = assertIdentifier(col);
    const op = operator.trim().toLowerCase();
    if (op === "is" && value === null) return this.addWhere(`${c} IS NOT NULL`);
    if (op === "is" && typeof value === "boolean") {
      return this.addWhere(`${c} <> ?`, value ? 1 : 0);
    }
    if (op === "eq") {
      return this.addWhere(
        `${c} <> ?`,
        normalizeWriteValue(this.table, col, value)
      );
    }
    if (op === "in" && Array.isArray(value)) {
      if (value.length === 0) return this;
      const normalized = value.map((v) =>
        normalizeWriteValue(this.table, col, v)
      );
      return this.addWhere(
        `${c} NOT IN (${normalized.map(() => "?").join(", ")})`,
        ...normalized
      );
    }
    const clause = parseSinglePostgrestClause(
      this.table,
      `${col}.not.${op}.${String(value)}`
    );
    return this.addWhere(clause.sql, ...clause.params);
  }

  or(filters: string): this {
    const parts = splitTopLevelCommas(filters);
    if (parts.length === 0) return this;
    const parsed = parts.map((p) => parseSinglePostgrestClause(this.table, p));
    return this.addWhere(
      `(${parsed.map((p) => p.sql).join(" OR ")})`,
      ...parsed.flatMap((p) => p.params)
    );
  }

  match(query: Record<string, unknown>): this {
    for (const [k, v] of Object.entries(query)) {
      this.eq(k, v);
    }
    return this;
  }

  filter(col: string, operator: string, value: unknown): this {
    const clause = parseSinglePostgrestClause(
      this.table,
      `${col}.${operator}.${String(value)}`
    );
    return this.addWhere(clause.sql, ...clause.params);
  }

  contains(col: string, value: unknown): this {
    const c = assertIdentifier(col);
    const jsonVal = typeof value === "string" ? value : JSON.stringify(value);
    return this.addWhere(`JSON_CONTAINS(${c}, ?)`, jsonVal);
  }

  order(
    col: string,
    options?: { ascending?: boolean; nullsFirst?: boolean }
  ): this {
    const dir = options?.ascending === false ? "DESC" : "ASC";
    this.orderParts.push(`${assertIdentifier(col)} ${dir}`);
    return this;
  }

  limit(n: number): this {
    this.limitVal = Math.max(0, Math.floor(n));
    return this;
  }

  range(from: number, to: number): this {
    const start = Math.max(0, Math.floor(from));
    const end = Math.max(start, Math.floor(to));
    this.offsetVal = start;
    this.limitVal = end - start + 1;
    return this;
  }

  single(): this {
    this.singleMode = "single";
    return this;
  }

  maybeSingle(): this {
    this.singleMode = "maybeSingle";
    return this;
  }

  private buildWhere(): { sql: string; params: MysqlQueryParam[] } {
    if (this.whereParts.length === 0) return { sql: "", params: [] };
    return {
      sql: ` WHERE ${this.whereParts.map((p) => p.sql).join(" AND ")}`,
      params: this.whereParts.flatMap((p) => p.params),
    };
  }

  private formatSingleResult(
    rows: Record<string, unknown>[],
    count: number | null
  ): QueryResultPayload {
    if (this.singleMode === "single") {
      if (rows.length !== 1) {
        return {
          data: null,
          error: {
            code: "PGRST116",
            message:
              rows.length === 0
                ? "JSON object requested, multiple (or no) rows returned"
                : "More than 1 row returned for single()",
          },
          count,
        };
      }
      return { data: rows[0], error: null, count };
    }
    if (this.singleMode === "maybeSingle") {
      if (rows.length > 1) {
        return {
          data: null,
          error: {
            code: "PGRST116",
            message: "More than 1 row returned for maybeSingle()",
          },
          count,
        };
      }
      return { data: rows[0] ?? null, error: null, count };
    }
    return { data: rows, error: null, count };
  }

  private async execute(): Promise<QueryResultPayload> {
    const pool = getMysqlPool();
    try {
      if (this.mode === "select") {
        const where = this.buildWhere();
        let totalCount: number | null = null;

        if (this.countMode) {
          const [countRows] = await pool.execute<RowDataPacket[]>(
            `SELECT COUNT(*) AS cnt FROM ${this.tableSql}${where.sql}`,
            where.params
          );
          totalCount = Number(countRows[0]?.cnt ?? 0);
          if (this.headOnly) {
            return { data: null, error: null, count: totalCount };
          }
        }

        let sql = `SELECT ${this.selectCols} FROM ${this.tableSql}${where.sql}`;
        if (this.orderParts.length > 0) {
          sql += ` ORDER BY ${this.orderParts.join(", ")}`;
        }
        if (this.limitVal !== null) {
          sql += ` LIMIT ${this.limitVal}`;
          if (this.offsetVal !== null) {
            sql += ` OFFSET ${this.offsetVal}`;
          }
        } else if (this.offsetVal !== null) {
          sql += ` LIMIT 18446744073709551615 OFFSET ${this.offsetVal}`;
        }

        const [rawRows] = await pool.execute<RowDataPacket[]>(sql, where.params);
        const rows = rawRows.map((r) =>
          normalizeReadRow(this.table, r as Record<string, unknown>)
        );
        return this.formatSingleResult(rows, totalCount);
      }

      if (this.mode === "insert") {
        if (this.writePayload.length === 0) {
          return this.singleMode === "none"
            ? { data: [], error: null }
            : { data: null, error: null };
        }
        const insertedRows: Record<string, unknown>[] = [];
        const conn = await pool.getConnection();
        try {
          await conn.beginTransaction();
          for (const row of this.writePayload) {
            const entries = Object.entries(row).filter(
              ([, v]) => v !== undefined
            );
            const cols = entries.map(([k]) => assertIdentifier(k));
            const params = entries.map(([k, v]) =>
              normalizeWriteValue(this.table, k, v)
            );
            const placeholders = entries.map(() => "?").join(", ");
            const [res] = await conn.execute<ResultSetHeader>(
              `INSERT INTO ${this.tableSql} (${cols.join(", ")}) VALUES (${placeholders})`,
              params
            );
            if (this.returnAfterWrite) {
              if (res.insertId > 0) {
                const [fetched] = await conn.execute<RowDataPacket[]>(
                  `SELECT ${this.selectCols} FROM ${this.tableSql} WHERE \`id\` = ?`,
                  [res.insertId]
                );
                for (const r of fetched) {
                  insertedRows.push(
                    normalizeReadRow(this.table, r as Record<string, unknown>)
                  );
                }
              } else {
                const whereEntries = entries.slice(0, 3);
                const whereSql = whereEntries
                  .map(([k, v]) =>
                    v === null
                      ? `${assertIdentifier(k)} IS NULL`
                      : `${assertIdentifier(k)} = ?`
                  )
                  .join(" AND ");
                const whereParams = whereEntries
                  .filter(([, v]) => v !== null)
                  .map(([k, v]) => normalizeWriteValue(this.table, k, v));
                const [fetched] = await conn.execute<RowDataPacket[]>(
                  `SELECT ${this.selectCols} FROM ${this.tableSql} WHERE ${whereSql} LIMIT 1`,
                  whereParams
                );
                for (const r of fetched) {
                  insertedRows.push(
                    normalizeReadRow(this.table, r as Record<string, unknown>)
                  );
                }
              }
            }
          }
          await conn.commit();
        } catch (err) {
          await conn.rollback();
          throw err;
        } finally {
          conn.release();
        }

        if (!this.returnAfterWrite) {
          return { data: null, error: null };
        }
        return this.formatSingleResult(insertedRows, null);
      }

      if (this.mode === "upsert") {
        if (this.writePayload.length === 0) {
          return { data: this.returnAfterWrite ? [] : null, error: null };
        }
        const upsertedRows: Record<string, unknown>[] = [];
        const conn = await pool.getConnection();
        try {
          await conn.beginTransaction();
          for (const row of this.writePayload) {
            const entries = Object.entries(row).filter(
              ([, v]) => v !== undefined
            );
            const cols = entries.map(([k]) => assertIdentifier(k));
            const params = entries.map(([k, v]) =>
              normalizeWriteValue(this.table, k, v)
            );
            const placeholders = entries.map(() => "?").join(", ");
            const updateEntries = entries.filter(
              ([k]) => k !== "created_at" && !this.upsertConflictCols.includes(k)
            );
            const updateSql =
              updateEntries.length > 0
                ? updateEntries
                    .map(([k]) => `${assertIdentifier(k)} = VALUES(${assertIdentifier(k)})`)
                    .join(", ")
                : `${assertIdentifier(entries[0][0])} = VALUES(${assertIdentifier(entries[0][0])})`;

            const [res] = await conn.execute<ResultSetHeader>(
              `INSERT INTO ${this.tableSql} (${cols.join(", ")}) VALUES (${placeholders}) ON DUPLICATE KEY UPDATE ${updateSql}`,
              params
            );

            if (this.returnAfterWrite) {
              if (this.upsertConflictCols.length > 0) {
                const keyParts = this.upsertConflictCols.map(
                  (c) => `${assertIdentifier(c)} = ?`
                );
                const keyParams = this.upsertConflictCols.map((c) =>
                  normalizeWriteValue(this.table, c, row[c])
                );
                const [fetched] = await conn.execute<RowDataPacket[]>(
                  `SELECT ${this.selectCols} FROM ${this.tableSql} WHERE ${keyParts.join(" AND ")}`,
                  keyParams
                );
                for (const r of fetched) {
                  upsertedRows.push(
                    normalizeReadRow(this.table, r as Record<string, unknown>)
                  );
                }
              } else if (res.insertId > 0) {
                const [fetched] = await conn.execute<RowDataPacket[]>(
                  `SELECT ${this.selectCols} FROM ${this.tableSql} WHERE \`id\` = ?`,
                  [res.insertId]
                );
                for (const r of fetched) {
                  upsertedRows.push(
                    normalizeReadRow(this.table, r as Record<string, unknown>)
                  );
                }
              }
            }
          }
          await conn.commit();
        } catch (err) {
          await conn.rollback();
          throw err;
        } finally {
          conn.release();
        }

        if (!this.returnAfterWrite) {
          return { data: null, error: null };
        }
        return this.formatSingleResult(upsertedRows, null);
      }

      if (this.mode === "update") {
        const patch = this.writePayload[0] ?? {};
        const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
        if (entries.length === 0) {
          return { data: this.returnAfterWrite ? [] : null, error: null };
        }
        const setSql = entries
          .map(([k]) => `${assertIdentifier(k)} = ?`)
          .join(", ");
        const setParams = entries.map(([k, v]) =>
          normalizeWriteValue(this.table, k, v)
        );
        const where = this.buildWhere();

        if (!this.returnAfterWrite) {
          await pool.execute(
            `UPDATE ${this.tableSql} SET ${setSql}${where.sql}`,
            [...setParams, ...where.params]
          );
          return { data: null, error: null };
        }

        const conn = await pool.getConnection();
        try {
          await conn.beginTransaction();
          const [matching] = await conn.execute<RowDataPacket[]>(
            `SELECT \`id\` FROM ${this.tableSql}${where.sql} FOR UPDATE`,
            where.params
          ).catch(async () => {
            return [null] as unknown as [RowDataPacket[]];
          });

          await conn.execute(
            `UPDATE ${this.tableSql} SET ${setSql}${where.sql}`,
            [...setParams, ...where.params]
          );

          let fetched: RowDataPacket[] = [];
          if (matching && matching.length > 0 && "id" in matching[0]) {
            const ids = matching.map((r) => r.id as MysqlQueryParam);
            const [rows] = await conn.execute<RowDataPacket[]>(
              `SELECT ${this.selectCols} FROM ${this.tableSql} WHERE \`id\` IN (${ids.map(() => "?").join(", ")})`,
              ids
            );
            fetched = rows;
          } else if (!matching) {
            const [rows] = await conn.execute<RowDataPacket[]>(
              `SELECT ${this.selectCols} FROM ${this.tableSql}${where.sql}`,
              where.params
            );
            fetched = rows;
          }
          await conn.commit();
          const normalized = fetched.map((r) =>
            normalizeReadRow(this.table, r as Record<string, unknown>)
          );
          return this.formatSingleResult(normalized, null);
        } catch (err) {
          await conn.rollback();
          throw err;
        } finally {
          conn.release();
        }
      }

      // delete
      const where = this.buildWhere();
      if (!this.returnAfterWrite) {
        await pool.execute(
          `DELETE FROM ${this.tableSql}${where.sql}`,
          where.params
        );
        return { data: null, error: null };
      }

      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const [beforeRows] = await conn.execute<RowDataPacket[]>(
          `SELECT ${this.selectCols} FROM ${this.tableSql}${where.sql} FOR UPDATE`,
          where.params
        );
        await conn.execute(
          `DELETE FROM ${this.tableSql}${where.sql}`,
          where.params
        );
        await conn.commit();
        const normalized = beforeRows.map((r) =>
          normalizeReadRow(this.table, r as Record<string, unknown>)
        );
        return this.formatSingleResult(normalized, null);
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
    } catch (err) {
      return { data: null, error: mapMysqlError(err) };
    }
  }

  then<TResult1 = QueryResultPayload, TResult2 = never>(
    onfulfilled?:
      | ((value: QueryResultPayload) => TResult1 | PromiseLike<TResult1>)
      | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

function buildConditionSummary(counts: {
  available: number;
  damaged: number;
  destroyed: number;
  lost: number;
}): { condition_status: string; status: string } {
  const { available, damaged, destroyed, lost } = counts;
  let condition_status = "All Good";
  if (damaged > 0 && destroyed > 0 && lost > 0) {
    condition_status = "Damaged, Destroyed & Lost Copies";
  } else if (damaged > 0 && destroyed > 0) {
    condition_status = "Damaged & Destroyed Copies";
  } else if (damaged > 0 && lost > 0) {
    condition_status = "Damaged & Lost Copies";
  } else if (destroyed > 0 && lost > 0) {
    condition_status = "Destroyed & Lost Copies";
  } else if (damaged > 0) {
    condition_status = "Has Damaged Copies";
  } else if (destroyed > 0) {
    condition_status = "Has Destroyed Copies";
  } else if (lost > 0) {
    condition_status = "Has Lost Copies";
  } else if (available === 0) {
    condition_status = "Out of Stock";
  }
  return {
    condition_status,
    status: available > 0 ? "Available" : "Out of Stock",
  };
}

async function syncBookInventoryInTx(
  conn: PoolConnection,
  bookId: number,
  nowSql: string
): Promise<{
  volumes: number;
  available_copies: number;
  borrowed_copies: number;
  damaged_copies: number;
  destroyed_copies: number;
  lost_copies: number;
  condition_status: string;
  status: string;
}> {
  const [aggRows] = await conn.execute<RowDataPacket[]>(
    `SELECT
       COUNT(*) AS volumes,
       SUM(CASE WHEN circulation_status = 'Available' AND \`condition\` NOT IN ('Damaged', 'Under Repair', 'Destroyed', 'Lost') THEN 1 ELSE 0 END) AS available_copies,
       SUM(CASE WHEN circulation_status = 'Borrowed' THEN 1 ELSE 0 END) AS borrowed_copies,
       SUM(CASE WHEN circulation_status <> 'Borrowed' AND \`condition\` IN ('Damaged', 'Under Repair') THEN 1 ELSE 0 END) AS damaged_copies,
       SUM(CASE WHEN circulation_status <> 'Borrowed' AND \`condition\` = 'Destroyed' THEN 1 ELSE 0 END) AS destroyed_copies,
       SUM(CASE WHEN circulation_status <> 'Borrowed' AND \`condition\` = 'Lost' THEN 1 ELSE 0 END) AS lost_copies
     FROM \`book_copies\`
     WHERE \`book_id\` = ?`,
    [bookId]
  );

  const r = aggRows[0] ?? {};
  const volumes = Number(r.volumes ?? 0);
  const available_copies = Number(r.available_copies ?? 0);
  const borrowed_copies = Number(r.borrowed_copies ?? 0);
  const damaged_copies = Number(r.damaged_copies ?? 0);
  const destroyed_copies = Number(r.destroyed_copies ?? 0);
  const lost_copies = Number(r.lost_copies ?? 0);
  const summary = buildConditionSummary({
    available: available_copies,
    damaged: damaged_copies,
    destroyed: destroyed_copies,
    lost: lost_copies,
  });

  if (volumes > 0) {
    await conn.execute(
      `INSERT INTO \`book_inventory\` (
         \`book_id\`, \`volumes\`, \`available_copies\`, \`borrowed_copies\`,
         \`damaged_copies\`, \`destroyed_copies\`, \`lost_copies\`,
         \`condition_status\`, \`status\`, \`created_at\`, \`updated_at\`
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         \`volumes\` = VALUES(\`volumes\`),
         \`available_copies\` = VALUES(\`available_copies\`),
         \`borrowed_copies\` = VALUES(\`borrowed_copies\`),
         \`damaged_copies\` = VALUES(\`damaged_copies\`),
         \`destroyed_copies\` = VALUES(\`destroyed_copies\`),
         \`lost_copies\` = VALUES(\`lost_copies\`),
         \`condition_status\` = VALUES(\`condition_status\`),
         \`status\` = VALUES(\`status\`),
         \`updated_at\` = VALUES(\`updated_at\`)`,
      [
        bookId,
        volumes,
        available_copies,
        borrowed_copies,
        damaged_copies,
        destroyed_copies,
        lost_copies,
        summary.condition_status,
        summary.status,
        nowSql,
        nowSql,
      ]
    );
  }

  return {
    volumes,
    available_copies,
    borrowed_copies,
    damaged_copies,
    destroyed_copies,
    lost_copies,
    ...summary,
  };
}

function throwRpcError(code: string, message: string): never {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  throw err;
}

const REFERENCE_SECTION_RE = /\b(general\s+)?reference(\s+section)?\b/i;

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function getUtcDayOfWeek(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

async function runRpc(
  fnName: string,
  params: Record<string, unknown> = {}
): Promise<{ data: unknown; error: DbError | null }> {
  const pool = getMysqlPool();
  const conn = await pool.getConnection();
  const nowSql = toMysqlDateTime(new Date());

  try {
    await conn.beginTransaction();

    if (fnName === "borrow_book_copy_atomic") {
      const cardId = Number(params.p_card_id);
      const bookId = Number(params.p_book_id);
      const copyId = Number(params.p_copy_id);
      const bookTitle = String(params.p_book_title ?? "");
      const bookAuthor = String(params.p_book_author ?? "");
      const bookIsbn = String(params.p_book_isbn ?? "").trim() || null;

      const [upd] = await conn.execute<ResultSetHeader>(
        `UPDATE \`book_copies\`
         SET \`circulation_status\` = 'Borrowed', \`updated_at\` = ?
         WHERE \`id\` = ? AND \`book_id\` = ? AND \`circulation_status\` = 'Available' AND \`condition\` IN ('Good', 'Fair')`,
        [nowSql, copyId, bookId]
      );
      if (upd.affectedRows === 0) {
        throwRpcError("P0001", "COPY_NOT_AVAILABLE");
      }

      const [ins] = await conn.execute<ResultSetHeader>(
        `INSERT INTO \`library_card_books\`
         (\`card_id\`, \`book_id\`, \`copy_id\`, \`book_title\`, \`book_author\`, \`book_isbn\`, \`quantity\`, \`loan_status\`)
         VALUES (?, ?, ?, ?, ?, ?, 1, 'borrowed')`,
        [cardId, bookId, copyId, bookTitle, bookAuthor, bookIsbn]
      );

      await conn.commit();
      return {
        data: [{ card_book_id: ins.insertId, claimed_copy_id: copyId }],
        error: null,
      };
    }

    if (fnName === "borrow_card_books_atomic") {
      const cardId = Number(params.p_card_id);
      const userId =
        params.p_user_id === null || params.p_user_id === undefined
          ? null
          : Number(params.p_user_id);
      const maxActive = Number(params.p_max_active ?? 5);
      const items = Array.isArray(params.p_items)
        ? (params.p_items as Record<string, unknown>[])
        : null;

      if (!items) {
        throwRpcError("P0001", "INVALID_BORROW_ITEMS");
      }

      const requestedQty = items.reduce(
        (sum, it) => sum + Math.max(1, Number(it.qty ?? 1) || 1),
        0
      );

      if (userId !== null && Number.isFinite(userId)) {
        await conn.execute(`SELECT \`id\` FROM \`users\` WHERE \`id\` = ? FOR UPDATE`, [
          userId,
        ]);

        const [repRows] = await conn.execute<RowDataPacket[]>(
          `SELECT 1 FROM \`library_card_books\` lcb
           JOIN \`library_cards\` lc ON lc.id = lcb.card_id
           WHERE lc.user_id = ? AND lcb.loan_status = 'replacement_pending'
           LIMIT 1`,
          [userId]
        );
        if (repRows.length > 0) {
          throwRpcError("P0001", "REPLACEMENT_PENDING");
        }

        const [cntRows] = await conn.execute<RowDataPacket[]>(
          `SELECT COALESCE(SUM(GREATEST(1, COALESCE(lcb.quantity, 1))), 0) AS active_count
           FROM \`library_card_books\` lcb
           JOIN \`library_cards\` lc ON lc.id = lcb.card_id
           WHERE lc.user_id = ? AND lc.id <> ? AND lcb.loan_status IN ('borrowed', 'overdue')`,
          [userId, cardId]
        );
        const activeCount = Number(cntRows[0]?.active_count ?? 0);
        if (activeCount + requestedQty > maxActive) {
          throwRpcError("P0001", "BORROW_LIMIT_EXCEEDED");
        }
      } else if (requestedQty > maxActive) {
        throwRpcError("P0001", "BORROW_LIMIT_EXCEEDED");
      }

      const results: {
        card_book_id: number;
        claimed_copy_id: number | null;
        book_id: number;
      }[] = [];

      for (const item of items) {
        const bookId = Number(item.book_id);
        const rawCopy = String(item.copy_id ?? "").trim();
        const copyId = rawCopy ? Number(rawCopy) : null;
        const qty = Math.max(1, Number(item.qty ?? 1) || 1);
        const title = String(item.title ?? "");
        const author = String(item.author ?? "");
        const isbn = String(item.isbn ?? "").trim() || null;

        const [bookMetaRows] = await conn.execute<RowDataPacket[]>(
          `SELECT b.is_borrowable, b.category, b.\`class\`, bi.shelf_location AS bi_shelf, bc.shelf_location AS bc_shelf
           FROM \`books\` b
           LEFT JOIN \`book_inventory\` bi ON bi.book_id = b.id
           LEFT JOIN \`book_copies\` bc ON bc.id = ? AND bc.book_id = b.id
           WHERE b.id = ?
           LIMIT 1`,
          [copyId ?? -1, bookId]
        );
        const bm = bookMetaRows[0];
        if (
          bm &&
          (bm.is_borrowable === 0 ||
            bm.is_borrowable === false ||
            REFERENCE_SECTION_RE.test(String(bm.category ?? "")) ||
            REFERENCE_SECTION_RE.test(String(bm.class ?? "")) ||
            REFERENCE_SECTION_RE.test(String(bm.bi_shelf ?? "")) ||
            REFERENCE_SECTION_RE.test(String(bm.bc_shelf ?? "")))
        ) {
          throwRpcError("P0001", "REFERENCE_ONLY");
        }

        if (copyId !== null && Number.isFinite(copyId)) {
          const [upd] = await conn.execute<ResultSetHeader>(
            `UPDATE \`book_copies\`
             SET \`circulation_status\` = 'Borrowed', \`updated_at\` = ?
             WHERE \`id\` = ? AND \`book_id\` = ? AND \`circulation_status\` = 'Available' AND \`condition\` IN ('Good', 'Fair')`,
            [nowSql, copyId, bookId]
          );
          if (upd.affectedRows === 0) {
            throwRpcError("P0001", "COPY_NOT_AVAILABLE");
          }

          await syncBookInventoryInTx(conn, bookId, nowSql);

          const [ins] = await conn.execute<ResultSetHeader>(
            `INSERT INTO \`library_card_books\`
             (\`card_id\`, \`book_id\`, \`copy_id\`, \`book_title\`, \`book_author\`, \`book_isbn\`, \`quantity\`, \`loan_status\`)
             VALUES (?, ?, ?, ?, ?, ?, 1, 'borrowed')`,
            [cardId, bookId, copyId, title, author, isbn]
          );
          results.push({
            card_book_id: ins.insertId,
            claimed_copy_id: copyId,
            book_id: bookId,
          });
        } else {
          const [hasCopyRows] = await conn.execute<RowDataPacket[]>(
            `SELECT 1 FROM \`book_copies\` WHERE \`book_id\` = ? LIMIT 1`,
            [bookId]
          );
          if (hasCopyRows.length > 0) {
            for (let i = 0; i < qty; i += 1) {
              const [availRows] = await conn.execute<RowDataPacket[]>(
                `SELECT \`id\` FROM \`book_copies\`
                 WHERE \`book_id\` = ? AND \`circulation_status\` = 'Available' AND \`condition\` IN ('Good', 'Fair')
                 ORDER BY \`copy_number\` ASC, \`id\` ASC
                 LIMIT 1
                 FOR UPDATE`,
                [bookId]
              );
              const claimedId = Number(availRows[0]?.id ?? 0);
              if (!claimedId) {
                throwRpcError("P0001", "COPY_NOT_AVAILABLE");
              }

              await conn.execute(
                `UPDATE \`book_copies\` SET \`circulation_status\` = 'Borrowed', \`updated_at\` = ? WHERE \`id\` = ?`,
                [nowSql, claimedId]
              );

              const [ins] = await conn.execute<ResultSetHeader>(
                `INSERT INTO \`library_card_books\`
                 (\`card_id\`, \`book_id\`, \`copy_id\`, \`book_title\`, \`book_author\`, \`book_isbn\`, \`quantity\`, \`loan_status\`)
                 VALUES (?, ?, ?, ?, ?, ?, 1, 'borrowed')`,
                [cardId, bookId, claimedId, title, author, isbn]
              );
              results.push({
                card_book_id: ins.insertId,
                claimed_copy_id: claimedId,
                book_id: bookId,
              });
            }
            await syncBookInventoryInTx(conn, bookId, nowSql);
          } else {
            const [invUpd] = await conn.execute<ResultSetHeader>(
              `UPDATE \`book_inventory\`
               SET \`available_copies\` = \`available_copies\` - ?,
                   \`borrowed_copies\` = COALESCE(\`borrowed_copies\`, 0) + ?,
                   \`status\` = CASE WHEN (\`available_copies\` - ?) > 0 THEN 'Available' ELSE 'Out of Stock' END,
                   \`updated_at\` = ?
               WHERE \`book_id\` = ? AND \`available_copies\` >= ?`,
              [qty, qty, qty, nowSql, bookId, qty]
            );
            if (invUpd.affectedRows === 0) {
              throwRpcError("P0001", "COPY_NOT_AVAILABLE");
            }
            const [ins] = await conn.execute<ResultSetHeader>(
              `INSERT INTO \`library_card_books\`
               (\`card_id\`, \`book_id\`, \`copy_id\`, \`book_title\`, \`book_author\`, \`book_isbn\`, \`quantity\`, \`loan_status\`)
               VALUES (?, ?, NULL, ?, ?, ?, ?, 'borrowed')`,
              [cardId, bookId, title, author, isbn, qty]
            );
            results.push({
              card_book_id: ins.insertId,
              claimed_copy_id: null,
              book_id: bookId,
            });
          }
        }
      }

      await conn.commit();
      return { data: results, error: null };
    }

    if (fnName === "create_book_with_copies") {
      const catalogCode = String(params.p_catalog_code ?? "").trim() || null;
      if (catalogCode) {
        const [dup] = await conn.execute<RowDataPacket[]>(
          `SELECT 1 FROM \`books\` WHERE \`catalog_code\` = ? LIMIT 1`,
          [catalogCode]
        );
        if (dup.length > 0) {
          throwRpcError(
            "23505",
            `DUPLICATE_CATALOG_CODE_OR_ACCESSION: duplicate catalog_code "${catalogCode}"`
          );
        }
      }

      const volumes = Math.max(1, Number(params.p_volumes ?? 1) || 1);
      const damaged = Math.max(0, Number(params.p_damaged_copies ?? 0) || 0);
      const destroyed = Math.max(0, Number(params.p_destroyed_copies ?? 0) || 0);
      const lost = Math.max(0, Number(params.p_lost_copies ?? 0) || 0);
      const availableDefault = Math.max(
        0,
        params.p_available_copies !== undefined && params.p_available_copies !== null
          ? Number(params.p_available_copies)
          : volumes - damaged - destroyed - lost
      );
      const shelfLocation =
        params.p_shelf_location !== undefined && params.p_shelf_location !== null
          ? String(params.p_shelf_location)
          : null;

      const [bookIns] = await conn.execute<ResultSetHeader>(
        `INSERT INTO \`books\` (
           \`title\`, \`author\`, \`isbn\`, \`call_number\`, \`catalog_code\`, \`class\`, \`category\`,
           \`publisher\`, \`published_date\`, \`subtitle\`, \`description\`, \`language\`,
           \`thumbnail_url\`, \`api_source\`, \`source_of_fund\`, \`copy_right\`,
           \`cost_price\`, \`page_count\`, \`date_received\`, \`edition\`, \`is_borrowable\`,
           \`created_at\`, \`updated_at\`
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          normalizeWriteValue("books", "title", params.p_title ?? ""),
          normalizeWriteValue("books", "author", params.p_author ?? ""),
          normalizeWriteValue("books", "isbn", params.p_isbn ?? null),
          normalizeWriteValue("books", "call_number", params.p_call_number ?? null),
          catalogCode,
          normalizeWriteValue("books", "class", params.p_class ?? null),
          normalizeWriteValue("books", "category", params.p_category ?? null),
          normalizeWriteValue("books", "publisher", params.p_publisher ?? null),
          normalizeWriteValue("books", "published_date", params.p_published_date ?? null),
          normalizeWriteValue("books", "subtitle", params.p_subtitle ?? null),
          normalizeWriteValue("books", "description", params.p_description ?? null),
          normalizeWriteValue("books", "language", params.p_language ?? "en"),
          normalizeWriteValue("books", "thumbnail_url", params.p_thumbnail_url ?? null),
          normalizeWriteValue("books", "api_source", params.p_api_source ?? "Manual"),
          normalizeWriteValue("books", "source_of_fund", params.p_source_of_fund ?? null),
          normalizeWriteValue("books", "copy_right", params.p_copy_right ?? null),
          normalizeWriteValue("books", "cost_price", params.p_cost_price ?? null),
          normalizeWriteValue("books", "page_count", params.p_page_count ?? null),
          normalizeWriteValue("books", "date_received", params.p_date_received ?? null),
          normalizeWriteValue("books", "edition", params.p_edition ?? null),
          normalizeWriteValue("books", "is_borrowable", params.p_is_borrowable ?? true),
          nowSql,
          nowSql,
        ]
      );
      const bookId = bookIns.insertId;

      const rawPrefix =
        String(params.p_accession_prefix ?? "").trim() ||
        String(params.p_call_number ?? "").trim() ||
        `ICPL-${String(bookId).padStart(4, "0")}`;
      const prefix = rawPrefix.toUpperCase().replace(/ /g, "-");
      const manilaToday = getManilaToday();
      const explicitCopies = Array.isArray(params.p_copies_json)
        ? (params.p_copies_json as Record<string, unknown>[])
        : null;

      if (explicitCopies && explicitCopies.length > 0) {
        for (let i = 0; i < explicitCopies.length; i += 1) {
          const cp = explicitCopies[i];
          const accession = `${prefix}-C${String(i + 1).padStart(3, "0")}`;
          await conn.execute(
            `INSERT INTO \`book_copies\`
             (\`book_id\`, \`copy_number\`, \`accession_number\`, \`condition\`, \`circulation_status\`, \`condition_notes\`, \`shelf_location\`, \`acquired_at\`, \`created_at\`, \`updated_at\`)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              bookId,
              i + 1,
              accession,
              String(cp.condition ?? "Good"),
              String(cp.circulation_status ?? "Available"),
              String(cp.condition_notes ?? ""),
              shelfLocation,
              manilaToday,
              nowSql,
              nowSql,
            ]
          );
        }
      } else {
        for (let i = 1; i <= volumes; i += 1) {
          const accession = `${prefix}-C${String(i).padStart(3, "0")}`;
          let cond = "Good";
          let circ = "Borrowed";
          let notes = "";
          if (i <= damaged) {
            cond = "Damaged";
            circ = "Unusable";
            notes = `Copy #${i} flagged as damaged — awaiting repair/replacement`;
          } else if (i <= damaged + destroyed) {
            cond = "Destroyed";
            circ = "Unusable";
            notes = `Copy #${i} marked as destroyed / beyond repair`;
          } else if (i <= damaged + destroyed + lost) {
            cond = "Lost";
            circ = "Unusable";
            notes = `Copy #${i} reported lost`;
          } else if (i <= damaged + destroyed + lost + availableDefault) {
            cond = "Good";
            circ = "Available";
          }
          await conn.execute(
            `INSERT INTO \`book_copies\`
             (\`book_id\`, \`copy_number\`, \`accession_number\`, \`condition\`, \`circulation_status\`, \`condition_notes\`, \`shelf_location\`, \`acquired_at\`, \`created_at\`, \`updated_at\`)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              bookId,
              i,
              accession,
              cond,
              circ,
              notes,
              shelfLocation,
              manilaToday,
              nowSql,
              nowSql,
            ]
          );
        }
      }

      const synced = await syncBookInventoryInTx(conn, bookId, nowSql);
      if (shelfLocation !== null) {
        await conn.execute(
          `UPDATE \`book_inventory\` SET \`shelf_location\` = ? WHERE \`book_id\` = ?`,
          [shelfLocation, bookId]
        );
      }

      await conn.commit();
      return {
        data: {
          ok: true,
          id: bookId,
          book_id: bookId,
          ...synced,
          audit_details: `action=create_book book_id=${bookId} volumes=${synced.volumes}`,
        },
        error: null,
      };
    }

    if (fnName === "process_book_return_atomic") {
      const cardId = Number(params.p_card_id);
      const returnDate = String(params.p_return_date ?? "").slice(0, 10);
      const processedBy = Number(params.p_processed_by);
      const items = Array.isArray(params.p_items)
        ? (params.p_items as Record<string, unknown>[])
        : [];
      const pNowSql = params.p_now
        ? toMysqlDateTime(String(params.p_now))
        : nowSql;

      const [cardRows] = await conn.execute<RowDataPacket[]>(
        `SELECT \`date_return\` FROM \`library_cards\` WHERE \`id\` = ? LIMIT 1`,
        [cardId]
      );
      if (cardRows.length === 0) {
        throwRpcError("P0001", "CARD_NOT_FOUND");
      }
      if (items.length === 0) {
        throwRpcError("P0001", "NO_RETURN_ITEMS");
      }

      const totalQty = items.reduce(
        (sum, it) => sum + Math.max(1, Number(it.qty_returned ?? 1) || 1),
        0
      );

      let overdueDays = 0;
      const rawDue = cardRows[0]?.date_return;
      if (rawDue) {
        const dueYmd =
          rawDue instanceof Date
            ? formatDateOnly(rawDue)
            : String(rawDue).slice(0, 10);
        const [holRows] = await conn.execute<RowDataPacket[]>(
          `SELECT \`holiday_date\` FROM \`library_holidays\``
        );
        const holidays = new Set(
          holRows.map((h) =>
            h.holiday_date instanceof Date
              ? formatDateOnly(h.holiday_date)
              : String(h.holiday_date).slice(0, 10)
          )
        );
        let effectiveDue = dueYmd;
        while (getUtcDayOfWeek(effectiveDue) === 0 || holidays.has(effectiveDue)) {
          effectiveDue = addDaysYmd(effectiveDue, 1);
        }
        if (returnDate > effectiveDue) {
          let cur = addDaysYmd(effectiveDue, 1);
          while (cur <= returnDate) {
            if (getUtcDayOfWeek(cur) !== 0 && !holidays.has(cur)) {
              overdueDays += 1;
            }
            cur = addDaysYmd(cur, 1);
          }
        }
      }

      const fineAmount = Number((overdueDays * 10 * Math.max(1, totalQty)).toFixed(2));

      const [retIns] = await conn.execute<ResultSetHeader>(
        `INSERT INTO \`book_returns\`
         (\`card_id\`, \`return_date\`, \`processed_by\`, \`overdue_days\`, \`fine_amount\`, \`returned_at\`)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [cardId, returnDate, processedBy, overdueDays, fineAmount, pNowSql]
      );
      const returnId = retIns.insertId;
      const touchedBookIds = new Set<number>();

      for (const item of items) {
        const cardBookId = Number(item.card_book_id);
        const [cbRows] = await conn.execute<RowDataPacket[]>(
          `SELECT \`id\`, \`book_id\`, \`copy_id\`, \`book_title\`, \`book_author\`, \`book_isbn\`, \`loan_status\`, \`quantity\`
           FROM \`library_card_books\`
           WHERE \`id\` = ? AND \`card_id\` = ?
           FOR UPDATE`,
          [cardBookId, cardId]
        );
        const cb = cbRows[0];
        if (!cb) {
          throwRpcError("P0001", "LOAN_NOT_FOUND");
        }
        if (
          [
            "returned",
            "lost",
            "replacement_pending",
            "replaced",
            "paid_equivalent",
            "waived",
          ].includes(String(cb.loan_status ?? ""))
        ) {
          throwRpcError("23505", "ALREADY_RETURNED");
        }

        const cbQty = Math.max(1, Number(cb.quantity ?? 1) || 1);
        const qtyReturned = Math.max(1, Number(item.qty_returned ?? 1) || 1);
        const returnCondition =
          String(item.return_condition ?? "").trim() || "Good";
        const conditionNotes = String(item.condition_notes ?? "") || null;
        const affidavitRef = String(item.affidavit_reference ?? "").trim() || null;

        const [prevRows] = await conn.execute<RowDataPacket[]>(
          `SELECT COALESCE(SUM(GREATEST(1, COALESCE(\`qty_returned\`, 1))), 0) AS prev_qty
           FROM \`book_return_items\` WHERE \`card_book_id\` = ?`,
          [cardBookId]
        );
        const prevReturned = Number(prevRows[0]?.prev_qty ?? 0);
        if (prevReturned >= cbQty) {
          throwRpcError("23505", "ALREADY_RETURNED");
        }
        if (prevReturned + qtyReturned > cbQty) {
          throwRpcError("P0001", "RETURN_QTY_EXCEEDS_REMAINING");
        }

        await conn.execute(
          `INSERT INTO \`book_return_items\`
           (\`return_id\`, \`card_book_id\`, \`book_id\`, \`copy_id\`, \`book_title\`, \`book_author\`, \`book_isbn\`, \`qty_returned\`, \`return_condition\`, \`condition_notes\`)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            returnId,
            cardBookId,
            cb.book_id ?? null,
            cb.copy_id ?? null,
            cb.book_title,
            cb.book_author,
            cb.book_isbn ?? null,
            qtyReturned,
            returnCondition,
            conditionNotes,
          ]
        );

        const cumReturned = prevReturned + qtyReturned;
        if (["Damaged", "Destroyed", "Lost"].includes(returnCondition)) {
          const incidentType = returnCondition === "Lost" ? "lost" : "damaged";
          await conn.execute(
            `UPDATE \`library_card_books\`
             SET \`loan_status\` = 'replacement_pending',
                 \`incident_type\` = ?,
                 \`affidavit_reference\` = COALESCE(?, \`affidavit_reference\`)
             WHERE \`id\` = ?`,
            [incidentType, affidavitRef, cardBookId]
          );
        } else if (cumReturned >= cbQty) {
          await conn.execute(
            `UPDATE \`library_card_books\`
             SET \`loan_status\` = 'returned', \`returned_at\` = ?
             WHERE \`id\` = ?`,
            [pNowSql, cardBookId]
          );
        }

        if (cb.copy_id) {
          const newCirc = ["Damaged", "Destroyed", "Lost"].includes(returnCondition)
            ? "Unusable"
            : "Available";
          await conn.execute(
            `UPDATE \`book_copies\`
             SET \`circulation_status\` = ?, \`condition\` = ?, \`condition_notes\` = ?, \`updated_at\` = ?
             WHERE \`id\` = ?`,
            [newCirc, returnCondition, conditionNotes, pNowSql, Number(cb.copy_id)]
          );
        }

        if (cb.book_id) {
          const bid = Number(cb.book_id);
          const [cntCopies] = await conn.execute<RowDataPacket[]>(
            `SELECT COUNT(*) AS cnt FROM \`book_copies\` WHERE \`book_id\` = ?`,
            [bid]
          );
          if (Number(cntCopies[0]?.cnt ?? 0) > 0) {
            touchedBookIds.add(bid);
          } else {
            const [invRows] = await conn.execute<RowDataPacket[]>(
              `SELECT * FROM \`book_inventory\` WHERE \`book_id\` = ? FOR UPDATE`,
              [bid]
            );
            const inv = invRows[0];
            if (inv) {
              const borrowed = Math.max(
                0,
                Number(inv.borrowed_copies ?? 0) - qtyReturned
              );
              let available = Number(inv.available_copies ?? 0);
              let damaged = Number(inv.damaged_copies ?? 0);
              let destroyed = Number(inv.destroyed_copies ?? 0);
              let lost = Number(inv.lost_copies ?? 0);
              if (returnCondition === "Damaged" || returnCondition === "Under Repair") {
                damaged += qtyReturned;
              } else if (returnCondition === "Destroyed") {
                destroyed += qtyReturned;
              } else if (returnCondition === "Lost") {
                lost += qtyReturned;
              } else {
                available = Math.min(
                  Number(inv.volumes ?? available + qtyReturned),
                  available + qtyReturned
                );
              }
              const summary = buildConditionSummary({
                available,
                damaged,
                destroyed,
                lost,
              });
              await conn.execute(
                `UPDATE \`book_inventory\`
                 SET \`available_copies\` = ?, \`borrowed_copies\` = ?, \`damaged_copies\` = ?,
                     \`destroyed_copies\` = ?, \`lost_copies\` = ?, \`condition_status\` = ?,
                     \`status\` = ?, \`updated_at\` = ?
                 WHERE \`id\` = ?`,
                [
                  available,
                  borrowed,
                  damaged,
                  destroyed,
                  lost,
                  summary.condition_status,
                  summary.status,
                  pNowSql,
                  inv.id,
                ]
              );
            }
          }
        }
      }

      for (const bid of touchedBookIds) {
        await syncBookInventoryInTx(conn, bid, pNowSql);
      }

      await conn.commit();
      return {
        data: {
          ok: true,
          return_id: returnId,
          overdue_days: overdueDays,
          fine_amount: fineAmount,
          audit_details: `action=return_books card_id=${cardId} return_id=${returnId} overdue_days=${overdueDays} fine=${fineAmount}`,
        },
        error: null,
      };
    }

    if (fnName === "approve_borrow_request_atomic") {
      const requestId = Number(params.p_request_id);
      const reviewedBy = Number(params.p_reviewed_by);
      const requestedCopyId =
        params.p_copy_id === null || params.p_copy_id === undefined
          ? null
          : Number(params.p_copy_id);
      const rawDateReturn = params.p_date_return
        ? String(params.p_date_return).slice(0, 10)
        : null;
      const adminNote = String(params.p_admin_note ?? "").trim() || null;
      const borrowerName = String(params.p_borrower_name ?? "").trim() || null;
      const phoneParam = String(params.p_phone_number ?? "").trim() || null;
      const addressParam = String(params.p_address ?? "").trim() || null;

      const [reqRows] = await conn.execute<RowDataPacket[]>(
        `SELECT * FROM \`borrow_requests\` WHERE \`id\` = ? FOR UPDATE`,
        [requestId]
      );
      const req = reqRows[0];
      if (!req) throwRpcError("P0001", "BORROW_REQUEST_NOT_FOUND");
      if (req.status !== "pending") throwRpcError("P0001", "BORROW_REQUEST_NOT_PENDING");

      const dateReturn =
        rawDateReturn ||
        (req.requested_return_date instanceof Date
          ? formatDateOnly(req.requested_return_date)
          : String(req.requested_return_date ?? "").slice(0, 10));
      if (!dateReturn) throwRpcError("P0001", "INVALID_RETURN_DATE");

      const [userRows] = await conn.execute<RowDataPacket[]>(
        `SELECT \`id\`, \`firstname\`, \`lastname\`, \`username\`, \`phone_number\`, \`city\`, \`province\`
         FROM \`users\` WHERE \`id\` = ? FOR UPDATE`,
        [req.user_id]
      );
      const user = userRows[0];
      if (!user) throwRpcError("P0001", "USER_NOT_FOUND");

      const [bookRows] = await conn.execute<RowDataPacket[]>(
        `SELECT \`id\`, \`title\`, \`author\`, \`isbn\`, \`is_borrowable\`
         FROM \`books\` WHERE \`id\` = ? LIMIT 1`,
        [req.book_id]
      );
      const book = bookRows[0];
      if (!book) throwRpcError("P0001", "BOOK_NOT_FOUND");
      if (book.is_borrowable !== 1 && book.is_borrowable !== true) {
        throwRpcError("P0001", "BOOK_NOT_BORROWABLE");
      }

      let copy: RowDataPacket | undefined;
      if (requestedCopyId !== null) {
        const [copyRows] = await conn.execute<RowDataPacket[]>(
          `SELECT \`id\`, \`accession_number\`, \`circulation_status\`, \`condition\`
           FROM \`book_copies\` WHERE \`id\` = ? AND \`book_id\` = ? FOR UPDATE`,
          [requestedCopyId, req.book_id]
        );
        copy = copyRows[0];
        if (!copy) throwRpcError("P0001", "COPY_NOT_FOUND");
        if (
          copy.circulation_status !== "Available" ||
          !["Good", "Fair"].includes(String(copy.condition ?? ""))
        ) {
          throwRpcError("P0001", "COPY_NOT_AVAILABLE");
        }
      } else {
        const [copyRows] = await conn.execute<RowDataPacket[]>(
          `SELECT \`id\`, \`accession_number\`, \`circulation_status\`, \`condition\`
           FROM \`book_copies\`
           WHERE \`book_id\` = ? AND \`circulation_status\` = 'Available' AND \`condition\` IN ('Good', 'Fair')
           ORDER BY \`copy_number\` ASC, \`id\` ASC
           LIMIT 1 FOR UPDATE`,
          [req.book_id]
        );
        copy = copyRows[0];
        if (!copy) throwRpcError("P0001", "COPY_NOT_AVAILABLE");
      }

      const phone = (
        phoneParam ||
        String(user.phone_number ?? "").trim() ||
        ""
      ).slice(0, 100) || null;
      const address =
        addressParam ||
        [String(user.city ?? "").trim(), String(user.province ?? "").trim()]
          .filter(Boolean)
          .join(", ") ||
        null;

      const [cardRows] = await conn.execute<RowDataPacket[]>(
        `SELECT \`id\` FROM \`library_cards\`
         WHERE \`user_id\` = ? AND \`card_type_category\` = 'member'
         ORDER BY \`id\` DESC LIMIT 1 FOR UPDATE`,
        [req.user_id]
      );
      let cardId = Number(cardRows[0]?.id ?? 0);
      if (cardId) {
        await conn.execute(
          `UPDATE \`library_cards\`
           SET \`date_return\` = ?, \`phone_number\` = COALESCE(?, \`phone_number\`), \`address\` = COALESCE(?, \`address\`), \`updated_at\` = ?
           WHERE \`id\` = ?`,
          [dateReturn, phone, address, nowSql, cardId]
        );
      } else {
        let firstname = String(user.firstname ?? "").trim() || String(user.username ?? "").trim() || "Library";
        let lastname = String(user.lastname ?? "").trim() || "Member";
        if (borrowerName) {
          const sp = borrowerName.indexOf(" ");
          if (sp > 0) {
            firstname = borrowerName.slice(0, sp);
            lastname = borrowerName.slice(sp + 1).trim() || lastname;
          } else {
            firstname = borrowerName;
          }
        }
        const [cardIns] = await conn.execute<ResultSetHeader>(
          `INSERT INTO \`library_cards\`
           (\`card_type_category\`, \`user_id\`, \`firstname\`, \`lastname\`, \`phone_number\`, \`address\`, \`date_issued\`, \`date_return\`, \`card_type\`, \`registered_by\`)
           VALUES ('member', ?, ?, ?, ?, ?, ?, ?, 'regular', ?)`,
          [
            req.user_id,
            firstname.slice(0, 100),
            lastname.slice(0, 100),
            phone,
            address,
            getManilaToday(),
            dateReturn,
            reviewedBy,
          ]
        );
        cardId = cardIns.insertId;
        await conn.execute(
          `UPDATE \`library_cards\` SET \`card_number\` = ? WHERE \`id\` = ? AND \`card_number\` IS NULL`,
          [`ICPL-CARD-${String(cardId).padStart(5, "0")}`, cardId]
        );
      }

      const [lcbIns] = await conn.execute<ResultSetHeader>(
        `INSERT INTO \`library_card_books\`
         (\`card_id\`, \`book_id\`, \`copy_id\`, \`book_title\`, \`book_author\`, \`book_isbn\`, \`quantity\`, \`loan_status\`)
         VALUES (?, ?, ?, ?, ?, ?, 1, 'borrowed')`,
        [
          cardId,
          book.id,
          copy.id,
          (String(book.title ?? "").trim() || "Untitled").slice(0, 400),
          (String(book.author ?? "").trim() || "Unknown Author").slice(0, 300),
          (String(book.isbn ?? "").trim() || "").slice(0, 30) || null,
        ]
      );

      await conn.execute(
        `UPDATE \`book_copies\` SET \`circulation_status\` = 'Borrowed', \`updated_at\` = ? WHERE \`id\` = ?`,
        [nowSql, copy.id]
      );
      await syncBookInventoryInTx(conn, Number(book.id), nowSql);

      await conn.execute(
        `UPDATE \`borrow_requests\`
         SET \`status\` = 'approved', \`reviewed_by\` = ?, \`reviewed_at\` = ?, \`copy_id\` = ?, \`library_card_id\` = ?, \`admin_note\` = ?, \`updated_at\` = ?
         WHERE \`id\` = ?`,
        [reviewedBy, nowSql, copy.id, cardId, adminNote, nowSql, requestId]
      );

      await conn.commit();
      return {
        data: {
          request_id: requestId,
          library_card_id: cardId,
          library_card_book_id: lcbIns.insertId,
          book_id: Number(book.id),
          copy_id: Number(copy.id),
          accession_number: copy.accession_number ?? null,
          date_return: dateReturn,
        },
        error: null,
      };
    }

    throwRpcError("P0001", `UNSUPPORTED_MYSQL_RPC: ${fnName}`);
  } catch (err) {
    await conn.rollback();
    return { data: null, error: mapMysqlError(err) };
  } finally {
    conn.release();
  }
}

/**
 * Returns a SupabaseClient-compatible adapter backed by the MySQL pool.
 */
export function createMysqlSupabaseAdapter(): SupabaseClient {
  const client = {
    from(table: string) {
      return new MysqlQueryBuilder(table);
    },
    rpc(fnName: string, params?: Record<string, unknown>) {
      return runRpc(fnName, params);
    },
  };
  return client as unknown as SupabaseClient;
}
