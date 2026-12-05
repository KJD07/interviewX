"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { FiActivity, FiArrowLeft, FiArrowRight, FiBarChart2, FiCreditCard, FiSearch, FiTarget, FiUsers } from "react-icons/fi";
import { adminInsightsApi, ApiError } from "@/lib/api";
import type {
  AdminDirectory, AdminOverview, AdminRecordRef, AdminTimeline, AdminTrendDay, AdminUserActivity,
} from "@/lib/adminInsightsTypes";

export const ADMIN_ROOT = "/malik/admin";

const surface = { background: "var(--surface)", borderColor: "var(--border)" };
const muted = { color: "var(--ink-dim)" };
const faint = { color: "var(--ink-faint)" };
const border = { borderColor: "var(--border)" };
const control = "rounded-lg border px-3 py-2 text-sm disabled:opacity-40";
const primary = { background: "var(--accent)", color: "var(--accent-ink)" };
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const integer = new Intl.NumberFormat("en-IN");
const shortDate = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const fullDate = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });
const timestamp = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const dateText = (value: string | null) => value ? fullDate.format(new Date(value)) : "—";
const dateTime = (value: string | null) => value ? timestamp.format(new Date(value)) : "—";
const currency = (paise: number) => money.format(paise / 100);
const humanize = (value: string) => value.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section className="min-w-0 rounded-2xl border p-5 sm:p-6" style={surface}>
    <h2 className="font-display text-lg font-semibold tracking-tight">{title}</h2>
    <div className="mt-4">{children}</div>
  </section>;
}

function Metric({ label, value, detail, icon }: { label: string; value: string; detail?: string; icon?: ReactNode }) {
  return <div className="min-w-0 rounded-2xl border p-4 sm:p-5" style={surface}>
    <div className="flex items-center gap-2 text-sm" style={muted}>{icon}{label}</div>
    <p className="mt-3 break-words font-display text-2xl font-semibold leading-tight tabular-nums lg:text-3xl">{value}</p>
    {detail && <p className="mt-2 text-xs leading-relaxed" style={muted}>{detail}</p>}
  </div>;
}

function Status({ error, onRetry }: { error?: string; onRetry?: () => void }) {
  return <div className="rounded-xl border p-5 text-sm" style={surface} role={error ? "alert" : "status"}>
    <p>{error || "Loading…"}</p>
    {onRetry && <button type="button" onClick={onRetry} className="mt-2 underline">Try again</button>}
  </div>;
}

function Heading({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return <div className="flex flex-wrap items-end justify-between gap-5">
    <div>
      <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
      {description && <p className="mt-2 max-w-xl text-sm leading-relaxed" style={muted}>{description}</p>}
    </div>
    {action}
  </div>;
}

function CountList({ rows, empty = "No activity in this period." }: {
  rows: { label: string; count: number; href?: string }[]; empty?: string;
}) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  if (!rows.length) return <p className="py-3 text-sm" style={muted}>{empty}</p>;
  return <ul className="space-y-3">
    {rows.map(({ label, count, href }) => <li key={label}>
      <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
        {href ? <Link href={href} className="min-w-0 break-words hover:underline">{label}</Link>
          : <span className="min-w-0 break-words" style={muted}>{label}</span>}
        <span className="shrink-0 tabular-nums">{integer.format(count)}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full" style={{ background: "var(--border)" }}>
        <div className="h-full rounded-full" style={{ width: `${100 * count / max}%`, background: "var(--accent)" }} />
      </div>
    </li>)}
  </ul>;
}

const SERIES = [
  { key: "active", label: "Active users" }, { key: "signups", label: "Signups" },
  { key: "interviews_started", label: "Interviews started" }, { key: "interviews_completed", label: "Interviews completed" },
  { key: "consumer_revenue", label: "Consumer revenue" }, { key: "enterprise_revenue", label: "Enterprise revenue" },
] as const;

type SeriesKey = typeof SERIES[number]["key"];

function Trend({ daily }: { daily: AdminTrendDay[] }) {
  const [metric, setMetric] = useState<SeriesKey>("active");
  const grouped = daily.length > 31;
  const buckets = [];
  const bucketSize = grouped ? 7 : 1;
  for (let index = 0; index < daily.length; index += bucketSize) {
    const days = daily.slice(index, index + bucketSize);
    const sum = days.reduce((total, day) => total + day[metric], 0);
    const value = grouped && metric === "active" ? Math.round(sum / days.length * 10) / 10 : sum;
    const date = shortDate.format(new Date(days[0].date));
    const range = days.length === 1 ? date : `${date} – ${shortDate.format(new Date(days[days.length - 1].date))}`;
    buckets.push({ key: days[0].date, date, range, value });
  }
  const max = Math.max(1, ...buckets.map((bucket) => bucket.value));
  const format = metric.endsWith("_revenue") ? currency : (value: number) => integer.format(value);
  return <Panel title="Activity over time">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm" style={muted}>{grouped ? (metric === "active" ? "Average daily active users per 7-day bucket" : "Totals per 7-day bucket") : "One bar per day"}</p>
      <select aria-label="Trend metric" value={metric} onChange={(event) => setMetric(event.target.value as SeriesKey)} className={control} style={surface}>
        {SERIES.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
      </select>
    </div>
    <div className="flex gap-2 sm:gap-4">
      <div className="flex h-40 shrink-0 flex-col justify-between text-right text-[11px] tabular-nums" style={faint}>
        <span>{format(max)}</span><span>{format(max / 2)}</span><span>{format(0)}</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="relative h-40 border-y" style={border}>
          <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t" style={border} />
          <ol aria-label={SERIES.find((item) => item.key === metric)?.label} className="relative grid h-full items-end gap-px sm:gap-0.5" style={{ gridTemplateColumns: `repeat(${buckets.length}, minmax(0, 1fr))` }}>
            {buckets.map((bucket) => <li key={bucket.key} className="h-full min-w-0 flex items-end" title={`${bucket.range} · ${format(bucket.value)}`}>
              <span className="sr-only">{bucket.range}, {format(bucket.value)}</span>
              <span aria-hidden className="block w-full rounded-t-sm transition-[height]" style={{ height: `${100 * bucket.value / max}%`, background: "var(--accent)" }} />
            </li>)}
          </ol>
        </div>
        <div className="mt-2 flex justify-between text-[11px]" style={faint}>
          <span>{buckets[0]?.date}</span><span>{buckets[buckets.length - 1]?.range}</span>
        </div>
      </div>
    </div>
  </Panel>;
}

export function InsightsOverview() {
  const [days, setDays] = useState(30);
  const [version, setVersion] = useState(0);
  const [data, setData] = useState<AdminOverview | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError("");
    adminInsightsApi.overview(days, controller.signal).then(setData).catch((err) => {
      if (!controller.signal.aborted) setError(err instanceof ApiError ? err.detail : "Unable to load insights.");
    });
    return () => controller.abort();
  }, [days, version]);

  const totalRevenue = data ? data.consumer_revenue + data.enterprise.revenue : 0;
  const percentage = (count: number, total: number) => total ? `${Math.round(count * 100 / total)}%` : "—";

  return <main className="mx-auto max-w-[1440px] space-y-6 p-4 sm:p-8">
    <Heading title="Insights" description="Monitor acquisition, user activity, interviews, and revenue."
      action={<div className="flex flex-wrap gap-3">
        <select aria-label="Date range" value={days} onChange={(event) => setDays(Number(event.target.value))} className={control} style={surface}>
          {[7, 30, 90, 365].map((value) => <option key={value} value={value}>Last {value} days</option>)}
        </select>
        <Link href={`${ADMIN_ROOT}/users`} className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold" style={primary}>
          <FiSearch aria-hidden /> Find a user
        </Link>
      </div>}
    />
    {error || !data ? <Status error={error} onRetry={error ? () => setVersion((value) => value + 1) : undefined} /> : <>
      <p className="text-xs" style={muted}>{dateText(data.first_day)} – {dateText(data.last_day)} · India Standard Time · Customer account metrics exclude staff</p>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric label="New signups" value={integer.format(data.signups)} detail={`${integer.format(data.total_accounts)} customer accounts overall`} icon={<FiUsers aria-hidden />} />
        <Metric label="Active users" value={integer.format(data.active)} detail={`${integer.format(data.returning)} also active in prior period`} icon={<FiActivity aria-hidden />} />
        <Metric label="Completed interviews" value={integer.format(data.practice.completed + data.enterprise.completed)} detail={`${integer.format(data.practice.started + data.enterprise.started)} started in period`} icon={<FiTarget aria-hidden />} />
        <Metric label="Gross revenue" value={currency(totalRevenue)} detail={`${currency(data.enterprise.revenue)} from enterprise invoices`} icon={<FiCreditCard aria-hidden />} />
      </div>
      <Trend daily={data.daily} />
      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Signup cohort">
          <p className="mb-5 text-sm" style={muted}>Milestones reached by accounts created in this period. The same account can appear in multiple rows.</p>
          <CountList rows={[
            { label: "Created an account", count: data.cohort.joined },
            { label: "Started an interview", count: data.cohort.started },
            { label: "Completed an interview", count: data.cohort.completed },
            { label: "Bought a paid plan", count: data.cohort.purchased },
            { label: "Completed an interview and bought a plan", count: data.cohort.both },
          ]} />
          <div className="mt-5 border-t pt-4 text-sm" style={border}>Paid plan conversion <strong>{percentage(data.cohort.purchased, data.cohort.joined)}</strong></div>
        </Panel>
        <Panel title="Interview activity">
          <dl className="grid grid-cols-2 gap-4">
            {[
              { label: "Practice", values: data.practice },
              { label: "Enterprise", values: data.enterprise },
            ].map(({ label, values }) => <div key={label} className="rounded-lg border p-3" style={border}>
              <dt className="text-sm font-semibold">{label}</dt>
              <dd className="mt-2 text-sm" style={muted}>{integer.format(values.started)} started</dd>
              <dd className="mt-1 text-sm" style={muted}>{integer.format(values.completed)} completed</dd>
            </div>)}
          </dl>
          <div className="mt-4 space-y-2 text-sm" style={muted}>
            <p>{integer.format(data.enterprise.invites)} enterprise candidate invitations</p>
            <p>{integer.format(data.previous_active)} active users in prior period · {percentage(data.returning, data.previous_active)} returned</p>
            <p>{integer.format(data.paid_orders)} paid consumer orders · {currency(data.consumer_revenue)}</p>
          </div>
        </Panel>
        <Panel title="Signup sources">
          <CountList rows={data.signup_sources.map((row) => ({
            label: row.signup_source || "Unattributed",
            count: row.count,
            href: row.signup_source ? `${ADMIN_ROOT}/users?${new URLSearchParams({ source: row.signup_source })}` : undefined,
          }))} />
        </Panel>
        <Panel title="Referral visits">
          <CountList rows={data.referral_visits.map((row) => ({ label: humanize(row.source), count: row.count }))} />
        </Panel>
        <Panel title="Account plans">
          <p className="mb-4 text-sm" style={muted}>Current plan stored on each customer account.</p>
          <CountList rows={data.plans.map((row) => ({
            label: humanize(row.subscription_plan), count: row.count, href: `${ADMIN_ROOT}/users?plan=${encodeURIComponent(row.subscription_plan)}`,
          }))} />
        </Panel>
        <Panel title="Checkout outcomes">
          <p className="mb-4 text-sm" style={muted}>Current payment status for orders opened in the selected period.</p>
          <CountList rows={[
            { label: "Paid", count: data.checkout.paid },
            { label: "Failed", count: data.checkout.failed },
            { label: "Awaiting payment", count: data.checkout.created - data.checkout.paid - data.checkout.failed },
          ]} />
          <p className="mt-4 text-sm" style={muted}>{integer.format(data.checkout.created)} orders opened · {percentage(data.checkout.paid, data.checkout.created)} paid</p>
        </Panel>
        <Panel title="Career tools">
          <CountList rows={data.careers.map((row) => ({ label: humanize(row.name), count: row.count }))} />
        </Panel>
        <Panel title="Most viewed pages">
          <CountList rows={data.pages.map((row) => ({ label: humanize(row.name), count: row.count }))} />
        </Panel>
        <Panel title="Tracked feature actions">
          <CountList rows={data.features.map((row) => ({ label: humanize(row.name), count: row.count }))} />
        </Panel>
        <Panel title="Product inventory">
          <CountList rows={[
            { label: "Companies with practice interviews", count: data.inventory.companies, href: ADMIN_ROOT + "/records/companies/company" },
            { label: "Active enterprise organizations", count: data.inventory.active_organizations, href: ADMIN_ROOT + "/records/enterprise/organization" },
          ]} />
        </Panel>
      </div>
      <p className="text-xs leading-relaxed" style={muted}>
        Activity combines recorded sign-ins, page views, feature actions, interviews, career activity, and paid orders.
        {" "}{data.first_recorded_activity ? `First-party page and feature history is available from ${dateText(data.first_recorded_activity)}.` : "Page and feature history will appear as signed-in users use the app."}
      </p>
    </>}
  </main>;
}

export function UserDirectory({ version, onAdd }: { version: number; onAdd?: () => void }) {
  const router = useRouter();
  const query = useSearchParams().toString();
  const params = new URLSearchParams(query);
  const [data, setData] = useState<AdminDirectory | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError("");
    adminInsightsApi.users(new URLSearchParams(query), controller.signal).then(setData).catch((err) => {
      if (!controller.signal.aborted) setError(err instanceof ApiError ? err.detail : "Unable to load users.");
    });
    return () => controller.abort();
  }, [query, version, retry]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const filters = new URLSearchParams();
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string" && value.trim()) filters.set(key, value.trim());
    }
    router.push(`${ADMIN_ROOT}/users${filters.size ? `?${filters}` : ""}`);
  }

  function pageHref(page: number) {
    const next = new URLSearchParams(query);
    next.set("page", String(page));
    return `${ADMIN_ROOT}/users?${next}`;
  }

  return <main className="mx-auto max-w-[1440px] space-y-6 p-4 sm:p-8">
    <Heading title="Users" description="Find an account by ID, email, username, or name."
      action={onAdd && <button type="button" onClick={onAdd} className="rounded-lg px-4 py-2 text-sm font-semibold" style={primary}>Add user</button>} />
    <form key={query} onSubmit={submit} className="flex flex-wrap items-end gap-3 rounded-2xl border p-4" style={surface}>
      <label className="min-w-[13rem] flex-[2] text-xs" style={muted}>
        Search
        <input name="q" defaultValue={params.get("q") || ""} type="search" className={`${control} mt-1 block w-full`} style={surface} placeholder="Email, name, or #ID" />
      </label>
      <label className="flex-1 text-xs" style={muted}>Plan
        <select name="plan" defaultValue={params.get("plan") || ""} className={`${control} mt-1 block w-full`} style={surface}>
          <option value="">All plans</option>
          {["free", "pro", "premium", "max"].map((plan) => <option key={plan} value={plan}>{humanize(plan)}</option>)}
        </select>
      </label>
      <label className="flex-1 text-xs" style={muted}>Status
        <select name="status" defaultValue={params.get("status") || ""} className={`${control} mt-1 block w-full`} style={surface}>
          <option value="">All accounts</option><option value="active">Enabled</option><option value="disabled">Disabled</option>
          <option value="unverified">Unverified</option><option value="staff">Staff</option>
        </select>
      </label>
      <label className="min-w-24 flex-1 text-xs" style={muted}>Signup source
        <input name="source" defaultValue={params.get("source") || ""} className={`${control} mt-1 block w-full`} style={surface} placeholder="Any source" />
      </label>
      <label className="flex-1 text-xs" style={muted}>Sort by
        <select name="sort" defaultValue={params.get("sort") || ""} className={`${control} mt-1 block w-full`} style={surface}>
          <option value="">Newest signup</option><option value="recent">Latest activity</option>
        </select>
      </label>
      <button className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold" style={primary}>
        <FiSearch aria-hidden /> Search
      </button>
    </form>
    {error || !data ? <Status error={error} onRetry={error ? () => setRetry((value) => value + 1) : undefined} /> : <>
      <p className="text-sm" style={muted}>{integer.format(data.total)} {data.total === 1 ? "account" : "accounts"}</p>
      <div className="overflow-x-auto rounded-2xl border" style={surface}>
        <table className="w-full text-left text-sm">
          <thead><tr className="border-b" style={border}>
            {["User", "Status", "Plan", "Source", "Joined", "Latest activity"].map((heading) => <th key={heading} scope="col" className="whitespace-nowrap px-4 py-3 text-xs font-medium" style={muted}>{heading}</th>)}
          </tr></thead>
          <tbody>{data.results.map((account) => <tr key={account.id} className="border-b last:border-0" style={border}>
            <td className="min-w-[13rem] break-words px-4 py-3">
              <Link className="font-semibold hover:underline" href={`${ADMIN_ROOT}/users/${account.id}`}>{account.name || account.email || account.username}</Link>
              <span className="mt-0.5 block text-xs" style={muted}>{account.name && account.email ? `${account.email} · ` : ""}#{account.id}</span>
            </td>
            <td className="whitespace-nowrap px-4 py-3" style={muted}>{!account.is_active ? "Disabled" : account.is_staff ? "Staff" : account.verified ? "Verified" : "Unverified"}</td>
            <td className="px-4 py-3">{humanize(account.plan)}</td>
            <td className="px-4 py-3" style={muted}>{account.source || "—"}</td>
            <td className="whitespace-nowrap px-4 py-3" style={muted}>{dateText(account.joined)}</td>
            <td className="whitespace-nowrap px-4 py-3" style={muted}>{dateTime(account.last_activity)}</td>
          </tr>)}</tbody>
        </table>
        {!data.results.length && <p className="p-6 text-sm" style={muted}>No accounts match these filters.</p>}
      </div>
      {data.pages > 1 && <nav aria-label="User pages" className="flex items-center justify-between text-sm">
        {data.page > 1 ? <Link href={pageHref(data.page - 1)} className={control} style={surface}>Previous</Link> : <span />}
        <span style={muted}>Page {data.page} of {data.pages}</span>
        {data.page < data.pages ? <Link href={pageHref(data.page + 1)} className={control} style={surface}>Next</Link> : <span />}
      </nav>}
    </>}
  </main>;
}

const categories = ["account", "navigation", "interviews", "careers", "billing", "enterprise"];

export function UserActivityPage({ id, version, onRecord, canOpen, canEditUser }: {
  id: number;
  version: number;
  onRecord: (record: AdminRecordRef) => void;
  canOpen: (record: AdminRecordRef) => boolean;
  canEditUser: boolean;
}) {
  const [category, setCategory] = useState("");
  const [result, setResult] = useState<AdminUserActivity | null>(null);
  const [timeline, setTimeline] = useState<AdminTimeline | null>(null);
  const [error, setError] = useState("");
  const [timelineError, setTimelineError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setTimeline(null);
    setError("");
    setTimelineError("");
    setLoadingMore(false);
    adminInsightsApi.user(id, category, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      setResult(data);
      setTimeline(data);
    }).catch((err) => {
      if (!controller.signal.aborted) setError(err instanceof ApiError ? err.detail : "Unable to load account activity.");
    });
    return () => controller.abort();
  }, [id, category, version, retry]);

  async function loadMore() {
    if (!timeline?.next_cursor || loadingMore) return;
    const cursor = timeline.next_cursor;
    setTimelineError("");
    setLoadingMore(true);
    try {
      const next = await adminInsightsApi.timeline(id, category, cursor);
      setTimeline((current) => current?.next_cursor === cursor ? {
        events: [...current.events, ...next.events], next_cursor: next.next_cursor,
      } : current);
    } catch (err) {
      setTimelineError(err instanceof ApiError ? err.detail : "Unable to load more activity.");
    } finally {
      setLoadingMore(false);
    }
  }

  const account = result?.user;
  const accountRecord = { app_label: "accounts", model: "user", id };
  const related = result?.related.filter(canOpen) ?? [];

  return <main className="mx-auto max-w-[1440px] space-y-6 p-4 sm:p-8">
    <Link className="inline-flex items-center gap-2 text-sm hover:underline" style={muted} href={`${ADMIN_ROOT}/users`}><FiArrowLeft aria-hidden /> Users</Link>
    {!account || !result ? <Status error={error} onRetry={error ? () => setRetry((value) => value + 1) : undefined} /> : <>
      <Heading title={account.name || account.email || account.username}
        description={[`User #${account.id}`, account.name && account.email, account.username, account.is_active ? "Enabled" : "Disabled"].filter(Boolean).join(" · ")}
        action={canOpen(accountRecord) && <button type="button" onClick={() => onRecord(accountRecord)} className="rounded-lg px-4 py-2 text-sm font-semibold" style={primary}>
          {canEditUser ? "Manage account" : "View account"}
        </button>} />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric label="Interviews" value={integer.format(result.totals.interviews)} detail={`${integer.format(result.totals.completed)} completed`} icon={<FiTarget aria-hidden />} />
        <Metric label="Total paid" value={currency(result.totals.paid_amount)} detail={`${integer.format(result.totals.paid_orders)} paid orders`} icon={<FiCreditCard aria-hidden />} />
        <Metric label="Applications" value={integer.format(result.totals.applications)} icon={<FiBarChart2 aria-hidden />} />
        <Metric label="Last activity" value={dateText(account.last_activity)} detail={"Last sign-in " + dateTime(account.last_login)} icon={<FiActivity aria-hidden />} />
      </div>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(17rem,0.44fr)]">
        <Panel title="Activity timeline">
          <div className="mb-4 flex flex-wrap gap-1.5" aria-label="Activity category">
            {["", ...categories].map((value) => <button key={value} type="button" aria-pressed={category === value} onClick={() => setCategory(value)} className="rounded-full border px-3 py-1 text-xs" style={category === value ? { ...primary, borderColor: "transparent" } : surface}>
              {value ? humanize(value) : "All activity"}
            </button>)}
          </div>
          {!timeline ? <Status error={error} onRetry={error ? () => setRetry((value) => value + 1) : undefined} /> : <>
            {!timeline.events.length && <p className="py-4 text-sm" style={muted}>No activity in this category.</p>}
            <ol>
              {timeline.events.map((event) => <li key={event.id} className="flex flex-wrap items-start justify-between gap-2 border-t py-3.5" style={border}>
                <div className="min-w-0">
                  <p className="break-words text-sm font-medium">{event.title === "page_view" ? `Viewed ${humanize(event.detail)}` : event.title === "feature" ? humanize(event.detail) : event.title}</p>
                  <p className="mt-1 break-words text-xs" style={muted}>
                    {humanize(event.category)}{event.detail && !["page_view", "feature"].includes(event.title) ? ` · ${event.detail}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1 text-xs" style={muted}>
                  <time dateTime={event.at}>{dateTime(event.at)}</time>
                  {event.record && canOpen(event.record) && <button type="button" onClick={() => event.record && onRecord(event.record)} className="inline-flex items-center gap-1 underline underline-offset-2">
                    Open record <FiArrowRight aria-hidden />
                  </button>}
                </div>
              </li>)}
            </ol>
            {timelineError && <p className="my-3 text-sm" role="alert">{timelineError}</p>}
            {timeline.next_cursor && <button type="button" className={`${control} mt-4`} style={surface} disabled={loadingMore} onClick={loadMore}>{loadingMore ? "Loading…" : "Load older activity"}</button>}
          </>}
        </Panel>
        <div className="space-y-5">
          <Panel title="Account details">
            <dl className="space-y-3 text-sm">
              {[
                ["Email", account.email || "—"], ["Joined", dateText(account.joined)],
                ["Last sign-in", dateTime(account.last_login)], ["Provider", humanize(account.auth_provider)],
                ["Email verified", account.verified ? "Yes" : "No"], ["Signup source", account.source || "—"],
                ["Signup campaign", account.signup_campaign || "—"], ["Plan", humanize(account.plan)],
                ["Subscription ends", dateText(account.subscription_end)], ["Interviews used this cycle", integer.format(account.interviews_used)],
                ["Bonus credits", integer.format(account.bonus_interviews)], ["Sponsorship", account.sponsorship || "—"],
              ].map(([label, value]) => <div key={label} className="flex justify-between gap-4 border-b pb-2 last:border-0" style={border}>
                <dt style={muted}>{label}</dt><dd className="min-w-0 break-words text-right">{value}</dd>
              </div>)}
            </dl>
          </Panel>
          {related.length > 0 && <Panel title="Related records">
            <ul className="space-y-3">
              {related.map((record) => <li key={`${record.model}-${record.id}`}><button type="button" onClick={() => onRecord(record)} className="inline-flex items-center gap-2 text-sm hover:underline">{record.label}<FiArrowRight aria-hidden /></button></li>)}
            </ul>
          </Panel>}
        </div>
      </div>
    </>}
  </main>;
}
