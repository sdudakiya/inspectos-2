import { LoadingRows } from "@/components/ui/skeleton";
import { useState, type ReactNode } from "react";
import { display, type Row } from "@/lib/admin";
export function Status({ error }: { error: Error | null }) {
  return error ? (
    <p role="alert">{error.message}</p>
  ) : (
    <LoadingRows label="Loading records" count={5} variant="row" />
  );
}
export function Grid({
  rows,
  columns,
  actions,
}: {
  rows: Row[];
  columns: string[];
  actions?: (r: Row) => ReactNode;
}) {
  const [sort, setSort] = useState(""),
    [reverse, flip] = useState(false),
    [offset, setOffset] = useState(0);
  const list = sort
    ? [...rows].sort(
        (a, b) =>
          String(a[sort] ?? "").localeCompare(String(b[sort] ?? ""), undefined, { numeric: true }) *
          (reverse ? -1 : 1),
      )
    : rows;
  const start = offset < rows.length ? offset : 0;
  return !rows.length ? (
    <p className="muted">No matching records. Check your filters or try another search.</p>
  ) : (
    <>
      <div className="scroll" tabIndex={0} role="region" aria-label="Records">
        <table>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c}>
                  <button
                    onClick={() => {
                      flip(sort === c && !reverse);
                      setSort(c);
                      setOffset(0);
                    }}
                  >
                    {c.replaceAll("_", " ")} {sort === c ? (reverse ? "↓" : "↑") : ""}
                  </button>
                </th>
              ))}
              {actions && <th>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {list.slice(start, start + 20).map((r, i) => (
              <tr key={String(r.id ?? i)}>
                {columns.map((c) => (
                  <td key={c}>{display(r[c])}</td>
                ))}
                {actions && <td>{actions(r)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > 20 && (
        <div className="tools">
          <button disabled={!start} onClick={() => setOffset(start - 20)}>
            Previous
          </button>
          {start + 1}–{Math.min(start + 20, rows.length)} of {rows.length}
          <button disabled={start + 20 >= rows.length} onClick={() => setOffset(start + 20)}>
            Next
          </button>
        </div>
      )}
    </>
  );
}
