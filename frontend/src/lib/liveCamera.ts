// src/lib/liveCamera.ts
// Shared WebRTC/WebSocket config for the live camera viewer: the candidate's
// publisher (hooks/useLiveCameraPublisher) and the org member's viewer
// (app/enterprise/live/[sessionId]) must agree on these.
import { getFreshAccessToken, tokens } from "@/lib/api";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

// STUN alone only connects peers whose NATs allow a direct path. A candidate
// and recruiter on strict corporate/mobile networks need a TURN relay, set
// with NEXT_PUBLIC_TURN_URL (+ _USERNAME / _CREDENTIAL).
export const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  ...(process.env.NEXT_PUBLIC_TURN_URL
    ? [{
        urls: process.env.NEXT_PUBLIC_TURN_URL.split(",").map((u) => u.trim()),
        username: process.env.NEXT_PUBLIC_TURN_USERNAME,
        credential: process.env.NEXT_PUBLIC_TURN_CREDENTIAL,
      }]
    : []),
];

// Delay before reopening a dropped signaling socket.
export const LIVE_RECONNECT_MS = 2000;

// Close codes the backend consumer uses for "not signed in" / "not allowed".
export const WS_UNAUTHENTICATED = 4401;
export const WS_FORBIDDEN = 4403;

export function liveSocketUrl(sessionId: number, role: "publish" | "view") {
  const base = API_URL.replace(/^http/, "ws");
  return `${base}/ws/enterprise/live/${sessionId}/?role=${role}`;
}

// Opens the signaling socket with the current access token, refreshed first
// when `refresh` is set (after the server closed with WS_UNAUTHENTICATED —
// access tokens expire mid-interview, and a WebSocket can't use the 401
// auto-refresh that lib/api.ts gives HTTP calls).
export async function openLiveSocket(sessionId: number, role: "publish" | "view", refresh = false) {
  const access = refresh ? await getFreshAccessToken() : tokens.getAccess();
  return new WebSocket(liveSocketUrl(sessionId, role), ["evalulabs.live", "jwt." + (access ?? "")]);
}
