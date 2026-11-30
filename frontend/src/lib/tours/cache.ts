// Local cache for product-tour state.
//
// The backend (User.tour_state, POST /api/auth/tour/) is the source of truth.
// The user's tour_state also rides along in the `ix_user` snapshot, so the
// "should we offer the tour?" decision is instant on reload. This module adds
// the one piece that snapshot can't cover: a write that failed (offline, API
// blip) is kept here, keyed by user id, and wins over the server copy until it
// is flushed — otherwise a stale /me response would re-offer a tour the user
// already finished or skipped.

import type { TourEntry, TourKey, TourState } from "@/lib/api";

const PENDING_KEY = "ix_tour_pending";

type PendingStore = Record<string, TourState>;

function readStore(): PendingStore {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeStore(store: PendingStore) {
  try {
    if (Object.keys(store).length === 0) localStorage.removeItem(PENDING_KEY);
    else localStorage.setItem(PENDING_KEY, JSON.stringify(store));
  } catch {
    // Storage full/blocked: the server write is still attempted.
  }
}

export function readPendingTours(userId: number): TourState {
  return readStore()[String(userId)] ?? {};
}

export function addPendingTour(userId: number, tour: TourKey, entry: TourEntry) {
  const store = readStore();
  store[String(userId)] = { ...(store[String(userId)] ?? {}), [tour]: entry };
  writeStore(store);
}

/** Drop a pending write once the server has it — unless a newer one replaced it meanwhile. */
export function clearPendingTour(userId: number, tour: TourKey, sent: TourEntry) {
  const store = readStore();
  const mine = store[String(userId)];
  const current = mine?.[tour];
  if (!mine || !current || current.at !== sent.at) return;
  delete mine[tour];
  if (Object.keys(mine).length === 0) delete store[String(userId)];
  writeStore(store);
}

/** Server state with any not-yet-saved local writes layered on top. */
export function mergeTourState(server: TourState | undefined, pending: TourState): TourState {
  return { ...(server ?? {}), ...pending };
}
