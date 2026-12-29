// src/hooks/useServerPage.ts
// One page at a time of a list the backend pages (core/paging.py).
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Paged } from "@/lib/api";

/** `fetchPage` must be stable (a module constant or useCallback). When it
 *  changes because a filter did, call `pager.onChange(1)` in the same handler. */
export function useServerPage<P extends Paged<unknown>>(fetchPage: (page: number) => Promise<P>, initialPage = 1) {
  const [page, setPage] = useState(initialPage);
  const [data, setData] = useState<P | null>(null);
  const [error, setError] = useState<unknown>(null);
  const latest = useRef(0);

  const reload = useCallback(() => {
    const load = ++latest.current; // a slower, older response must not replace a newer page
    fetchPage(page)
      .then((next) => {
        if (load !== latest.current) return;
        setData(next);
        setError(null);
        setPage(next.page); // the server steps back when the last page empties
      })
      .catch((err) => { if (load === latest.current) setError(err); });
  }, [fetchPage, page]);

  useEffect(reload, [reload]);

  /** Show page 1, refetching it if it's already the one on screen. */
  const goToFirst = () => { if (page === 1) reload(); else setPage(1); };

  return {
    data, setData, error, reload, goToFirst,
    /** Spread onto <PaginationControls>. */
    pager: { page, totalPages: data ? Math.ceil(data.count / data.page_size) : 1, onChange: setPage },
  };
}
