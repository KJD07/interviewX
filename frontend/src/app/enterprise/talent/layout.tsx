import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Find candidates",
  description: "Paste a job description to find the best-fitting EvaluLabs candidates.",
  path: "/enterprise/talent",
  noIndex: true,
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
