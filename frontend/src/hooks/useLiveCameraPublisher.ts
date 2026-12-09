// src/hooks/useLiveCameraPublisher.ts
// Superuser-opt-in-only (session.live_camera_enabled, set server-side from
// apps.enterprise.Organization.live_camera_enabled — see
// InterviewSessionSerializer): WebRTC-publishes the candidate's existing
// proctoring camera stream so an org member can watch it live on
// /enterprise. A no-op whenever the flag is off, which is every org by
// default — nothing here runs, connects, or captures anything extra in
// that case.
//
// Deliberately lightweight even when enabled: this only opens one small
// WebSocket to wait for a viewer, announcing itself with "publisher-ready"
// so a viewer who was already waiting asks again. No video encoding/
// streaming happens (no RTCPeerConnection, no addTrack) until a viewer
// actually joins and asks for an offer — so an org whose live view nobody is watching pays no
// meaningful CPU/network cost beyond that idle socket.
"use client";

import { useEffect, useRef } from "react";
import type { InterviewSession } from "@/lib/api";
import { ICE_SERVERS, LIVE_RECONNECT_MS, WS_FORBIDDEN, WS_UNAUTHENTICATED, openLiveSocket } from "@/lib/liveCamera";

export function useLiveCameraPublisher(session: InterviewSession | null, stream: MediaStream | null) {
  const pcRef = useRef<RTCPeerConnection | null>(null);

  useEffect(() => {
    const enabled = !!session?.live_camera_enabled && session.status === "in_progress" && !!stream;
    if (!enabled) return;

    let cancelled = false;
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshedForAuth = false;

    const cleanupPeer = () => {
      pcRef.current?.close();
      pcRef.current = null;
    };

    const connect = async (refreshToken = false) => {
      const socket = await openLiveSocket(session!.id, "publish", refreshToken);
      if (cancelled) {
        socket.close();
        return;
      }
      ws = socket;

      // A viewer may already be waiting (they opened the page before the
      // candidate's camera came on, or before this socket reconnected) —
      // their one-off viewer-join went to nobody, so tell them to ask again.
      socket.onopen = () => {
        refreshedForAuth = false;
        socket.send(JSON.stringify({ type: "publisher-ready" }));
      };

      // Keep the publisher reachable for the whole interview: reconnect on
      // any drop (network blip, backend restart), refreshing the access
      // token once if that's why it was refused.
      socket.onclose = (evt) => {
        if (cancelled || ws !== socket) return;
        cleanupPeer();
        if (evt.code === WS_FORBIDDEN) return;
        const refresh = evt.code === WS_UNAUTHENTICATED;
        if (refresh && refreshedForAuth) return;
        refreshedForAuth = refresh;
        retryTimer = setTimeout(() => connect(refresh), LIVE_RECONNECT_MS);
      };

      socket.onmessage = async (evt) => {
        if (cancelled || ws !== socket) return;
        const msg = JSON.parse(evt.data);

        if (msg.type === "view-left") {
          cleanupPeer();
          return;
        }

        if (msg.type === "answer" && pcRef.current) {
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          return;
        }

        if (msg.type === "ice-candidate" && pcRef.current && msg.candidate) {
          try {
            await pcRef.current.addIceCandidate(msg.candidate);
          } catch {
            // benign — a late/duplicate candidate
          }
          return;
        }

        // A viewer connected and is asking for a fresh offer.
        if (msg.type === "viewer-join") {
          cleanupPeer();
          const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
          pcRef.current = pc;
          stream!.getTracks().forEach((track) => pc.addTrack(track, stream!));
          pc.onicecandidate = (e) => {
            if (e.candidate) socket.send(JSON.stringify({ type: "ice-candidate", candidate: e.candidate }));
          };
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socket.send(JSON.stringify({ type: "offer", sdp: offer }));
        }
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      ws?.close();
      cleanupPeer();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, session?.live_camera_enabled, session?.status, stream]);
}
