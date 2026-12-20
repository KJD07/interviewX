"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import Script from "next/script";
import { useRouter } from "next/navigation";
import { FiLock, FiMail } from "react-icons/fi";

import { useAuth } from "@/context/AuthContext";
import { ApiError, careers, type Job, type CandidateProfile } from "@/lib/api";
import { Card, CardHeader } from "@/components/ui";
import {
  connectGmail, disconnectGmail, GMAIL_CLIENT_ID, GMAIL_DRAFTS_URL, gmailComposeUrl, gmailConnected,
  saveGmailDraft, subscribeToGmail,
} from "@/lib/gmail";

export function GmailScript() {
  return GMAIL_CLIENT_ID ? <Script src="https://accounts.google.com/gsi/client" strategy="afterInteractive" /> : null;
}

export function GmailProfileCard() {
  const { user } = useAuth();
  const owner = user?.id ?? 0;
  const connected = useSyncExternalStore(subscribeToGmail, () => gmailConnected(owner), () => false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  function changeConnection() {
    setBusy(true);
    setNotice("");
    const change = connected ? disconnectGmail(owner) : connectGmail(owner);
    void change.then(() => setNotice(connected ? "Gmail disconnected." : "Gmail connected in this tab."))
      .catch((error: unknown) => setNotice(error instanceof Error ? error.message : "Could not change the Gmail connection."))
      .finally(() => setBusy(false));
  }

  return (
    <Card>
      <GmailScript />
      <CardHeader title="Gmail" />
      <p className="text-sm text-[var(--ink-dim)]">
        Connect Gmail to save an application draft with your resume attached. You review and send it in Gmail.
        The connection lasts for this tab and expires after about an hour.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {GMAIL_CLIENT_ID ? (
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !owner} onClick={changeConnection}>
            {busy ? "Working…" : connected ? "Disconnect" : "Connect"}
          </button>
        ) : (
          <span className="text-sm">You can open a prefilled email in Gmail and attach your resume manually.</span>
        )}
        {!connected && GMAIL_CLIENT_ID && (
          <a className="text-sm underline" href="https://myaccount.google.com/connections" target="_blank" rel="noreferrer">
            Manage Google permissions
          </a>
        )}
      </div>
      {notice && <p className="mt-2 text-sm" role="status">{notice}</p>}
    </Card>
  );
}

export function RecruiterEmailButton({
  job, kind, profile, canEmail,
}: {
  job: Job;
  kind: NonNullable<Job["recruiter_email_kind"]>;
  profile: CandidateProfile | null;
  canEmail: boolean;
}) {
  const { user } = useAuth();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [upsell, setUpsell] = useState(false);
  const [showFallback, setShowFallback] = useState(!GMAIL_CLIENT_ID);
  const [manual, setManual] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<{ draft: string; drafts: string } | null>(null);

  const label = kind === "posting" ? "Email the recruiter directly" : "Email the hiring team";

  function showError(problem: unknown) {
    if (problem instanceof ApiError && (problem.code === "no_resume" || problem.code === "resume_missing")) {
      router.push("/profile");
    } else if (problem instanceof ApiError && problem.code === "paid_only") {
      setUpsell(true);
    } else {
      setError(problem instanceof Error ? problem.message : "Could not prepare the email.");
    }
  }

  function ready() {
    if (!canEmail) {
      setUpsell((previous) => !previous);
      return false;
    }
    if (profile && !profile.has_resume) {
      router.push("/profile");
      return false;
    }
    setError("");
    return true;
  }

  function openManual() {
    if (!ready()) return;
    const tab = window.open("about:blank", "_blank");
    if (!tab) {
      setError("The browser blocked the Gmail tab. Allow popups and try again.");
      return;
    }
    tab.opener = null;
    setBusy(true);
    void careers.recruiterEmail(job.id).then((text) => {
      if (tab.closed) {
        setError("The Gmail tab was closed. Click Open in Gmail instead to try again.");
        return;
      }
      tab.location.replace(gmailComposeUrl(text));
      setManual(true);
    }).catch((problem: unknown) => {
      tab.close();
      showError(problem);
    }).finally(() => setBusy(false));
  }

  function createDraft() {
    if (!GMAIL_CLIENT_ID && canEmail) {
      openManual();
      return;
    }
    if (!ready() || !user) return;

    // Keep GIS on the original click stack. The API calls start after consent.
    const authorization = connectGmail(user.id);
    setBusy(true);
    setSaved(null);
    setManual(false);
    void authorization.then(async (token) => {
      const draft = await careers.recruiterEmail(job.id);
      const attachment = await careers.resumeAttachment(profile?.resume_filename);
      setSaved(await saveGmailDraft(token, draft, attachment));
      setShowFallback(false);
    }).catch((problem: unknown) => {
      setShowFallback(true);
      showError(problem);
    }).finally(() => setBusy(false));
  }

  return (
    <div className="w-fit max-w-full space-y-2" data-ph-no-capture>
      <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={createDraft} aria-expanded={!canEmail ? upsell : undefined}>
        {canEmail ? <FiMail aria-hidden="true" /> : <FiLock aria-hidden="true" />}
        {busy ? "Preparing email…" : label}
        {!canEmail && <span className="sr-only"> (paid feature)</span>}
      </button>
      {upsell && (
        <p className="max-w-xs text-sm">
          Draft application emails to published hiring addresses with a paid plan.{" "}
          <Link href="/pricing" className="font-bold underline">See pricing</Link>
        </p>
      )}
      {canEmail && showFallback && (
        <button type="button" className="block text-sm underline" disabled={busy} onClick={openManual}>
          Open in Gmail instead
        </button>
      )}
      {error && <p role="alert" className="max-w-xs text-sm">{error}</p>}
      {manual && <p role="status" className="max-w-xs text-sm">Attach your resume in Gmail before sending.</p>}
      {saved && (
        <p role="status" className="max-w-xs text-sm">
          Draft saved in your Gmail.{" "}
          <a href={GMAIL_DRAFTS_URL} target="_blank" rel="noreferrer" className="font-bold underline"
            onClick={(event) => { event.preventDefault(); window.open(saved.draft, "_blank", "noopener,noreferrer"); }}>
            Open draft
          </a>{" "}
          <button type="button" className="underline" onClick={() => window.open(saved.drafts, "_blank", "noopener,noreferrer")}>
            View Drafts
          </button>
        </p>
      )}
    </div>
  );
}
