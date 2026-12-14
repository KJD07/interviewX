// src/hooks/useSearchAndPaginate.ts
// Shared client-side search + pagination for list/table pages that fetch
// their full (small) list in one call and filter/page it in the browser
// rather than adding backend query params.
"use client";

import { useMemo, useState } from "react";

export const DEFAULT_PAGE_SIZE = 5;
export const PAGE_SIZE_OPTIONS = [5, 10, 25, 50, 100];

export function useSearchAndPaginate<T>(
  items: T[],
  getSearchText: (item: T) => string,
  {
    pageSize: initialPageSize = DEFAULT_PAGE_SIZE,
    initialQuery = "",
    initialPage = 1,
  }: { pageSize?: number; initialQuery?: string; initialPage?: number } = {}
) {
  const [query, setQueryState] = useState(initialQuery);
  const [page, setPage] = useState(initialPage);
  const [pageSize, setPageSizeState] = useState(initialPageSize);

  const isSearching = query.trim().length > 0;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => getSearchText(item).toLowerCase().includes(q));
  }, [items, query, getSearchText]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  // A bigger page size (or a shrinking list) can leave `page` past the end.
  const currentPage = Math.min(page, totalPages);

  // Search results ignore pagination entirely (show every match); only the
  // unfiltered browse view is paginated.
  const results = isSearching
    ? filtered
    : filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  // Changing the search query resets to page 1 so a stale page number never
  // strands the user on an empty page once they clear the search.
  const setQuery = (value: string) => {
    setQueryState(value);
    setPage(1);
  };

  const setPageSize = (size: number) => {
    setPageSizeState(size);
    setPage(1);
  };

  return {
    query,
    setQuery,
    isSearching,
    results,
    matchCount: filtered.length,
    page: currentPage,
    setPage,
    totalPages,
    pageSize,
    setPageSize,
  };
}
