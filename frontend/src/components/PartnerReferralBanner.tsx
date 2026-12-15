"use client";

import { useEffect, useState } from "react";
import { PARTNER_REF_KEY } from "@/components/ReferralTracker";

export default function PartnerReferralBanner() {
  const [code, setCode] = useState<string | null>(null);

  useEffect(() => {
    setCode(localStorage.getItem(PARTNER_REF_KEY));
  }, []);

  if (!code) return null;

  return (
    <div className="mb-6 max-w-[520px] rotate-[-1deg] rounded-2xl border-2 border-[var(--ink)] bg-[var(--lime)] px-5 py-4 text-[14.5px] leading-relaxed text-[var(--ink)] shadow-[4px_4px_0_var(--coral)]">
      Referred by partner <span className="font-bold tabular-nums">{code}</span>.
      Use this code on the enterprise form or at checkout on Pricing so your partner is credited.
    </div>
  );
}
