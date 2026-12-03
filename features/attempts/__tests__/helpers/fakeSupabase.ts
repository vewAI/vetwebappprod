import type { SupabaseClient } from "@supabase/supabase-js";

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;
type Result = { data: unknown; error: { message: string; code?: string } | null };

/**
 * Minimal in-memory stand-in for the PostgREST query builder: supports the
 * select / eq / in / is / order / limit / maybeSingle / single / insert /
 * update chains the attempt routes use. Rows carry any embedded relations
 * (cases, attempt_messages...) directly, so the select column list is ignored.
 */
export function fakeSupabase(tables: Tables, options: { failTables?: string[] } = {}) {
  const calls: { table: string; op: string; filters: [string, string, unknown][] }[] = [];

  function from(table: string) {
    const filters: [string, string, unknown][] = [];
    let op: "select" | "insert" | "update" = "select";
    let payload: Row | null = null;
    let orderBy: { column: string; ascending: boolean } | null = null;
    let limit: number | null = null;

    const matches = (row: Row) =>
      filters.every(([kind, column, value]) => {
        if (kind === "eq") return row[column] === value;
        if (kind === "is") return (row[column] ?? null) === value;
        if (kind === "in") return (value as unknown[]).includes(row[column]);
        return true;
      });

    const run = (): Result => {
      calls.push({ table, op, filters: [...filters] });
      if (options.failTables?.includes(table)) {
        return { data: null, error: { message: `relation "${table}" does not exist` } };
      }
      const rows = (tables[table] ??= []);
      if (op === "insert") {
        const duplicate = table === "attempt_collaborators" && rows.some(
          (row) => row.attempt_id === payload?.attempt_id && row.user_id === payload?.user_id,
        );
        if (duplicate) return { data: null, error: { message: "duplicate key", code: "23505" } };
        rows.push({ joined_at: new Date().toISOString(), ...payload });
        return { data: null, error: null };
      }
      let selected = rows.filter(matches);
      if (op === "update") {
        selected.forEach((row) => Object.assign(row, payload));
      }
      if (orderBy) {
        const { column, ascending } = orderBy;
        selected = [...selected].sort((a, b) => {
          const cmp = String(a[column] ?? "").localeCompare(String(b[column] ?? ""));
          return ascending ? cmp : -cmp;
        });
      }
      if (limit !== null) selected = selected.slice(0, limit);
      return { data: selected, error: null };
    };

    const builder = {
      select: () => builder,
      eq: (column: string, value: unknown) => (filters.push(["eq", column, value]), builder),
      in: (column: string, value: unknown[]) => (filters.push(["in", column, value]), builder),
      is: (column: string, value: unknown) => (filters.push(["is", column, value]), builder),
      order: (column: string, opts?: { ascending?: boolean }) => {
        orderBy = { column, ascending: opts?.ascending !== false };
        return builder;
      },
      limit: (count: number) => ((limit = count), builder),
      insert: (row: Row) => {
        op = "insert";
        payload = row;
        return builder;
      },
      update: (values: Row) => {
        op = "update";
        payload = values;
        return builder;
      },
      maybeSingle: async (): Promise<Result> => {
        const result = run();
        if (result.error) return result;
        return { data: (result.data as Row[])[0] ?? null, error: null };
      },
      single: async (): Promise<Result> => {
        const result = run();
        if (result.error) return result;
        const first = (result.data as Row[])[0];
        return first ? { data: first, error: null } : { data: null, error: { message: "no rows" } };
      },
      then: (resolve: (value: Result) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve().then(run).then(resolve, reject),
    };
    return builder;
  }

  return { client: { from } as unknown as SupabaseClient, tables, calls };
}
