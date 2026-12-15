"use client";

import { PAGE_SIZE_OPTIONS } from "@/hooks/useSearchAndPaginate";

export default function PaginationControls({
  page,
  totalPages,
  onChange,
  pageSize,
  onPageSizeChange,
  totalItems,
  pageSizeOptions = PAGE_SIZE_OPTIONS,
}: {
  page: number;
  totalPages: number;
  onChange: (page: number) => void;
  // Pass these three to show an "items per page" picker next to the pages.
  pageSize?: number;
  onPageSizeChange?: (size: number) => void;
  totalItems?: number;
  pageSizeOptions?: number[];
}) {
  const options = pageSize != null && !pageSizeOptions.includes(pageSize)
    ? [...pageSizeOptions, pageSize].sort((a, b) => a - b)
    : pageSizeOptions;
  // The picker only matters once there are more items than the smallest page.
  const showSizePicker =
    pageSize != null && onPageSizeChange != null && totalItems != null && totalItems > Math.min(...options);

  if (totalPages <= 1 && !showSizePicker) return null;

  // Show a bounded window around the current page (plus first/last) instead
  // of one button per page — with hundreds of items, a small page size can push
  // totalPages into the dozens, which used to overflow the whole row.
  const windowSize = 1;
  const pages: (number | "ellipsis")[] = [];
  for (let p = 1; p <= totalPages; p++) {
    const isEdge = p === 1 || p === totalPages;
    const isNearCurrent = Math.abs(p - page) <= windowSize;
    if (isEdge || isNearCurrent) {
      pages.push(p);
    } else if (pages[pages.length - 1] !== "ellipsis") {
      pages.push("ellipsis");
    }
  }

  const pageButtons = totalPages > 1 && (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <button
        onClick={() => onChange(page - 1)}
        disabled={page <= 1}
        className="px-3.5 py-1.5 rounded-full text-xs font-bold disabled:opacity-30"
        style={{ background: "var(--surface)", color: "var(--ink)", border: "2px solid var(--ink)" }}
      >
        ← Prev
      </button>
      {pages.map((p, i) =>
        p === "ellipsis" ? (
          <span key={`ellipsis-${i}`} className="px-1 text-xs" style={{ color: "var(--ink-dim)" }}>
            …
          </span>
        ) : (
          <button
            key={p}
            onClick={() => onChange(p)}
            aria-current={p === page ? "page" : undefined}
            className="w-8 h-8 rounded-full text-xs font-bold border-2"
            style={
              p === page
                ? { background: "var(--ink)", color: "var(--c-lime)", borderColor: "var(--ink)" }
                : { background: "var(--surface)", color: "var(--ink)", borderColor: "var(--color-rule)" }
            }
          >
            {p}
          </button>
        )
      )}
      <button
        onClick={() => onChange(page + 1)}
        disabled={page >= totalPages}
        className="px-3.5 py-1.5 rounded-full text-xs font-bold disabled:opacity-30"
        style={{ background: "var(--surface)", color: "var(--ink)", border: "2px solid var(--ink)" }}
      >
        Next →
      </button>
    </div>
  );

  if (!showSizePicker) return <div className="mt-6">{pageButtons}</div>;

  const first = (page - 1) * pageSize! + 1;
  const last = Math.min(page * pageSize!, totalItems!);

  return (
    <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3 text-xs" style={{ color: "var(--ink-dim)" }}>
        <label className="flex items-center gap-2">
          Items per page
          <select
            value={pageSize}
            onChange={(e) => onPageSizeChange!(Number(e.target.value))}
            className="rounded-full border-2 px-3 py-1 text-xs font-bold"
            style={{ background: "var(--surface)", borderColor: "var(--ink)", color: "var(--ink)" }}
          >
            {options.map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </label>
        <span className="tabular-nums">
          {first}–{last} of {totalItems}
        </span>
      </div>
      {pageButtons}
    </div>
  );
}
