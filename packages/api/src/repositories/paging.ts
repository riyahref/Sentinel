/** For the last row of a page. JavaScript dates would lose the microseconds. */
export const cursorOf = (time: string, id: string) => `to_char(${time} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '_' || ${id} AS cursor`;

export const splitCursor = (cursor?: string) => (cursor ? cursor.split("_") : [null, null]);

/** Separates the cursors from the rows. Asks for one row more than the page to know whether another one follows. */
export function toPage<T>(rows: (T & { cursor: string })[], limit: number): { rows: T[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  return {
    nextCursor: rows.length > limit ? page[page.length - 1].cursor : null,
    rows: page.map(({ cursor: _cursor, ...row }) => row as unknown as T),
  };
}
