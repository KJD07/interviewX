export interface AdminRecordRef {
  app_label: string;
  model: string;
  id: number;
}

export interface AdminAccount {
  id: number;
  email: string;
  username: string;
  name: string;
  plan: string;
  source: string;
  is_active: boolean;
  is_staff: boolean;
  verified: boolean;
  joined: string;
  last_login: string | null;
  last_activity: string;
}

export interface AdminDirectory {
  results: AdminAccount[];
  page: number;
  pages: number;
  total: number;
}

export interface AdminTimeline {
  events: {
    id: string;
    at: string;
    category: string;
    title: string;
    detail: string;
    record: AdminRecordRef | null;
  }[];
  next_cursor: string | null;
}

export interface AdminUserActivity extends AdminTimeline {
  user: AdminAccount & {
    auth_provider: string;
    subscription_end: string | null;
    interviews_used: number;
    bonus_interviews: number;
    sponsorship: string;
    signup_campaign: string;
  };
  totals: {
    interviews: number;
    completed: number;
    paid_orders: number;
    paid_amount: number;
    applications: number;
  };
  related: (AdminRecordRef & { label: string })[];
}

export interface AdminTrendDay {
  date: string;
  signups: number;
  active: number;
  interviews_started: number;
  interviews_completed: number;
  consumer_revenue: number;
  enterprise_revenue: number;
}

export type AdminNamedCount<K extends string> = Record<K, string> & { count: number };

export interface AdminOverview {
  days: number;
  first_day: string;
  last_day: string;
  total_accounts: number;
  signups: number;
  active: number;
  previous_active: number;
  returning: number;
  cohort: { joined: number; started: number; completed: number; purchased: number; both: number };
  daily: AdminTrendDay[];
  practice: { started: number; completed: number };
  enterprise: { started: number; completed: number; invites: number; revenue: number };
  consumer_revenue: number;
  paid_orders: number;
  checkout: { created: number; paid: number; failed: number };
  inventory: { companies: number; active_organizations: number };
  plans: AdminNamedCount<"subscription_plan">[];
  signup_sources: AdminNamedCount<"signup_source">[];
  referral_visits: AdminNamedCount<"source">[];
  pages: AdminNamedCount<"name">[];
  features: AdminNamedCount<"name">[];
  careers: AdminNamedCount<"name">[];
  first_recorded_activity: string | null;
}
