"use client";

import { useEffect, useState } from "react";
import { FiCheck } from "react-icons/fi";
import { PARTNER_REF_KEY } from "@/components/ReferralTracker";
import { partnerReferrals } from "@/lib/api";

const inputClass =
  "w-full rounded-2xl border-2 border-[var(--ink-faint)] bg-[var(--surface)] px-4 py-3 text-[15px] text-[var(--ink)] transition-colors duration-150 placeholder:text-[var(--ink-faint)] hover:border-[var(--ink)] focus:border-[var(--ink)] focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--olive)]";
const labelClass = "mb-2 block text-[14px] font-bold text-[var(--ink)]";

export default function EnterpriseInterestForm() {
  const [companyName, setCompanyName] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [seatsNeeded, setSeatsNeeded] = useState("50");
  const [referralCode, setReferralCode] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    const stored = localStorage.getItem(PARTNER_REF_KEY);
    if (stored) setReferralCode(stored);
  }, []);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const result = await partnerReferrals.submitLead({
        company_name: companyName.trim(),
        contact_name: contactName.trim(),
        contact_email: contactEmail.trim(),
        seats_needed: Number(seatsNeeded) || 50,
        referral_code: referralCode.trim(),
        message: message.trim(),
      });
      const partnerNote = result.referral_partner
        ? result.converted
          ? ` Your partner ${result.referral_partner} has been credited automatically.`
          : ` We have recorded your referral from ${result.referral_partner}.`
        : "";
      setSuccess(`${result.detail}${partnerNote}`);
      setCompanyName("");
      setContactName("");
      setContactEmail("");
      setMessage("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section id="enterprise-interest" aria-labelledby="enterprise-interest-h" className="scroll-mt-24 px-3 pt-4">
      <div className="rounded-[28px] border-2 border-[var(--ink)] bg-[var(--lime)] px-6 py-12 text-[var(--ink)] sm:rounded-[40px] sm:px-12 sm:py-16 lg:px-16 lg:py-20">
        <div className="mx-auto grid max-w-[1300px] gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:items-start lg:gap-16">
          <div className="lg:sticky lg:top-28">
            <h2
              id="enterprise-interest-h"
              className="font-display text-[40px] font-bold leading-[0.98] tracking-[-0.04em] sm:text-[60px]"
            >
              Tell us about your hiring needs.
            </h2>
            <p className="mt-5 max-w-[440px] text-[17px] leading-relaxed text-[var(--ink-dim)]">
              Share your company details and we&apos;ll set up your enterprise workspace.
              If a partner like Wellfound referred you, include their code. They earn
              commission when you sign up.
            </p>
          </div>

          <div className="rounded-[24px] border-2 border-[var(--ink)] bg-[var(--page)] p-6 shadow-[8px_8px_0_var(--ink)] sm:p-8">
            {success ? (
              <div className="flex flex-col items-start gap-4 py-6 text-[15.5px] leading-relaxed" role="status">
                <span className="grid h-12 w-12 place-items-center rounded-full border-2 border-[var(--ink)] bg-[var(--lime)]">
                  <FiCheck size={22} aria-hidden="true" />
                </span>
                <p>{success}</p>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-5">
                <div className="grid gap-5 sm:grid-cols-2">
                  <label className="block sm:col-span-2">
                    <span className={labelClass}>Company name</span>
                    <input className={inputClass} value={companyName} onChange={(e) => setCompanyName(e.target.value)} required autoComplete="organization" />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Your name</span>
                    <input className={inputClass} value={contactName} onChange={(e) => setContactName(e.target.value)} autoComplete="name" />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Work email</span>
                    <input type="email" className={inputClass} value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} required autoComplete="email" />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Candidate interviews needed</span>
                    <input type="number" min={1} className={inputClass} value={seatsNeeded} onChange={(e) => setSeatsNeeded(e.target.value)} />
                  </label>
                  <label className="block">
                    <span className={labelClass}>Partner referral code</span>
                    <input className={inputClass} value={referralCode} onChange={(e) => setReferralCode(e.target.value)} placeholder="e.g. WELLFOUND" />
                  </label>
                </div>
                <label className="block">
                  <span className={labelClass}>Anything else?</span>
                  <textarea
                    className={`${inputClass} min-h-[110px] resize-y`}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Roles you're hiring for, timeline, current team size…"
                  />
                </label>
                {error && (
                  <p className="text-[14px] font-semibold text-[var(--danger)]" role="alert">
                    {error}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={submitting}
                  aria-busy={submitting}
                  className="inline-flex min-h-[52px] items-center whitespace-nowrap rounded-full border-2 border-[var(--ink)] bg-[var(--ink)] px-7 text-[15px] font-bold text-[var(--lime)] shadow-[4px_4px_0_var(--coral)] transition-transform duration-200 hover:-translate-x-0.5 hover:-translate-y-0.5 active:translate-x-[3px] active:translate-y-[3px] active:shadow-none disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none motion-reduce:hover:translate-x-0 motion-reduce:hover:translate-y-0"
                >
                  {submitting ? "Sending…" : "Request access"}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
