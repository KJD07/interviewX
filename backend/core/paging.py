"""One page of a list endpoint, in the shape every paged list shares:
{"results", "count", "page", "page_size"}."""

PAGE_SIZE = 10
MAX_PAGE_SIZE = 100


def requested_page_size(params, default):
    """?page_size= for lists with a rows-per-page picker, kept within 1 to MAX_PAGE_SIZE."""
    try:
        return min(max(1, int(params.get("page_size", default))), MAX_PAGE_SIZE)
    except (TypeError, ValueError):
        return default


def paginate(params, rows, serialize, page_size=PAGE_SIZE):
    """`rows` is a queryset in a fixed order (end it with the pk, so ties can't
    repeat or drop a row between pages). A page past the end gives the last
    page, e.g. after its only row was deleted; read the real one from "page"."""
    count = rows.count()
    last = max(1, -(-count // page_size))
    try:
        page = int(params.get("page", 1))
    except (TypeError, ValueError):
        page = 1
    page = min(max(1, page), last)
    start = (page - 1) * page_size
    return {
        "results": [serialize(row) for row in rows[start:start + page_size]],
        "count": count, "page": page, "page_size": page_size,
    }
