"use client";
import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import ProtectedRoute from "@/components/ProtectedRoute";
import AppShell from "@/components/AppShell";
import { ICE_SERVERS, LIVE_RECONNECT_MS, WS_FORBIDDEN, WS_UNAUTHENTICATED, openLiveSocket } from "@/lib/liveCamera";

type ViewState = "connecting" | "waiting" | "live" | "offline" | "unreachable" | "denied" | "error";

// Re-asks for an offer this many times after a peer connection fails before
// leaving the "unreachable" message up.
const MAX_ICE_RETRIES = 3;

const STATE_COPY: Record<ViewState, string> = {
  connecting: "Connecting…",
  waiting: "Waiting for the candidate's camera to come online…",
  live: "Live",
  offline: "The candidate's camera went offline. The view resumes if it reconnects.",
  unreachable: "Couldn't reach the candidate's camera from this network. Retrying…",
  denied: "This session isn't live, or you don't have permission to watch it (live viewing must be enabled for your org).",
  error: "Couldn't connect. Retrying…",
};

export default function LiveCameraViewPage() {
  const params = useParams<{ sessionId: string }>();
  const sessionId = Number(params.sessionId);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [state, setState] = useState<ViewState>("connecting");
  // Some mobile browsers still refuse programmatic play() even on a muted
  // video (no direct user gesture on this call) — surfaced as a black
  // frame with `state` already "live". Falls back to a manual tap.
  const [needsTap, setNeedsTap] = useState(false);

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    let ws: WebSocket | null = null;
    let pc: RTCPeerConnection | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshedForAuth = false;
    let iceRetries = 0;

    const closePeer = () => {
      pc?.close();
      pc = null;
    };

    const askForOffer = () => {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "viewer-join" }));
    };

    const connect = async (refreshToken = false) => {
      const socket = await openLiveSocket(sessionId, "view", refreshToken);
      if (cancelled) {
        socket.close();
        return;
      }
      ws = socket;

      socket.onopen = () => {
        if (cancelled) return;
        refreshedForAuth = false;
        setState("waiting");
        askForOffer();
      };

      // Reconnect on any drop. An expired access token gets one refresh;
      // a refusal after that (or a 4403) means no access, so stop.
      socket.onclose = (evt) => {
        if (cancelled || ws !== socket) return;
        closePeer();
        if (evt.code === WS_FORBIDDEN || (evt.code === WS_UNAUTHENTICATED && refreshedForAuth)) {
          setState("denied");
          return;
        }
        const refresh = evt.code === WS_UNAUTHENTICATED;
        refreshedForAuth = refresh;
        if (!refresh) setState("error");
        retryTimer = setTimeout(() => connect(refresh), LIVE_RECONNECT_MS);
      };

      socket.onmessage = async (msgEvt) => {
        if (cancelled || ws !== socket) return;
        const msg = JSON.parse(msgEvt.data);

        // The candidate's side (re)connected after we joined — our earlier
        // viewer-join went nowhere, so ask again.
        if (msg.type === "publisher-ready") {
          closePeer();
          iceRetries = 0;
          setState("waiting");
          askForOffer();
          return;
        }

        if (msg.type === "publish-left") {
          closePeer();
          setState("offline");
          return;
        }

        if (msg.type === "ice-candidate" && pc && msg.candidate) {
          try {
            await pc.addIceCandidate(msg.candidate);
          } catch {
            // benign — a late/duplicate candidate
          }
          return;
        }

        if (msg.type === "offer") {
          closePeer();
          const peer = new RTCPeerConnection({ iceServers: ICE_SERVERS });
          pc = peer;
          peer.ontrack = (e) => {
            const video = videoRef.current;
            if (video) {
              video.srcObject = e.streams[0];
              video.play().catch(() => setNeedsTap(true));
            }
            setState("live");
          };
          // ontrack fires before the media path exists; if ICE can't find a
          // route (strict NATs with no TURN relay) the video stays black, so
          // say so and ask for a fresh offer a few times.
          peer.onconnectionstatechange = () => {
            if (pc !== peer) return;
            if (peer.connectionState === "connected") {
              iceRetries = 0;
            } else if (peer.connectionState === "failed") {
              closePeer();
              setState("unreachable");
              if (iceRetries < MAX_ICE_RETRIES) {
                iceRetries += 1;
                retryTimer = setTimeout(askForOffer, LIVE_RECONNECT_MS);
              }
            }
          };
          peer.onicecandidate = (e) => {
            if (e.candidate) socket.send(JSON.stringify({ type: "ice-candidate", candidate: e.candidate }));
          };
          await peer.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          const answer = await peer.createAnswer();
          await peer.setLocalDescription(answer);
          socket.send(JSON.stringify({ type: "answer", sdp: answer }));
        }
      };
    };

    setState("connecting");
    setNeedsTap(false);
    connect();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      ws?.close();
      closePeer();
    };
  }, [sessionId]);

  return (
    <ProtectedRoute>
      <AppShell enterprise>
        <div className="min-h-screen" style={{ background: "var(--page)" }}>
          <main className="max-w-5xl mx-auto px-4 md:px-8 py-10 fade-up">
            <Link
              href="/enterprise/interviews"
              className="inline-flex items-center gap-1 text-xs font-medium mb-4 hover:opacity-70"
              style={{ color: "var(--ink-dim)" }}
            >
              ← Back to interviews
            </Link>
            <p className="text-xs font-semibold uppercase tracking-wider mb-1" style={{ color: "var(--ink-faint)" }}>
              Enterprise · Live candidate view
            </p>
            <h1 className="font-display text-3xl font-bold mb-6" style={{ color: "var(--ink)" }}>
              Session #{sessionId}
            </h1>

            <div
              className="rounded-3xl overflow-hidden shadow-[0_8px_32px_rgba(28,26,22,0.06)]"
              style={{ border: "1px solid var(--border)", background: "var(--surface)" }}
            >
              <div className="relative aspect-video" style={{ background: "var(--hero-bg)" }}>
                {/* No audio track is ever published (the candidate's camera
                    capture is video-only), so muting costs nothing and is
                    required for autoplay to reliably start on mobile
                    browsers — an unmuted <video> is the classic cause of a
                    "connected but black" live view. */}
                <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-contain" />
                {state === "live" && needsTap && (
                  <button
                    onClick={() => {
                      videoRef.current?.play().then(() => setNeedsTap(false)).catch(() => {});
                    }}
                    className="absolute inset-0 flex items-center justify-center text-sm font-semibold text-white"
                    style={{ background: "rgba(0,0,0,0.5)" }}
                  >
                    Tap to play
                  </button>
                )}
                {state !== "live" && (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <p className="text-sm text-white/80">{STATE_COPY[state]}</p>
                  </div>
                )}
              </div>
              <div className="px-6 py-4 flex items-center gap-2" style={{ borderTop: "1px solid var(--border)" }}>
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ background: state === "live" ? "var(--success)" : "var(--ink-faint)" }}
                />
                <span className="text-sm" style={{ color: "var(--ink-dim)" }}>{STATE_COPY[state]}</span>
              </div>
            </div>

            <p className="text-xs mt-4" style={{ color: "var(--ink-faint)" }}>
              This stream is peer-to-peer and never recorded or stored — closing this page ends it.
            </p>
          </main>
        </div>
      </AppShell>
    </ProtectedRoute>
  );
}
