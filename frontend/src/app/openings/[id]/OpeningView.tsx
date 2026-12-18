"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import MarketingNav from "@/components/MarketingNav";
import MarketingFooter from "@/components/MarketingFooter";
import { useAuth } from "@/context/AuthContext";
import { ApiError, jobOpenings, type PublicOpening } from "@/lib/api";
import { openingFacts, openingPath } from "@/lib/openings";
import { nextQuery } from "@/lib/redirect";
import "@/app/landing.css";

/** A live job opening, for anyone. Apply sends signed-out visitors through sign-in first. */
export default function OpeningView({ id, initial }: { id: number; initial: PublicOpening | null }) {
  const { user } = useAuth();
  const [opening, setOpening] = useState<PublicOpening | null>(initial);
  const [missing, setMissing] = useState(false);

  // Only when the server couldn't reach the API: load it in the browser.
  useEffect(() => {
    if (initial) return;
    jobOpenings.get(id).then((loaded) => {
      setOpening(loaded);
      if (window.location.pathname !== openingPath(loaded)) window.history.replaceState(null, "", openingPath(loaded));
    }).catch((err) => {
      if (err instanceof ApiError && err.status === 404) setMissing(true);
    });
  }, [id, initial]);

  const applyPath = `${opening ? openingPath(opening) : `/openings/${id}`}/apply`;
  const applyHref = user ? applyPath : `/login${nextQuery(applyPath)}`;

  return (
    <div style={{ background: "var(--page)", color: "var(--ink)", minHeight: "100vh" }}>
      <MarketingNav />
      <main className="mx-auto max-w-3xl px-5 pb-20 pt-28">
        {missing ? (
          <p className="text-center text-sm" style={{ color: "var(--ink-dim)" }}>
            This job opening is closed or doesn&apos;t exist. <Link href="/jobs" className="underline">Browse live jobs</Link>
          </p>
        ) : !opening ? (
          <p className="text-center text-sm" style={{ color: "var(--ink-dim)" }}>Loading…</p>
        ) : (
          <article>
            <p className="text-sm font-semibold" style={{ color: "var(--ink-dim)" }}>{opening.organization}</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">{opening.title}</h1>
            <div className="mt-3 flex flex-wrap gap-2">
              {openingFacts(opening).map((fact) => (
                <span key={fact} className="rounded-full px-3 py-1 text-xs font-semibold"
                  style={{ background: "var(--color-paper-2)", border: "2px solid var(--ink)" }}>
                  {fact}
                </span>
              ))}
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link href={applyHref} className="rounded-full px-6 py-2.5 text-sm font-semibold hover:opacity-90"
                style={{ background: "var(--ink)", color: "var(--page)" }}>
                Apply
              </Link>
              <span className="text-xs" style={{ color: "var(--ink-faint)" }}>
                {user ? "Your EvaluLabs profile fills in the form." : "Sign in or create a free account to apply. Your profile fills in the form."}
              </span>
            </div>
            {opening.skills.length > 0 && (
              <div className="mt-8">
                <h2 className="font-display text-[21px] font-bold tracking-[-0.03em]" style={{ color: "var(--ink-faint)" }}>Skills</h2>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {opening.skills.map((skill) => (
                    <span key={skill} className="rounded-full px-2.5 py-1 text-xs" style={{ background: "var(--surface)", border: "2px solid var(--ink)" }}>{skill}</span>
                  ))}
                </div>
              </div>
            )}
            <div className="mt-8">
              <h2 className="font-display text-[21px] font-bold tracking-[-0.03em]" style={{ color: "var(--ink-faint)" }}>About the role</h2>
              <div className="mt-2 whitespace-pre-line text-[15px] leading-relaxed" style={{ color: "var(--ink)" }}>{opening.description}</div>
            </div>
            {opening.questions.length > 0 && (
              <p className="mt-8 text-sm" style={{ color: "var(--ink-dim)" }}>
                The application also asks {opening.questions.length} question{opening.questions.length === 1 ? "" : "s"} from {opening.organization}.
              </p>
            )}
          </article>
        )}
      </main>
      <MarketingFooter />
    </div>
  );
}
