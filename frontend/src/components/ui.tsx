// Shared building blocks for the candidate app (dashboard, companies, skills,
// practice, jobs, progress, profile). Every page uses the same container
// width, header, card, stat tile, empty state and notice so the screens read
// as one product. Styling lives in the "Candidate app UI kit" block of
// globals.css; these are thin wrappers over those classes.

export function PageContainer({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <main className={`w-full max-w-[1320px] mx-auto px-4 sm:px-8 lg:px-10 pt-6 sm:pt-9 pb-16 fade-up ${className}`}>
      {children}
    </main>
  );
}

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
  tour,
  actionsTour,
}: {
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  /** Product-tour anchor (data-tour) for the title block. */
  tour?: string;
  /** Product-tour anchor (data-tour) for the actions row. */
  actionsTour?: string;
}) {
  return (
    <header className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between mb-7">
      <div className="min-w-0" data-tour={tour}>
        {eyebrow && <div className="ui-eyebrow mb-3.5">{eyebrow}</div>}
        <h1
          className="font-display text-[34px] sm:text-[46px] font-bold leading-[1] break-words"
          style={{ color: "var(--ink)", letterSpacing: "-0.045em", textWrap: "balance" }}
        >
          {title}
        </h1>
        {subtitle && (
          <div className="mt-3 text-[15px] sm:text-[17px] leading-snug max-w-2xl" style={{ color: "var(--color-ink-2)" }}>
            {subtitle}
          </div>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2.5 shrink-0" data-tour={actionsTour}>
          {actions}
        </div>
      )}
    </header>
  );
}

export function Card({
  children,
  className = "",
  padded = true,
  as: Tag = "div",
  tour,
}: {
  children: React.ReactNode;
  className?: string;
  padded?: boolean;
  as?: "div" | "section" | "li" | "form";
  /** Product-tour anchor (data-tour). */
  tour?: string;
}) {
  return <Tag className={`ui-card ${padded ? "p-5 sm:p-6" : ""} ${className}`} data-tour={tour}>{children}</Tag>;
}

// Title row inside a card: heading (+ optional meta) on the left, action on the right.
export function CardHeader({
  title,
  meta,
  action,
  className = "",
}: {
  title: React.ReactNode;
  meta?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 mb-4 ${className}`}>
      <div className="flex items-baseline gap-2.5 min-w-0">
        <h2 className="font-display text-[21px] font-bold tracking-[-0.03em]" style={{ color: "var(--ink)" }}>
          {title}
        </h2>
        {meta && (
          <span className="rounded-full px-2.5 py-0.5 text-[12px] font-bold tabular-nums" style={{ background: "var(--color-paper-2)", color: "var(--ink)" }}>
            {meta}
          </span>
        )}
      </div>
      {action}
    </div>
  );
}

const TILE_TONES = {
  default: "var(--surface)",
  lime: "var(--c-lime)",
  sky: "var(--c-sky)",
  coral: "var(--c-coral)",
  sun: "var(--c-sun)",
  mint: "var(--c-mint)",
  peach: "var(--c-peach)",
} as const;

export type Tone = keyof typeof TILE_TONES;

export function StatTile({
  label,
  value,
  suffix,
  hint,
  tone = "default",
}: {
  label: string;
  value: React.ReactNode;
  suffix?: string;
  hint?: React.ReactNode;
  tone?: Tone;
}) {
  return (
    <div
      className="ui-card h-full min-w-0 p-4 sm:p-5 flex flex-col justify-between gap-4 min-h-[124px]"
      style={{ background: TILE_TONES[tone] }}
    >
      <span className="text-sm font-bold" style={{ color: "var(--ink)" }}>
        {label}
      </span>
      <div>
        <span className="ui-figure text-[40px] sm:text-[48px] tabular-nums" style={{ color: "var(--ink)" }}>
          {value}
          {suffix && (
            <span className="font-display not-italic text-[16px] font-bold ml-0.5" style={{ color: "var(--color-ink-2)" }}>
              {suffix}
            </span>
          )}
        </span>
        {hint && (
          <p className="text-xs mt-2" style={{ color: "var(--color-ink-2)" }}>
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  body,
  action,
  compact = false,
}: {
  icon?: React.ReactNode;
  title: string;
  body?: React.ReactNode;
  action?: React.ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`ui-card text-center flex flex-col items-center ${compact ? "px-6 py-8" : "px-6 py-12"}`}>
      {icon && (
        <span
          className="w-12 h-12 rounded-full flex items-center justify-center mb-4"
          style={{ background: "var(--c-lime)", color: "var(--ink)", border: "2px solid var(--ink)", rotate: "-6deg" }}
        >
          {icon}
        </span>
      )}
      <p className="font-display text-[22px] font-bold tracking-[-0.03em]" style={{ color: "var(--ink)" }}>
        {title}
      </p>
      {body && (
        <div className="mt-1.5 text-sm max-w-md" style={{ color: "var(--ink-dim)" }}>
          {body}
        </div>
      )}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2.5">{action}</div>}
    </div>
  );
}

const NOTICE_TONES = {
  error: { bg: "var(--t-coral)", border: "var(--danger)", title: "var(--danger)" },
  warn: { bg: "var(--t-sun)", border: "var(--ink)", title: "var(--ink)" },
  success: { bg: "var(--t-lime)", border: "var(--ink)", title: "var(--ink)" },
  info: { bg: "var(--surface)", border: "var(--ink)", title: "var(--ink)" },
} as const;

export function Notice({
  tone = "info",
  title,
  children,
  action,
  className = "",
}: {
  tone?: keyof typeof NOTICE_TONES;
  title?: React.ReactNode;
  children?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  const t = NOTICE_TONES[tone];
  return (
    <div
      role={tone === "error" ? "alert" : undefined}
      className={`rounded-[16px] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${className}`}
      style={{ background: t.bg, border: `2px solid ${t.border}` }}
    >
      <div className="text-sm min-w-0">
        {title && (
          <p className="font-bold" style={{ color: t.title }}>
            {title}
          </p>
        )}
        {children && (
          <div className={title ? "mt-0.5 text-[13px]" : ""} style={{ color: title ? "var(--ink-dim)" : t.title }}>
            {children}
          </div>
        )}
      </div>
      {action && <div className="flex flex-wrap gap-2 shrink-0">{action}</div>}
    </div>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className = "",
  tour,
}: {
  options: { id: T; label: React.ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
  /** Product-tour anchor (data-tour). */
  tour?: string;
}) {
  return (
    <div className={`segmented ${className}`} data-tour={tour}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// Same anchors the interview grader uses: 0-2 is a fail, 3-5 shaky, 6+ solid.
export function scoreColor(v: number, outOf = 10) {
  const x = (v / outOf) * 10;
  return x >= 6 ? "var(--success)" : x >= 3 ? "var(--warn)" : "var(--danger)";
}

// Horizontal meter for a score, used for topic/company/ATS scores.
export function ScoreBar({ value, outOf = 10, height = 6 }: { value: number; outOf?: number; height?: number }) {
  return (
    <span className="relative block w-full rounded-full overflow-hidden" style={{ height, background: "var(--color-ink-wash)" }}>
      <span
        className="absolute inset-y-0 left-0 rounded-full"
        style={{ width: `${Math.max(0, Math.min(1, value / outOf)) * 100}%`, background: scoreColor(value, outOf) }}
      />
    </span>
  );
}

// ── Icons shared by empty states / action tiles ─────────────────────────────

export function IconSpark() {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="currentColor">
      <path d="M8 2.5c0 3.05 2.45 5.5 5.5 5.5-3.05 0-5.5 2.45-5.5 5.5 0-3.05-2.45-5.5-5.5-5.5 3.05 0 5.5-2.45 5.5-5.5Z" />
      <path d="M14.75 12.25c0 1.5 1.25 2.75 2.75 2.75-1.5 0-2.75 1.25-2.75 2.75 0-1.5-1.25-2.75-2.75-2.75 1.5 0 2.75-1.25 2.75-2.75Z" />
    </svg>
  );
}

export function IconChat() {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="currentColor" fillRule="evenodd">
      <path d="M4.25 2.5h11.5A2.25 2.25 0 0 1 18 4.75v7A2.25 2.25 0 0 1 15.75 14H9.75L6 17.25V14H4.25A2.25 2.25 0 0 1 2 11.75v-7A2.25 2.25 0 0 1 4.25 2.5Zm1.5 4h8.5v1.75h-8.5V6.5Zm0 3.25h5.75v1.75H5.75V9.75Z" />
    </svg>
  );
}

export function IconBriefcase() {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="currentColor" fillRule="evenodd">
      <path d="M7.25 3.5h5.5A1.75 1.75 0 0 1 14.5 5.25V6h1.75A1.75 1.75 0 0 1 18 7.75v7.5A1.75 1.75 0 0 1 16.25 17H3.75A1.75 1.75 0 0 1 2 15.25v-7.5A1.75 1.75 0 0 1 3.75 6H5.5v-.75A1.75 1.75 0 0 1 7.25 3.5Zm0 1.75V6h5.5v-.75h-5.5ZM8.5 10h3v1.75h-3V10Z" />
    </svg>
  );
}

export function IconDoc() {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="currentColor" fillRule="evenodd">
      <path d="M5.25 2h6.5L16 6.25v9.5A2.25 2.25 0 0 1 13.75 18h-8.5A2.25 2.25 0 0 1 3 15.75V4.25A2.25 2.25 0 0 1 5.25 2ZM6.5 9.25h7V11h-7V9.25Zm0 3.5h5V14.5h-5v-1.75Z" />
    </svg>
  );
}

export function IconSearch() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="8.75" cy="8.75" r="5.25" />
      <path d="m13 13 4 4" />
    </svg>
  );
}

export function IconArrowRight() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 8h10M9 4l4 4-4 4" />
    </svg>
  );
}

// Pill search field (icon + input), used on list pages.
export function SearchField({
  value,
  onChange,
  placeholder,
  className = "",
  tour,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  className?: string;
  /** Product-tour anchor (data-tour). */
  tour?: string;
}) {
  return (
    <label className={`ui-search flex items-center gap-2.5 rounded-full px-4 h-12 ${className}`} data-tour={tour}>
      <span style={{ color: "var(--ink)" }}>
        <IconSearch />
      </span>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="flex-1 min-w-0 h-full bg-transparent text-sm border-0 outline-none"
        style={{ color: "var(--ink)" }}
      />
    </label>
  );
}

// The home page's night panel: dark, dot-gridded, with a lime second line.
// Used as the hero on signed-in landing pages (candidate and hiring dashboards).
export function HeroPanel({
  eyebrow,
  title,
  highlight,
  body,
  action,
  aside,
  className = "",
  tour,
}: {
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  /** Optional second line, set in lime. */
  highlight?: React.ReactNode;
  body?: React.ReactNode;
  action?: React.ReactNode;
  /** Decorative stickers / mini cards on the right (hidden on small screens). */
  aside?: React.ReactNode;
  className?: string;
  tour?: string;
}) {
  return (
    <section
      data-tour={tour}
      className={`relative overflow-hidden rounded-[28px] border-2 px-6 py-8 sm:px-10 sm:py-10 ${className}`}
      style={{
        borderColor: "var(--ink)",
        background: "radial-gradient(circle at 1px 1px, var(--color-dots) 1px, transparent 0) 0 0 / 28px 28px, var(--color-night)",
        color: "var(--color-night-ink)",
        boxShadow: "8px 8px 0 var(--c-lime)",
      }}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute -right-24 -top-28 h-[340px] w-[340px] rounded-full border-2 border-dashed"
        style={{ borderColor: "var(--color-orbit)" }}
      />
      <span aria-hidden className="pointer-events-none absolute right-[210px] top-6 h-4 w-4 rounded-full" style={{ background: "var(--c-coral)" }} />
      <div className="relative grid items-center gap-8 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          {eyebrow && (
            <span className="inline-flex items-center gap-2 rounded-full border-2 px-3 py-1 text-xs font-bold" style={{ borderColor: "var(--color-night-dim)", color: "var(--color-night-ink)" }}>
              <span className="h-1.5 w-1.5 rounded-full el-pulse" style={{ background: "var(--c-lime)" }} aria-hidden />
              {eyebrow}
            </span>
          )}
          <h2 className="font-display mt-4 break-words text-[32px] font-bold leading-[1] sm:text-[44px]" style={{ letterSpacing: "-0.045em", textWrap: "balance" }}>
            {title}
            {highlight && <span className="block" style={{ color: "var(--c-lime)" }}>{highlight}</span>}
          </h2>
          {body && <p className="mt-3 max-w-[44ch] text-[15px] sm:text-[17px] leading-snug" style={{ color: "var(--color-night-dim)" }}>{body}</p>}
          {action && <div className="mt-6 flex flex-wrap gap-3">{action}</div>}
        </div>
        {aside && <div className="relative hidden min-h-[180px] lg:block" aria-hidden>{aside}</div>}
      </div>
    </section>
  );
}

// Tilted label in a tone, as on the home page's 3D hero.
export function Sticker({ children, tone = "lime", tilt = -6, className = "", style }: { children: React.ReactNode; tone?: Exclude<Tone, "default">; tilt?: number; className?: string; style?: React.CSSProperties }) {
  return (
    <span
      className={`inline-flex items-center gap-2 whitespace-nowrap rounded-full border-2 px-4 py-2 text-sm font-bold ${className}`}
      style={{ borderColor: "var(--ink)", background: TILE_TONES[tone], color: "var(--ink)", rotate: `${tilt}deg`, boxShadow: "var(--shadow-lift)", ...style }}
    >
      {children}
    </span>
  );
}

const TONE_CYCLE = ["var(--c-lime)", "var(--c-sky)", "var(--c-coral)", "var(--c-sun)", "var(--c-mint)", "var(--c-peach)"];

/** A stable home-page tone for a name (company avatars, initials). */
export function toneFor(name: string) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return TONE_CYCLE[h % TONE_CYCLE.length];
}
