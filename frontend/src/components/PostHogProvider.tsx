"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { trackAccountPage } from "@/lib/accountActivity";
import { identifyUser, trackPageView } from "@/lib/posthog";

export default function PostHogProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user } = useAuth();
  const trackedPage = useRef<string | null>(null);
  const userId = user?.id;
  const isStaff = user?.is_staff;

  useEffect(() => {
    if (!pathname || !userId || isStaff) {
      trackedPage.current = null;
      return;
    }
    const visit = userId + ":" + pathname;
    if (trackedPage.current !== visit) {
      trackedPage.current = visit;
      trackAccountPage(pathname);
    }
  }, [pathname, userId, isStaff]);

  useEffect(() => {
    identifyUser(user);
  }, [user]);

  useEffect(() => {
    if (!pathname || /^\/(?:analytics|malik)(?:\/|$)/.test(pathname)) return;
    trackPageView(pathname);
  }, [pathname]);

  return <>{children}</>;
}
