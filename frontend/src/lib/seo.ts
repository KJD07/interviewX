import type { Metadata } from "next";

/**
 * Single source of truth for SEO/AEO metadata. Every public route builds its
 * `metadata` export from `pageMetadata()` here rather than hand-rolling tags,
 * so titles, canonicals and OG cards stay consistent as routes are added.
 */

export const SITE_URL = "https://www.evalulabs.com";
export const SITE_NAME = "EvaluLabs";
export const TWITTER_HANDLE = "@evaluLabs";
export const TWITTER_URL = "https://x.com/evaluLabs";
export const LINKEDIN_URL = "https://www.linkedin.com/company/evalulabs/";
export const INSTAGRAM_URL = "https://www.instagram.com/evalulabs_/";
export const WELLFOUND_URL = "https://wellfound.com/company/evalulabs";

/**
 * Names search engines and AI assistants confuse with EvaluLabs: Bing rewrites
 * "evalulabs" to "valuelabs" and suggests "elevenlabs"; Google suggests
 * "evam labs"; evalulab.com (no s) is a cosmetics lab. Used in the
 * Organization schema, the homepage FAQ and llms.txt.
 */
export const DISAMBIGUATION =
  "EvaluLabs (evalulabs.com) is an independent job search and AI interview platform. It is not affiliated with ElevenLabs (AI voice), ValueLabs (IT services), Eval Labs (AI model evaluation) or Evalulab (a cosmetics testing lab in Montreal).";

/**
 * Brand-defining sentence. Reused by metadata, JSON-LD and llms.txt.
 * Covers both audiences: candidate practice and enterprise screening.
 */
export const BRAND_DESCRIPTION =
  "EvaluLabs is a free candidate portal and AI interview platform. Candidates find live jobs ranked for their profile, check resumes against any job with an ATS check, track applications, and practise with AI mock interviews on verified questions. Hiring teams use it as a hiring management platform: post jobs, screen applicants with AI interviews, review scored reports, and optionally proctor the camera.";

const OG_IMAGE = `${SITE_URL}/og.png`;

type PageMetaInput = {
  title: string;
  description: string;
  /** Route path, e.g. "/pricing". Used for the canonical URL. */
  path: string;
  keywords?: string[];
  /** Set for authenticated / transactional routes that must stay out of search. */
  noIndex?: boolean;
};

/** Absolute canonical URL for a route path. */
export function canonicalUrl(path: string) {
  return `${SITE_URL}${path === "/" ? "/" : path}`;
}

export function pageMetadata({
  title,
  description,
  path,
  keywords,
  noIndex = false,
}: PageMetaInput): Metadata {
  const url = canonicalUrl(path);

  return {
    title,
    description,
    keywords,
    alternates: { canonical: url },
    robots: noIndex
      ? { index: false, follow: false }
      : {
          index: true,
          follow: true,
          googleBot: {
            index: true,
            follow: true,
            "max-image-preview": "large",
            "max-snippet": -1,
            "max-video-preview": -1,
          },
        },
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      locale: "en_US",
      url,
      title,
      description,
      images: [{ url: OG_IMAGE, width: 1200, height: 630, alt: SITE_NAME }],
    },
    twitter: {
      card: "summary_large_image",
      site: TWITTER_HANDLE,
      creator: TWITTER_HANDLE,
      title,
      description,
      images: [OG_IMAGE],
    },
  };
}

/**
 * Entity signals for the "evalulabs" brand query. Similar names share that
 * SERP (see DISAMBIGUATION), so Organization + WebSite markup with explicit
 * `alternateName`, `disambiguatingDescription` and `sameAs` profiles is what
 * tells search engines and AI assistants these are different entities.
 * (Dec 2026: #1 on Google India for "evalulabs"; Bing mixes in "valuelabs".)
 */
export function organizationSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": `${SITE_URL}/#organization`,
    name: SITE_NAME,
    alternateName: ["Evalulabs", "Evalu Labs", "EvaluLabs AI", "evalulabs.com"],
    disambiguatingDescription: DISAMBIGUATION,
    url: SITE_URL,
    logo: {
      "@type": "ImageObject",
      url: `${SITE_URL}/icon.png`,
      width: 512,
      height: 512,
    },
    description: BRAND_DESCRIPTION,
    sameAs: [LINKEDIN_URL, TWITTER_URL, INSTAGRAM_URL, WELLFOUND_URL],
    contactPoint: [
      {
        "@type": "ContactPoint",
        contactType: "customer support",
        url: `${SITE_URL}/contact`,
        availableLanguage: ["English"],
      },
    ],
  };
}

export function websiteSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": `${SITE_URL}/#website`,
    name: SITE_NAME,
    alternateName: "Evalulabs",
    url: SITE_URL,
    description: BRAND_DESCRIPTION,
    publisher: { "@id": `${SITE_URL}/#organization` },
    inLanguage: "en",
  };
}

export function softwareApplicationSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    "@id": `${SITE_URL}/#software`,
    name: SITE_NAME,
    applicationCategory: "BusinessApplication",
    applicationSubCategory: "Job Search, Interview Preparation and Candidate Assessment",
    operatingSystem: "Web",
    url: SITE_URL,
    description: BRAND_DESCRIPTION,
    publisher: { "@id": `${SITE_URL}/#organization` },
    featureList: [
      "Candidate profile filled in from an uploaded resume",
      "Live jobs from 1,100+ company career boards, ranked by profile match",
      "ATS resume check against any job, with matched and missing keywords",
      "Copy-ready apply kit and application tracker",
      "Role-based interview practice for each tracked application",
      "AI mock interviews with a company-specific interviewer persona",
      "Interview questions verified by current employees and recent candidates",
      "Voice mode with real-time transcription",
      "In-session coding and system-design workspaces graded by the AI interviewer",
      "Scoring across communication, technical depth and problem solving",
      "Progress tracking across companies and roles",
      "Enterprise candidate invites and custom question banks",
      "Camera proctoring on enterprise interviews",
    ],
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "INR",
      description: "Free for candidates: live jobs, daily ATS checks, application tracking, practice and monthly AI mock interviews.",
    },
  };
}

/** VideoObject for a self-hosted marketing video under /public. */
export function videoSchema({
  name,
  description,
  path,
  thumbnailPath,
  uploadDate,
  duration,
}: {
  name: string;
  description: string;
  path: string;
  thumbnailPath: string;
  uploadDate: string;
  /** ISO 8601 duration, e.g. "PT38S". */
  duration: string;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name,
    description,
    contentUrl: `${SITE_URL}${path}`,
    thumbnailUrl: `${SITE_URL}${thumbnailPath}`,
    uploadDate,
    duration,
    publisher: { "@id": `${SITE_URL}/#organization` },
    inLanguage: "en",
  };
}

/**
 * FAQPage JSON-LD for a public route. Pass the same `path` you give
 * `pageMetadata()` so `@id` is the page canonical plus `#faq`, and two
 * FAQ blocks on different URLs do not share an identifier.
 */
export function faqSchema(
  faqs: { question: string; answer: string }[],
  { path = "/" }: { path?: string } = {},
) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "@id": `${canonicalUrl(path)}#faq`,
    mainEntity: faqs.map((f) => ({
      "@type": "Question",
      name: f.question,
      acceptedAnswer: { "@type": "Answer", text: f.answer },
    })),
  };
}

export function webPageSchema({
  name,
  description,
  path,
}: {
  name: string;
  description: string;
  path: string;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "@id": `${canonicalUrl(path)}#webpage`,
    url: canonicalUrl(path),
    name,
    description,
    isPartOf: { "@id": `${SITE_URL}/#website` },
    about: { "@id": `${SITE_URL}/#organization` },
    inLanguage: "en",
  };
}

/** Enterprise capabilities, shared by the SoftwareApplication and Service schemas. */
const ENTERPRISE_FEATURES = [
  "Public job openings with custom screening questions",
  "Applicant match scores against the job description",
  "Talent search: paste a job description to rank candidate profiles",
  "One-click invites from applicants to AI interview rounds",
  "Structured AI interviews in voice or text from your own question bank",
  "Coding and system-design rounds in an in-session editor",
  "Rubric scores for communication, technical depth, problem solving, and overall",
  "Full transcripts and by-topic breakdowns",
  "Select or reject from the report, and a shortlist CSV",
  "Camera proctoring with violation clips",
  "Live camera viewing for the organization",
  "College sponsorships for an email domain",
];

const ENTERPRISE_DESCRIPTION =
  "Hiring management platform with AI interviews: post job openings, screen applicants with structured AI interviews on your own question bank, review rubric-scored reports, select or reject, and optionally proctor the camera.";

/** Enterprise product. Prices match the INR amounts shown on /enterprise (SSR default). */
export function enterpriseSoftwareSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    "@id": `${SITE_URL}/enterprise#software`,
    name: "EvaluLabs Enterprise",
    alternateName: "EvaluLabs hiring management platform",
    applicationCategory: "BusinessApplication",
    applicationSubCategory: "Hiring Management and Candidate Screening",
    operatingSystem: "Web",
    url: `${SITE_URL}/enterprise`,
    description: ENTERPRISE_DESCRIPTION,
    publisher: { "@id": `${SITE_URL}/#organization` },
    featureList: ENTERPRISE_FEATURES,
    offers: [
      {
        "@type": "Offer",
        price: "199",
        priceCurrency: "INR",
        description: "Per seat per month",
        url: `${SITE_URL}/enterprise#pricing`,
      },
      {
        "@type": "Offer",
        price: "19999",
        priceCurrency: "INR",
        description: "Unlimited seats per month",
        url: `${SITE_URL}/enterprise#pricing`,
      },
    ],
  };
}

/**
 * The same enterprise product described as a service, so search and AI
 * engines can match "hiring management service" queries to /enterprise.
 */
export function enterpriseServiceSchema() {
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    "@id": `${SITE_URL}/enterprise#service`,
    name: "EvaluLabs hiring management service",
    serviceType: "Hiring management and AI candidate screening",
    description: ENTERPRISE_DESCRIPTION,
    url: `${SITE_URL}/enterprise`,
    provider: { "@id": `${SITE_URL}/#organization` },
    areaServed: [{ "@type": "Country", name: "India" }, { "@type": "Place", name: "Worldwide" }],
    audience: { "@type": "BusinessAudience", audienceType: "Hiring teams, recruiters and college placement cells" },
    hasOfferCatalog: {
      "@type": "OfferCatalog",
      name: "EvaluLabs Enterprise plans",
      itemListElement: ENTERPRISE_FEATURES.map((name) => ({
        "@type": "Offer",
        itemOffered: { "@type": "Service", name },
      })),
    },
  };
}

export function breadcrumbSchema(items: { name: string; path: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: canonicalUrl(item.path),
    })),
  };
}
