"use client";

import { usePathname } from "next/navigation";
import { isAdminPath, isLiveInterviewPath } from "@/lib/supportChatPaths";
import SupportChatWidget from "@/components/SupportChatWidget";

/** Site-wide help chat — hidden during an active mock interview session and in the admin UI. */
export default function SupportChatGate() {
  const pathname = usePathname() ?? "";
  if (isLiveInterviewPath(pathname) || isAdminPath(pathname)) {
    return null;
  }
  return <SupportChatWidget />;
}
