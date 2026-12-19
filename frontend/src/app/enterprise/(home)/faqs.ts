/**
 * Shown on /enterprise and emitted as its FAQPage JSON-LD. Each answer opens
 * with a direct one-sentence answer (quoted by search and AI answer engines),
 * and every claim must match what the product does.
 */
export const ENTERPRISE_FAQS = [
  {
    question: "What is EvaluLabs Enterprise?",
    answer:
      "EvaluLabs Enterprise is a hiring management platform with AI interviews. You post job openings, screen applicants with structured AI interviews from your own question bank, review rubric-scored reports, and select or reject from one dashboard, without scheduling a panel for every first round.",
  },
  {
    question: "What is a hiring management platform?",
    answer:
      "A hiring management platform runs the steps between a job opening and a shortlist in one place. EvaluLabs Enterprise covers posting the job, collecting and matching applicants, structured AI interviews from your own question bank, rubric-scored reports, and the select-or-reject decision, so first rounds no longer need a panel on the calendar.",
  },
  {
    question: "Is EvaluLabs a hiring management service or an ATS?",
    answer:
      "EvaluLabs is a hiring management service focused on screening: job openings, applicants, AI interviews, scores and the shortlist. It does not handle offers, onboarding or payroll. When you have decided, download the shortlist as a CSV and carry it into whatever system you use next.",
  },
  {
    question: "Who is EvaluLabs Enterprise for?",
    answer:
      "Hiring teams and recruiters who want a consistent first round for every applicant, and college placement cells preparing a whole batch. Companies use job openings, AI interviews and the shortlist. Colleges use sponsorships, which give every student on the college email domain a full plan.",
  },
  {
    question: "How does AI candidate screening work?",
    answer:
      "A hiring team uploads its own question bank, sends invite links, and each candidate sits an AI interview. When the session ends, EvaluLabs scores the transcript on communication, technical depth, problem solving, and overall. Reviewers read those reports in the enterprise dashboard instead of staffing a panel for every first round. Invites can also require camera proctoring.",
  },
  {
    question: "How much does EvaluLabs Enterprise cost?",
    answer:
      "₹199 per seat a month, or ₹19,999 a month for unlimited seats. A seat is one candidate: further interview rounds for the same candidate do not use another seat. Prices are charged in Indian rupees; the page may show a converted amount for visitors outside India. College sponsorships are quoted on request.",
  },
  {
    question: "Can we post job openings on EvaluLabs?",
    answer:
      "Yes. Post an opening with its location, experience range, skills and your own screening questions (short or long text, yes/no, single choice, number), then put it live. It gets a public job page and appears in the EvaluLabs jobs search. Candidates apply with their EvaluLabs profile prefilled, and each applicant gets a match score against your description. Contact details stay hidden while someone is only an applicant: you invite the ones who fit to an interview round in one click, and from then on they appear in your Interviews table like any other invite. A live opening archives itself after 60 days, and an archived one is deleted with its applications 15 days later.",
  },
  {
    question: "Can we find candidates who have not applied yet?",
    answer:
      "Yes. Paste a job description into Talent search and EvaluLabs ranks candidate profiles against it, first by skill overlap and then with the same ATS check candidates use on their own resumes. Results include contact details so you can reach out directly.",
  },
  {
    question: "Can we use our own questions?",
    answer:
      "Yes. Upload a .csv, .xlsx or .json with role, round, round type, question text, question type and an optional ideal answer. Nothing is pulled from the public EvaluLabs bank unless you put it there.",
  },
  {
    question: "How is a candidate scored?",
    answer:
      "Each session is graded against an anchored 0–10 rubric across communication, technical depth, problem solving and an overall score. Vague or blank answers score low on purpose, so the number is usable for screening.",
  },
  {
    question: "How do we decide who moves on?",
    answer:
      "Each finished interview has a report with the four scores, the transcript and a by-topic breakdown. Mark the candidate Select or Reject from the report or the Interviews table, then download the shortlist: a CSV of the selected candidates with their email, round, overall score and topics covered.",
  },
  {
    question: "Is the interview proctored?",
    answer:
      "Yes, when proctoring is on for an enterprise invite. The camera is required, and the round flags no face, multiple faces, a phone in frame, tab or window switches, and pasting. Each flag saves a short clip of about 15 seconds, the interview ends automatically after 5 flags, and your organization can watch a live camera feed while the candidate is in the round.",
  },
  {
    question: "Does this work for colleges too?",
    answer:
      "Yes. Institutional sponsorships grant a full EvaluLabs plan to everyone on a given email domain, with a per-cycle interview limit you set. Students sign up with their college address and the plan attaches automatically.",
  },
  {
    question: "How do we get started?",
    answer:
      "Fill in the interest form at the bottom of this page or use Talk to sales, and we set up your organization. If a partner referred you, include their code on the interest form and we credit them automatically when your organization is set up.",
  },
  {
    question: "Do you have a partner referral program?",
    answer:
      "Yes. Agencies, colleges, and consultants can request access at /partner. After admin approval you receive a referral code and link for both enterprise and practice signups, earn 20% commission on attributed enterprise revenue, and can offer candidate discounts on practice plans. Referred organizations appear on the partner dashboard automatically, and commissions pay out within 7 days.",
  },
];
