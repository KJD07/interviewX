"use client";
import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";

export default function ProtectedRoute({
  children,
  redirect = true,
}: {
  children: React.ReactNode;
  /** When false, logged-out visitors stay on the page and see nothing from this gate. */
  redirect?: boolean;
}) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (redirect && !loading && !user) {
      // Keep the query string too (e.g. /jobs?job=5), so sign-in returns to the same view.
      const here = (pathname || "/dashboard") + (typeof window !== "undefined" ? window.location.search : "");
      router.replace(`/login?next=${encodeURIComponent(here)}`);
    }
  }, [redirect, loading, user, router, pathname]);

  // While we're still checking localStorage for a session, render nothing
  // rather than redirecting prematurely.
  if (loading || !user) return null;
  return <>{children}</>;
}