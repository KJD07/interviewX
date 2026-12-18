"use client";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import ProtectedRoute from "@/components/ProtectedRoute";
import { organizations, ApiError, InviteDetails } from "@/lib/api";
import { INTERVIEW_INSTRUCTIONS } from "@/components/InterviewInstructionsModal";

// Candidate-facing entry point for an org's proctored/real interview invite.
//
// Three screens, and nothing is timed on any of them:
//   1. details — what the interview is (GET, changes nothing),
//   2. ready — rules + camera/mic check, then start() creates the session,
//   3. the interview page's full-screen prompt, whose button calls
//      interviews.begin() — that is the only thing that starts the clock.
// So opening the link just to see what it is costs the candidate nothing.
// Starting the session reuses interviews.start()'s exact counterpart on the
// backend (see apps.enterprise.views.OrgInviteStartView) and then hands off
// to the SAME /interview/[sessionId] chat page every consumer session
// uses — nothing about the interview flow itself is different here.
//
// Camera/mic access is probed here, BEFORE organizations.invites.start() is
// ever called — start() is what creates the InterviewSession, marks the
// invite STARTED, so a permission
// failure must happen before that call, not after. This keeps a denied/
// unavailable camera from burning the invite: the link stays PENDING and
// usable again later (different device/browser) if access can't be granted
// here.
type Step = "loading" | "details" | "ready" | "requesting_media" | "starting" | "error" | "load_error" | "wrong_account";

function formatExpiry(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

const STATE_NOTES: Partial<Record<InviteDetails["state"], string>> = {
  finished: "You've already submitted this interview. There's nothing more to do here.",
  expired: "This invite has expired. Contact the hiring team if you still want to take it.",
  unavailable: "This invite is no longer available. Contact the hiring team.",
};

export default function InviteStartPage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const { user, loading: authLoading, logout } = useAuth();
  const [step, setStep] = useState<Step>("loading");
  const [error, setError] = useState("");
  const [details, setDetails] = useState<InviteDetails | null>(null);
  // Set when the invite went to another address: shown partly hidden ("r•••@thapar.edu").
  const [invitedEmail, setInvitedEmail] = useState("");

  /** Signed in as someone else: offer to switch account instead of a dead end. */
  const showWrongAccount = (err: unknown) => {
    if (!(err instanceof ApiError) || err.code !== "WRONG_ACCOUNT") return false;
    const body = err.body as { invited_email?: string } | undefined;
    setInvitedEmail(body?.invited_email ?? "");
    setStep("wrong_account");
    return true;
  };

  useEffect(() => {
    if (authLoading || !user || step !== "loading") return;
    let cancelled = false;
    organizations.invites
      .details(params.token)
      .then((d) => {
        if (cancelled) return;
        setDetails(d);
        setStep("details");
      })
      .catch((err) => {
        if (cancelled || showWrongAccount(err)) return;
        setError(err instanceof ApiError ? err.detail : "Could not load this invite.");
        setStep("load_error");
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user, params.token]);

  const beginInterview = async () => {
    setError("");
    setStep("requesting_media");
    try {
      // Only probing that permission can be granted — this stream isn't
      // kept around. The interview page's own proctoring hook requests its
      // own camera stream once the session actually starts.
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      stream.getTracks().forEach((t) => t.stop());
    } catch {
      setError(
        "This interview requires camera and microphone access. Please allow both and try again, or reopen this link on a device/browser where you can grant permission — this link stays valid until it expires."
      );
      setStep("error");
      return;
    }

    setStep("starting");
    try {
      const res = await organizations.invites.start(params.token);
      router.replace(`/interview/${res.session_id}`);
    } catch (err) {
      if (showWrongAccount(err)) return;
      setError(err instanceof ApiError ? err.detail : "Could not start this interview.");
      setStep("error");
    }
  };

  return (
    <ProtectedRoute>
      <div className="auth-landscape min-h-screen flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-lg text-center">
          {step === "loading" && <p style={{ color: "var(--ink-dim)" }}>Loading…</p>}

          {step === "load_error" && (
            <div
              className="rounded-[20px] p-6 shadow-lg fade-up"
              style={{ background: "var(--surface)", border: "2px solid var(--ink)" }}
            >
              <p className="text-sm" style={{ color: "var(--danger)" }}>
                {error}
              </p>
            </div>
          )}

          {step === "wrong_account" && (
            <div
              className="rounded-[20px] p-6 shadow-lg fade-up"
              style={{ background: "var(--surface)", border: "2px solid var(--ink)" }}
            >
              <p className="text-xs font-bold mb-1" style={{ color: "var(--accent)" }}>
                Interview invitation
              </p>
              <h2 className="font-display text-xl font-bold mb-2" style={{ color: "var(--ink)" }}>
                This invite is for another account
              </h2>
              <p className="text-sm mb-5" style={{ color: "var(--ink-dim)" }}>
                You&apos;re signed in as <strong style={{ color: "var(--ink)" }}>{user?.email}</strong>, but this invite
                was sent to <strong style={{ color: "var(--ink)" }}>{invitedEmail || "a different address"}</strong>.
                Sign in with that address (or create an account with it) to open the interview.
              </p>
              {/* Signing out lets ProtectedRoute send you to sign-in, then back to this invite. */}
              <button type="button" onClick={logout} className="btn btn-primary w-full">
                Sign out and switch account
              </button>
            </div>
          )}

          {step === "details" && details && (
            <div
              className="rounded-xl p-5 sm:p-6 text-left fade-up"
              style={{ background: "var(--surface)", border: "2px solid var(--ink)" }}
            >
              <p className="text-xs font-bold text-center mb-1" style={{ color: "var(--accent)" }}>
                Interview invitation
              </p>
              <h2 className="font-display text-2xl font-bold mb-1 text-center" style={{ color: "var(--ink)" }}>
                {details.role_title}
              </h2>
              <p className="text-sm text-center mb-5" style={{ color: "var(--ink-dim)" }}>
                {details.organization_name}
              </p>

              <dl className="text-sm mb-5 divide-y" style={{ borderColor: "var(--border)" }}>
                {[
                  ["Round", details.round_title],
                  ["Questions", String(details.question_count)],
                  [
                    "Time limit",
                    details.state === "in_progress" && details.seconds_left !== null
                      ? `About ${Math.max(1, Math.round(details.seconds_left / 60))} min left`
                      : `${details.duration_minutes.min}–${details.duration_minutes.max} minutes`,
                  ],
                  ["Format", "Proctored, full-screen, camera & microphone on"],
                  ["Link valid until", formatExpiry(details.expires_at)],
                  ["Invited email", details.candidate_email],
                ].map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-4 py-2" style={{ borderColor: "var(--border)" }}>
                    <dt style={{ color: "var(--ink-faint)" }}>{label}</dt>
                    <dd className="text-right font-medium break-all" style={{ color: "var(--ink)" }}>
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>

              {details.state === "ready" && (
                <>
                  <p
                    className="text-sm rounded-lg px-3 py-2.5 mb-5"
                    style={{ background: "var(--surface-2)", color: "var(--ink-dim)" }}
                  >
                    Nothing has started yet. The timer starts only when you press{" "}
                    <strong style={{ color: "var(--ink)" }}>Start full-screen interview</strong> on the
                    last screen, so you can close this page and come back any time before the link
                    expires.
                  </p>
                  <button
                    onClick={() => setStep("ready")}
                    className="w-full py-2.5 rounded-full text-sm font-semibold transition-opacity"
                    style={{ background: "var(--ink)", color: "var(--c-lime)" }}
                  >
                    Continue
                  </button>
                </>
              )}

              {details.state === "in_progress" && details.session_id !== null && (
                <>
                  <p
                    className="text-sm rounded-lg px-3 py-2.5 mb-5"
                    style={{ background: "var(--surface-2)", color: "var(--ink-dim)" }}
                  >
                    You&apos;ve already started this interview and the timer is running. Resume to
                    pick up where you left off.
                  </p>
                  <button
                    onClick={() => router.replace(`/interview/${details.session_id}`)}
                    className="w-full py-2.5 rounded-full text-sm font-semibold transition-opacity"
                    style={{ background: "var(--ink)", color: "var(--c-lime)" }}
                  >
                    Resume interview
                  </button>
                </>
              )}

              {STATE_NOTES[details.state] && (
                <p className="text-sm text-center" style={{ color: "var(--ink-dim)" }}>
                  {STATE_NOTES[details.state]}
                </p>
              )}
            </div>
          )}

          {step === "ready" && (
            <div
              className="rounded-xl p-5 sm:p-6 text-left fade-up"
              style={{ background: "var(--surface)", border: "2px solid var(--ink)" }}
            >
              <h2 className="font-display text-2xl font-bold mb-1 text-center" style={{ color: "var(--ink)" }}>
                Before you begin
              </h2>
              <p className="text-xs text-center mb-5" style={{ color: "var(--ink-faint)" }}>
                This interview is part of your employer&apos;s hiring process.
              </p>

              <ul className="space-y-2.5 mb-5">
                {INTERVIEW_INSTRUCTIONS.map((line, i) => (
                  <li key={i} className="flex items-start gap-2.5 text-sm" style={{ color: "var(--ink)" }}>
                    <span
                      className="mt-0.5 shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-semibold"
                      style={{ background: "var(--accent-glow)", color: "var(--accent)" }}
                    >
                      {i + 1}
                    </span>
                    <span>{line}</span>
                  </li>
                ))}
              </ul>

              <h3 className="text-sm font-semibold mb-1.5" style={{ color: "var(--ink)" }}>
                Camera & microphone required
              </h3>
              <p className="text-sm mb-6" style={{ color: "var(--ink-dim)" }}>
                As part of this employer&apos;s hiring process, this interview requires camera
                and microphone access. Your camera captures a short clip only around moments
                flagged as unusual (e.g. losing focus, no face visible, another person or a
                phone appearing on camera) — it does not record continuously. If access can&apos;t
                be granted, the interview won&apos;t start and this link stays usable — you can
                try again later or on another device.
              </p>
              <button
                onClick={beginInterview}
                className="w-full py-2.5 rounded-full text-sm font-semibold transition-opacity"
                style={{ background: "var(--ink)", color: "var(--c-lime)" }}
              >
                Grant access & continue
              </button>
              <p className="text-xs text-center mt-3" style={{ color: "var(--ink-faint)" }}>
                The timer still hasn&apos;t started — that happens on the next screen.
              </p>
              <button
                onClick={() => setStep("details")}
                className="w-full mt-2 py-2 text-sm"
                style={{ color: "var(--ink-dim)" }}
              >
                Back
              </button>
            </div>
          )}

          {(step === "requesting_media" || step === "starting") && (
            <p style={{ color: "var(--ink-dim)" }}>
              {step === "requesting_media"
                ? "Requesting camera & microphone access…"
                : "Preparing your interview…"}
            </p>
          )}

          {step === "error" && (
            <div
              className="rounded-[20px] p-6 shadow-lg fade-up"
              style={{ background: "var(--surface)", border: "2px solid var(--ink)" }}
            >
              <p className="text-sm mb-4" style={{ color: "var(--danger)" }}>
                {error}
              </p>
              <button
                onClick={beginInterview}
                className="w-full py-2.5 rounded-full text-sm font-semibold transition-opacity"
                style={{ background: "var(--ink)", color: "var(--c-lime)" }}
              >
                Try again
              </button>
            </div>
          )}
        </div>
      </div>
    </ProtectedRoute>
  );
}
