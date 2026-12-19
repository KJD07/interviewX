import type { Metadata } from "next";
import StructuredData from "@/components/StructuredData";
import {
  breadcrumbSchema,
  enterpriseServiceSchema,
  enterpriseSoftwareSchema,
  faqSchema,
  pageMetadata,
  webPageSchema,
} from "@/lib/seo";
import { ENTERPRISE_FAQS } from "./faqs";

const DESCRIPTION =
  "EvaluLabs Enterprise is a hiring management platform: post jobs, screen applicants with AI interviews on your own questions, review scored reports and shortlist.";

export const metadata: Metadata = pageMetadata({
  // The root template appends "| EvaluLabs".
  title: "Hiring Management Platform with AI Interviews",
  description: DESCRIPTION,
  path: "/enterprise",
  keywords: [
    "hiring management platform",
    "hiring management software",
    "hiring management service",
    "AI hiring platform",
    "AI recruitment software",
    "AI interview software",
    "AI candidate screening",
    "pre-employment screening",
    "structured interviews",
    "post job openings",
    "applicant screening",
    "talent search",
    "interview proctoring",
    "campus hiring",
    "hiring platform India",
  ],
});

export default function EnterpriseHomeLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <StructuredData
        schema={[
          webPageSchema({
            name: "EvaluLabs Enterprise: hiring management platform with AI interviews",
            description: DESCRIPTION,
            path: "/enterprise",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Enterprise hiring", path: "/enterprise" },
          ]),
          enterpriseSoftwareSchema(),
          enterpriseServiceSchema(),
          faqSchema(ENTERPRISE_FAQS, { path: "/enterprise" }),
        ]}
      />
      {children}
    </>
  );
}
