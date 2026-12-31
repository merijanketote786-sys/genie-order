/**
 * Supabase returns at most ~1000 rows per request (the project's "Max rows" setting), whatever
 * `.limit()` asks for and without any error. Lists and totals must therefore be read page by page.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Query = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;

const PAGE = 1000;
const MAX_ROWS = 300_000;
const IDS_PER_QUERY = 150;
const PARALLEL = 5;

/** A short page normally means the end; a round-numbered one may be a lower server limit, so look once more. */
const isLastPage = (got: number, asked: number) => got === 0 || (got < asked && got % 50 !== 0);

async function readPage(q: Query): Promise<Row[]> {
  const { data, error } = await q;
  // Never carry on with part of the rows: a short balance looks correct but is wrong.
  if (error) {
    console.error("Paged read failed", error.code ?? "", error.message ?? "");
    throw new Error("Records could not be loaded. Please retry.");
  }
  return data ?? [];
}

/**
 * Every row of a query. `make` builds the filtered select afresh for each page: it must select `key`
 * (a unique, non-null column within the filter) and must not order or limit. Rows come back in `key` order.
 * Pages continue after the last key instead of by offset, so a bill saved or cancelled meanwhile
 * cannot make another row appear twice or go missing.
 */
export async function fetchAll<T = Row>(make: () => Query, key = "id"): Promise<T[]> {
  const rows: Row[] = [];
  let last: unknown;
  while (rows.length < MAX_ROWS) {
    let q = make().order(key).limit(PAGE);
    if (last !== undefined) q = q.gt(key, last);
    const page = await readPage(q);
    for (const r of page) rows.push(r);
    if (isLastPage(page.length, PAGE)) return rows;
    last = page[page.length - 1][key];
    if (last == null) throw new Error(`fetchAll needs "${key}" in the select`);
  }
  throw new Error("Too many records to load at once. Please choose a shorter date range.");
}

/** Every row belonging to a list of ids; the ids are split up because they travel in the request URL. */
export async function fetchAllIn<T = Row>(ids: string[], make: (ids: string[]) => Query): Promise<T[]> {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += IDS_PER_QUERY) chunks.push(ids.slice(i, i + IDS_PER_QUERY));
  const out: T[] = [];
  for (let i = 0; i < chunks.length; i += PARALLEL) {
    const parts = await Promise.all(chunks.slice(i, i + PARALLEL).map((c) => fetchAll<T>(() => make(c))));
    for (const p of parts) for (const r of p) out.push(r);
  }
  return out;
}

/** The newest `limit` rows by created_at, and whether older ones exist. `make` must select `id` and must not order or limit. */
export async function fetchNewest<T = Row>(make: () => Query, limit: number): Promise<{ rows: T[]; more: boolean }> {
  const want = limit + 1;
  const byId = new Map<string, T>();
  for (let from = 0; byId.size < want; ) {
    const size = Math.min(PAGE, want - from);
    if (size <= 0) break;
    const page = await readPage(make().order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, from + size - 1));
    for (const r of page) byId.set(r.id, r);
    from += page.length;
    if (isLastPage(page.length, size)) break;
  }
  const rows = [...byId.values()];
  return { rows: rows.slice(0, limit), more: rows.length > limit };
}

const names = new Intl.Collator("en");
/** Name order for rows read with fetchAll. */
export const byName = (a: { name?: string | null }, b: { name?: string | null }) => names.compare(a.name ?? "", b.name ?? "");
/** Oldest-first order for rows read with fetchAll. */
export const byCreated = (a: { created_at: string }, b: { created_at: string }) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0);

/** History lists: rows on first load, rows added by each "Show more", and the most one list can show. */
export const LIST_FIRST = 200;
export const LIST_STEP = 500;
export const LIST_MAX = 5000;
