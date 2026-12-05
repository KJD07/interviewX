"use client";

import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { FiBarChart2, FiMenu, FiUsers, FiX } from "react-icons/fi";
import type { AdminRecordRef } from "@/lib/adminInsightsTypes";
import { ADMIN_ROOT, InsightsOverview, UserActivityPage, UserDirectory } from "./insights";
import {
  ApiError,
  adminApi,
  type AdminField,
  type AdminHistoryEntry,
  type AdminInline,
  type AdminModel,
  type AdminObject,
} from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import GoogleSignInButton from "@/components/GoogleSignInButton";

const displayName = (value: string) => value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

type Group = { app_label: string; models: AdminModel[] };

const inputStyle = { background: "var(--surface)", border: "1px solid var(--border-mid)", color: "var(--ink)" } as const;
const primaryStyle = { background: "var(--accent)", color: "var(--accent-ink)" };
const labelStyle = { color: "var(--ink-dim)" } as const;

function FkPicker({ field, model, value, onChange, multiple, currentLabel }: {
  field: AdminField;
  model: AdminModel;
  value: unknown;
  onChange: (value: unknown) => void;
  multiple: boolean;
  currentLabel: string;
}) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [extra, setExtra] = useState<{ value: number; label: string }[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [error, setError] = useState("");

  useEffect(() => {
    if (!expanded) return;
    let current = true;
    setError("");
    const handle = setTimeout(() => {
      adminApi.relation(model, field.name, query).then((result) => {
        if (current) setExtra(result.results);
      }).catch(() => {
        if (current) setError("Unable to load choices.");
      });
    }, 200);
    return () => {
      current = false;
      clearTimeout(handle);
    };
  }, [expanded, query, model, field.name]);

  const selected = Array.isArray(value) ? value.map(String) : value ? [String(value)] : [];
  const currentLabels = currentLabel.split(", ");
  const options = new Map(selected.map((id, index) => [id, labels[id] || currentLabels[index] || "#" + id]));
  extra.forEach((option) => options.set(String(option.value), option.label));

  function toggle(id: string) {
    setLabels((existing) => ({ ...existing, [id]: options.get(id) || id }));
    onChange(selected.includes(id) ? selected.filter((key) => key !== id) : [...selected, id]);
  }

  return <div>
    <input aria-label={`Search ${field.label.toLowerCase()}`} value={query} onFocus={() => setExpanded(true)}
      onChange={(event) => { setExpanded(true); setQuery(event.target.value); }} placeholder={`Search ${field.label.toLowerCase()}`}
      className="mb-1.5 w-full rounded-lg px-3 py-2 text-sm" style={inputStyle} />
    {error && <p role="alert" className="mb-1 text-xs" style={labelStyle}>{error}</p>}
    {multiple ? <div className="max-h-36 space-y-1 overflow-y-auto rounded-lg px-3 py-2 text-sm" style={inputStyle}>
      {Array.from(options, ([id, label]) => <label key={id} className="flex items-center gap-2">
        <input type="checkbox" checked={selected.includes(id)} onChange={() => toggle(id)} /> {label}
      </label>)}
      {!options.size && <span style={labelStyle}>{expanded ? "No choices shown." : "Search to add selections."}</span>}
    </div> : <select aria-label={field.label} required={field.required} value={selected[0] || ""}
      onFocus={() => setExpanded(true)} onChange={(event) => {
        const id = event.target.value;
        if (id) setLabels((existing) => ({ ...existing, [id]: options.get(id) || id }));
        onChange(id);
      }}
      className="w-full rounded-lg px-3 py-2 text-sm" style={inputStyle}>
      <option value="">Choose…</option>
      {Array.from(options, ([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select>}
  </div>;
}

function HistoryPanel({ model, objectId }: { model: AdminModel; objectId: number }) {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<AdminHistoryEntry[] | null>(null);
  const load = () => {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (entries === null) {
      adminApi.history(model, objectId).then((res) => setEntries(res.entries)).catch(() => setEntries([]));
    }
  };
  return <div className="mt-2 mb-4">
    <button type="button" onClick={load} className="text-xs font-medium hover:underline" style={{ color: "var(--accent)" }}>
      {open ? "Hide history" : "History"}
    </button>
    {open && <div className="mt-2 rounded border p-3 max-h-48 overflow-y-auto text-xs space-y-2" style={{ borderColor: "var(--border)", background: "var(--surface)" }}>
      {entries === null && <p style={labelStyle}>Loading...</p>}
      {entries !== null && entries.length === 0 && <p style={labelStyle}>No history recorded.</p>}
      {entries?.map((entry) => <div key={entry.id} style={{ borderBottom: "1px solid var(--border)" }} className="pb-2">
        <p style={{ color: "var(--ink)" }}><strong>{entry.action}</strong> by {entry.user || "system"} — {new Date(entry.timestamp).toLocaleString()}</p>
        {entry.change_message && <p style={labelStyle}>{entry.change_message}</p>}
      </div>)}
    </div>}
  </div>;
}

// Read + quick-add list of a parent object's inline children (Role under
// Company, Round under Role, etc.) reusing the child model's own generic
// list/create endpoints, filtered by the FK back to the parent.
function InlineChildrenSection({ inline, groups, parentId }: {
  inline: AdminInline;
  groups: Group[];
  parentId: number;
}) {
  const childModel = groups.flatMap((group) => group.models).find(
    (model) => model.app_label === inline.app_label && model.model === inline.model_name
  );
  const [rows, setRows] = useState<AdminObject[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<Record<string, unknown>>({});
  const [error, setError] = useState("");

  const load = () => {
    if (!childModel) return;
    adminApi.listChildren(childModel, inline.fk_name, parentId).then((res) => setRows(res.results)).catch(() => setRows([]));
  };
  useEffect(load, [childModel, parentId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!childModel) return null;

  const startAdd = () => {
    const values = formValues(childModel.add_fields);
    values[inline.fk_name] = parentId;
    setForm(values);
    setAdding(true);
  };

  const submitAdd = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    try {
      await adminApi.create(childModel, form);
      setAdding(false);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Unable to add record.");
    }
  };

  return <div className="mb-5 rounded border p-3" style={{ borderColor: "var(--border)", background: "var(--surface)" }}>
    <div className="flex items-center justify-between mb-2">
      <span className="text-xs font-semibold uppercase tracking-wider" style={labelStyle}>{inline.label}</span>
      {childModel.can_add && <button type="button" onClick={startAdd} className="text-xs font-medium hover:underline" style={{ color: "var(--accent)" }}>+ Add</button>}
    </div>
    {rows === null && <p className="text-xs" style={labelStyle}>Loading...</p>}
    {rows !== null && rows.length === 0 && <p className="text-xs" style={labelStyle}>None yet.</p>}
    <ul className="text-xs space-y-1">
      {rows?.map((row) => <li key={row.id} className="break-words" style={{ color: "var(--ink-dim)" }}>#{row.id} — {String(row[childModel.list_display[1] ?? childModel.list_display[0]] ?? row.id)}</li>)}
    </ul>
    {adding && <form onSubmit={submitAdd} className="mt-3 space-y-2 border-t pt-3" style={{ borderColor: "var(--border)" }}>
      {childModel.add_fields.filter((field) => field.name !== inline.fk_name && !field.readonly).map((field) => (
        <FieldControl key={field.name} field={field} form={form} setForm={setForm} selected={childModel} />
      ))}
      {error && <p className="text-xs" style={{ color: "var(--danger)" }}>{error}</p>}
      <div className="flex gap-2">
        <button className="rounded-full px-3 py-1.5 text-xs font-semibold" style={{ background: "var(--accent)", color: "var(--accent-ink)" }}>Save</button>
        <button type="button" onClick={() => setAdding(false)} className="text-xs" style={labelStyle}>Cancel</button>
      </div>
    </form>}
  </div>;
}

function formValues(fields: AdminField[], row?: AdminObject) {
  const values: Record<string, unknown> = { ...row };
  const fallback = (field: AdminField) => field.type === "BooleanField" ? false : field.is_m2m ? [] : "";
  for (const field of fields) {
    const value = row?.[field.name] ?? (!row ? field.default : undefined) ?? fallback(field);
    values[field.name] = field.type === "JSONField" && value !== "" ? JSON.stringify(value, null, 2) : value;
  }
  return values;
}

function FieldControl({ field, form, setForm, selected, disabled = false }: {
  field: AdminField;
  form: Record<string, unknown>;
  setForm: (value: Record<string, unknown>) => void;
  selected: AdminModel;
  disabled?: boolean;
}) {
  const value = form[field.name];
  const readonly = field.readonly || disabled;
  const update = (next: unknown) => setForm({ ...form, [field.name]: next });
  const className = "w-full rounded-lg px-3 py-2 text-sm";
  const planField = selected.app_label === "accounts" && selected.model === "user" && field.name === "subscription_plan";
  const plans = ["free", "pro", "premium", "max"];
  if (planField && typeof value === "string" && value && !plans.includes(value)) plans.push(value);
  const options = planField ? plans.map((plan) => ({ value: plan, label: displayName(plan) }))
    : field.choices.filter((option) => option.value !== "");

  if (!readonly && (field.type === "FileField" || field.type === "ImageField")) {
    const current = typeof value === "string" ? value : "";
    return <label className="mb-4 block">
      <span className="mb-1.5 block text-xs font-medium" style={labelStyle}>{field.label}</span>
      {current && <span className="mb-1 block break-all text-xs" style={labelStyle}>{current}</span>}
      <input type="file" required={field.required && !current && !(value instanceof File)} className={className} style={inputStyle}
        accept={field.type === "ImageField" ? "image/*" : undefined}
        onChange={(event) => { const file = event.target.files?.[0]; if (file) update(file); }} />
    </label>;
  }
  if (readonly) {
    if (field.type === "PasswordField") return null;
    return <div className="mb-4">
      <span className="mb-1.5 block text-xs font-medium" style={labelStyle}>{field.label}</span>
      <div className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-sm" style={inputStyle}>
        {String(form[`${field.name}_label`] ?? (value === "" || value == null ? "—" : value))}
      </div>
    </div>;
  }

  if (field.type === "BooleanField") {
    return <label className="mb-4 flex items-center gap-2 text-sm" style={labelStyle}>
      <input type="checkbox" checked={Boolean(value)} onChange={(event) => update(event.target.checked)} />
      {field.label}
    </label>;
  }

  if (field.is_m2m || field.type === "ModelChoiceField") {
    return <div className="mb-4">
      <span className="mb-1.5 block text-xs font-medium" style={labelStyle}>{field.label}</span>
      <FkPicker field={field} model={selected} value={value} currentLabel={String(form[`${field.name}_label`] ?? "")} onChange={update} multiple={field.is_m2m} />
    </div>;
  }

  const text = String(value ?? "");
  return <label className="mb-4 block">
    <span className="mb-1.5 block text-xs font-medium" style={labelStyle}>{field.label}</span>
    {options.length ? <select required={field.required} value={text} onChange={(event) => update(event.target.value)} className={className} style={inputStyle}>
      <option value="">Choose…</option>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select> : field.type === "JSONField" || field.widget === "AdminTextareaWidget" || field.widget === "Textarea" ? (
      <textarea required={field.required} rows={field.type === "JSONField" ? 5 : 3} value={text} onChange={(event) => update(event.target.value)} className={className} style={inputStyle} />
    ) : <input
      required={field.required}
      type={field.type === "PasswordField" ? "password" : field.type === "IntegerField" ? "number" : field.type === "EmailField" ? "email" : field.type === "DateField" ? "date" : "text"}
      autoComplete={field.type === "PasswordField" ? "new-password" : undefined}
      placeholder={field.type === "SplitDateTimeField" ? "YYYY-MM-DDTHH:MM:SS+05:30" : undefined}
      value={text}
      onChange={(event) => update(event.target.value)}
      className={className}
      style={inputStyle}
    />}
    {field.type === "PasswordField" && !field.required && <span className="mt-1 block text-xs" style={labelStyle}>Leave blank to keep the current password.</span>}
  </label>;
}

function AdminWorkspace() {
  const { user, logout } = useAuth();
  const pathname = usePathname();
  const [section, app, name] = (pathname || ADMIN_ROOT).slice(ADMIN_ROOT.length).split("/").filter(Boolean);
  const [groups, setGroups] = useState<Group[]>([]);
  const [schemaError, setSchemaError] = useState("");
  const [editor, setEditor] = useState<{ model: AdminModel; row?: AdminObject } | null>(null);
  const [opening, setOpening] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [message, setMessage] = useState<{ error?: boolean; text: string } | null>(null);
  const [version, setVersion] = useState(0);
  const [schemaVersion, setSchemaVersion] = useState(0);

  const models = groups.flatMap((group) => group.models);
  const selected = models.find((model) => model.app_label === app && model.model === name);
  const userModel = models.find((model) => model.app_label === "accounts" && model.model === "user");
  const userId = section === "users" && app && /^\d+$/.test(app) ? Number(app) : 0;

  useEffect(() => {
    let current = true;
    setSchemaError("");
    adminApi.schema().then((data) => { if (current) setGroups(data.groups); }).catch((err) => {
      if (current) setSchemaError(err instanceof ApiError ? err.detail : "Unable to load record management.");
    });
    return () => { current = false; };
  }, [schemaVersion]);

  const canOpen = (record: AdminRecordRef) => models.some((model) => (
    model.app_label === record.app_label && model.model === record.model && model.can_view
  ));

  async function openRecord(record: AdminRecordRef) {
    const model = models.find((item) => item.app_label === record.app_label && item.model === record.model);
    if (!model || opening) return;
    setOpening(true);
    setMessage(null);
    try {
      const { object } = await adminApi.get(model, record.id);
      setEditor({ model, row: object });
    } catch (err) {
      setMessage({ error: true, text: err instanceof ApiError ? err.detail : "Unable to open record." });
    } finally {
      setOpening(false);
    }
  }

  function saved(text: string) {
    setEditor(null);
    setVersion((value) => value + 1);
    setMessage({ text });
  }

  const navStyle = (active: boolean) => ({
    background: active ? "var(--accent)" : "transparent",
    color: active ? "var(--accent-ink)" : "var(--ink-dim)",
  });
  const navClass = "flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium hover:underline";
  const overview = !section || section === "insights";

  return <div className="min-h-screen text-[var(--ink)] md:flex" style={{ background: "var(--page)" }}>
    {mobileOpen && <button aria-label="Close menu" className="fixed inset-0 z-30 bg-black/30 md:hidden" onClick={() => setMobileOpen(false)} />}
    <aside className={`fixed inset-y-0 left-0 z-40 flex h-dvh w-60 shrink-0 flex-col border-r transition-transform md:sticky md:top-0 md:translate-x-0 ${mobileOpen ? "translate-x-0" : "-translate-x-full"}`} style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
      <div className="border-b p-5" style={{ borderColor: "var(--border)" }}>
        <Link href={ADMIN_ROOT} className="font-display text-xl font-semibold" onClick={() => setMobileOpen(false)}>EvaluLabs</Link>
        <p className="mt-1 text-xs" style={labelStyle}>Admin console</p>
      </div>
      <nav aria-label="Admin navigation" className="min-h-0 flex-1 overflow-y-auto p-3">
        <Link href={`${ADMIN_ROOT}/insights`} aria-current={overview ? "page" : undefined} className={navClass} style={navStyle(overview)} onClick={() => setMobileOpen(false)}><FiBarChart2 aria-hidden /> Insights</Link>
        <Link href={`${ADMIN_ROOT}/users`} aria-current={section === "users" ? "page" : undefined} className={`${navClass} mt-1`} style={navStyle(section === "users")} onClick={() => setMobileOpen(false)}><FiUsers aria-hidden /> Users</Link>
        <div className="mt-5 border-t pt-4" style={{ borderColor: "var(--border)" }}>
          <p className="px-3 text-xs font-semibold">Records</p>
          {groups.map((group) => <details key={group.app_label} className="mt-2" open={section === "records" && app === group.app_label ? true : undefined}>
            <summary className="cursor-pointer rounded-lg px-3 py-2 text-sm" style={labelStyle}>{displayName(group.app_label)}</summary>
            <div className="ml-2 mt-1 grid gap-1 border-l pl-2" style={{ borderColor: "var(--border)" }}>
              {group.models.map((model) => {
                const active = section === "records" && selected === model;
                return <Link key={model.model} href={`${ADMIN_ROOT}/records/${model.app_label}/${model.model}`}
                  aria-current={active ? "page" : undefined} className={navClass} style={navStyle(active)} onClick={() => setMobileOpen(false)}>
                  {model.label}
                </Link>;
              })}
            </div>
          </details>)}
        </div>
      </nav>
    </aside>
    <section className="min-w-0 flex-1">
      <header className="flex h-14 items-center justify-between gap-3 border-b px-4 sm:px-8" style={{ borderColor: "var(--border)" }}>
        <button className="p-2 md:hidden" aria-label="Open menu" onClick={() => setMobileOpen(true)}><FiMenu aria-hidden /></button>
        <div className="ml-auto flex items-center gap-4 text-xs">
          <span className="max-w-40 truncate sm:max-w-none" style={labelStyle}>{user?.email}</span>
          <button onClick={logout} className="shrink-0 font-medium underline-offset-2 hover:underline">Sign out</button>
        </div>
      </header>
      {schemaError && <p role="alert" className="mx-4 mt-4 text-sm sm:mx-8" style={{ color: "var(--danger)" }}>
        {schemaError} <button onClick={() => setSchemaVersion((value) => value + 1)} className="underline">Retry</button>
      </p>}
      {(message || opening) && <p role={message?.error ? "alert" : "status"} className="mx-4 mt-4 whitespace-pre-line text-sm sm:mx-8" style={{ color: message?.error ? "var(--danger)" : "var(--ink-dim)" }}>
        {opening ? "Opening record…" : message?.text}
      </p>}
      {overview ? <InsightsOverview /> : section === "users" && !app ? (
        <Suspense fallback={<p className="p-8 text-sm">Loading users…</p>}>
          <UserDirectory version={version} onAdd={userModel?.can_add ? () => setEditor({ model: userModel }) : undefined} />
        </Suspense>
      ) : section === "users" && Number.isSafeInteger(userId) && userId > 0 ? (
        <UserActivityPage key={userId} id={userId} version={version} onRecord={openRecord} canOpen={canOpen} canEditUser={Boolean(userModel?.can_change)} />
      ) : section === "records" && selected ? (
        <RecordList key={`${app}.${name}`} model={selected} version={version} onRecord={openRecord}
          onAdd={() => setEditor({ model: selected })} report={setMessage} refresh={() => setVersion((value) => value + 1)} />
      ) : <p className="p-8 text-sm" style={labelStyle}>{groups.length || schemaError ? "Record section unavailable." : "Loading records…"}</p>}
    </section>
    {editor && <RecordEditor model={editor.model} row={editor.row} groups={groups} close={() => setEditor(null)} saved={saved} />}
  </div>;
}

function RecordList({ model, version, onRecord, onAdd, report, refresh }: {
  model: AdminModel;
  version: number;
  onRecord: (record: AdminRecordRef) => void;
  onAdd: () => void;
  report: (message: { error?: boolean; text: string } | null) => void;
  refresh: () => void;
}) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<AdminObject[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const isUser = model.app_label === "accounts" && model.model === "user";

  useEffect(() => {
    let current = true;
    setBusy(true);
    setError("");
    setSelected([]);
    adminApi.list(model, page, search, filters).then((data) => {
      if (!current) return;
      const lastPage = Math.max(1, Math.ceil(data.total / data.page_size));
      if (page > lastPage) {
        setPage(lastPage);
        return;
      }
      setRows(data.results);
      setTotal(data.total);
      setPageSize(data.page_size);
      setBusy(false);
    }).catch((err) => {
      if (current) {
        setError(err instanceof ApiError ? err.detail : "Unable to load records.");
        setBusy(false);
      }
    });
    return () => { current = false; };
  }, [model, page, search, filters, version]);

  async function action(name: string, label: string) {
    if (!selected.length || busy || pending) return;
    if (name === "delete_selected" && !window.confirm(`${label} (${selected.length} selected)? This cannot be undone.`)) return;
    setPending(true);
    report(null);
    try {
      const result = await adminApi.action(model, name, selected);
      report({ text: result.detail });
      refresh();
    } catch (err) {
      report({ error: true, text: err instanceof ApiError ? err.detail : "Unable to run action." });
    } finally {
      setPending(false);
    }
  }

  async function upload(file: File) {
    setPending(true);
    report(null);
    try {
      const result = await adminApi.uploadSpreadsheet(file);
      report({ text: result.detail });
      refresh();
    } catch (err) {
      report({ error: true, text: err instanceof ApiError ? err.detail : "Unable to upload spreadsheet." });
    } finally {
      setPending(false);
    }
  }

  return <main className="mx-auto max-w-[1440px] space-y-5 p-4 sm:p-8">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 className="font-display text-3xl font-semibold">{model.label}</h1>
        <p className="mt-2 text-sm" style={labelStyle}>{total} records</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {model.app_label === "companies" && model.model === "company" && model.can_change && <label className="cursor-pointer rounded-lg px-3 py-2 text-sm" style={inputStyle}>
          {pending ? "Uploading…" : "Upload spreadsheet"}
          <input type="file" accept=".csv,.xlsx" className="sr-only" disabled={pending} onChange={(event) => {
            const file = event.target.files?.[0]; if (file) void upload(file); event.target.value = "";
          }} />
        </label>}
        {model.can_add && <button onClick={onAdd} className="rounded-lg px-3 py-2 text-sm font-semibold" style={primaryStyle}>Add new</button>}
      </div>
    </div>
    <form onSubmit={(event) => { event.preventDefault(); setSearch(query.trim()); setPage(1); }} className="flex flex-wrap gap-2">
      <input aria-label="Search records" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search records" className="w-full rounded-lg px-3 py-2 text-sm sm:w-64" style={inputStyle} />
      <button className="rounded-lg px-3 py-2 text-sm" style={inputStyle}>Search</button>
      {model.list_filter.filter((filter) => filter.choices.length > 0).map((filter) => <select key={filter.name} aria-label={filter.label} value={filters[filter.name] ?? ""} onChange={(event) => {
        setFilters({ ...filters, [filter.name]: event.target.value }); setPage(1);
      }} className="rounded-lg px-2 py-2 text-xs" style={inputStyle}>
        <option value="">All {filter.label}</option>
        {filter.choices.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
      </select>)}
    </form>
    {model.actions.length > 0 && <div className="flex flex-wrap items-center gap-2 text-sm">
      {model.actions.map((item) => <button key={item.name} onClick={() => void action(item.name, item.label)} disabled={!selected.length || busy || pending} className="rounded-lg px-3 py-1.5 text-xs disabled:opacity-40" style={inputStyle}>{item.label}</button>)}
      <span className="text-xs" style={labelStyle}>{selected.length} selected</span>
    </div>}
    {error && <p role="alert" className="whitespace-pre-line text-sm" style={{ color: "var(--danger)" }}>{error}</p>}
    <div className="overflow-x-auto rounded-xl border" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
      <table className="w-full text-left text-sm">
        <thead><tr style={{ borderBottom: "1px solid var(--border)" }}>
          {model.actions.length > 0 && <th className="p-3"><input type="checkbox" aria-label="Select all visible records" disabled={busy || !rows.length} checked={rows.length > 0 && selected.length === rows.length} onChange={() => setSelected(selected.length === rows.length ? [] : rows.map((row) => row.id))} /></th>}
          {model.list_display.map((field) => <th key={field} scope="col" className="whitespace-nowrap p-3 text-xs" style={labelStyle}>{displayName(field)}</th>)}
          <th scope="col" className="p-3"><span className="sr-only">Actions</span></th>
        </tr></thead>
        <tbody>{!busy && !error && rows.map((row) => <tr key={row.id} style={{ borderBottom: "1px solid var(--border)" }}>
          {model.actions.length > 0 && <td className="p-3"><input type="checkbox" aria-label={`Select record ${row.id}`} checked={selected.includes(row.id)} onChange={() => setSelected((ids) => ids.includes(row.id) ? ids.filter((id) => id !== row.id) : [...ids, row.id])} /></td>}
          {model.list_display.map((field) => <td key={field} className="max-w-72 break-words p-3" style={labelStyle}>{String(row[`${field}_label`] ?? row[field] ?? "—")}</td>)}
          <td className="whitespace-nowrap p-3 text-right text-xs">
            {isUser && <Link className="mr-3 underline" href={`${ADMIN_ROOT}/users/${row.id}`}>Activity</Link>}
            <button onClick={() => onRecord({ app_label: model.app_label, model: model.model, id: row.id })} className="underline">{row._can_change ? "Edit" : "View"}</button>
          </td>
        </tr>)}</tbody>
      </table>
      {(busy || (!error && !rows.length)) && <p role="status" className="p-5 text-center text-sm" style={labelStyle}>{busy ? "Loading records…" : "No records found."}</p>}
    </div>
    <nav aria-label="Record pages" className="flex justify-between text-sm" style={labelStyle}>
      <button disabled={page === 1 || busy} onClick={() => setPage(page - 1)} className="disabled:opacity-40">Previous</button>
      <span>Page {page}</span>
      <button disabled={page * pageSize >= total || busy} onClick={() => setPage(page + 1)} className="disabled:opacity-40">Next</button>
    </nav>
  </main>;
}

function RecordEditor({ model, row, groups, close, saved }: {
  model: AdminModel;
  row?: AdminObject;
  groups: Group[];
  close: () => void;
  saved: (message: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fields = row ? model.fields : model.add_fields;
  const fieldsets = row ? model.fieldsets : model.add_fieldsets;
  const canSave = row ? Boolean(row._can_change) : model.can_add;
  const [form, setForm] = useState(() => formValues(fields, row));
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const isSponsorship = row && model.app_label === "subscriptions" && model.model === "sponsorshipcampaign";

  useEffect(() => { dialog.current?.showModal(); }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSave || busy) return;
    setBusy(true);
    setError("");
    const initial = formValues(fields, row);
    const entries = fields.filter((field) => !field.readonly
      && (field.type !== "PasswordField" || Boolean(form[field.name]))
      && (!row || form[field.name] !== initial[field.name] && (
        form[field.name] instanceof File || typeof form[field.name] !== "object"
        || JSON.stringify(form[field.name]) !== JSON.stringify(initial[field.name])
      )));
    const payload = Object.fromEntries(entries.map((field) => [field.name, form[field.name]]));
    try {
      if (row) {
        if (entries.length) await adminApi.update(model, row.id, payload);
      } else {
        await adminApi.create(model, payload);
      }
      saved(row ? `Record #${row.id} saved.` : "Record added.");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Unable to save record.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!row || busy) return;
    setBusy(true);
    setError("");
    try {
      const preview = await adminApi.deletePreview(model, row.id);
      if (preview.protected.length || preview.perms_needed.length) {
        setError(`Deletion blocked by related records. ${[...preview.protected, ...preview.perms_needed].join(", ")}`);
        return;
      }
      const counts = Object.entries(preview.model_count).map(([label, count]) => `${count} ${label}`).join(", ");
      if (!window.confirm(`Delete record #${row.id}?${counts ? `\n\nRecords affected: ${counts}` : ""}`)) return;
      await adminApi.remove(model, row.id);
      saved(`Record #${row.id} deleted.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Unable to delete record.");
    } finally {
      setBusy(false);
    }
  }

  async function upload(file: File) {
    if (!row) return;
    setBusy(true);
    setError("");
    try {
      const result = await adminApi.uploadSponsorshipEmails(row.id, file);
      setNotice(result.detail);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Unable to upload covered emails.");
    } finally {
      setBusy(false);
    }
  }

  const renderField = (field: AdminField) => <FieldControl key={field.name} field={field} form={form} setForm={setForm} selected={model} disabled={!canSave} />;

  return <dialog ref={dialog} aria-labelledby="record-title" onCancel={(event) => { event.preventDefault(); if (!busy) close(); }} className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-none w-full max-w-xl overflow-y-auto p-0 text-[var(--ink)] backdrop:bg-black/35" style={{ background: "var(--page)" }}>
    <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b p-5" style={{ background: "var(--page)", borderColor: "var(--border)" }}>
      <div>
        <h2 id="record-title" className="font-display text-xl font-semibold">{row ? (canSave ? "Edit record" : "View record") : "Add record"}</h2>
        <p className="mt-1 text-xs" style={labelStyle}>{model.label}{row ? ` · #${row.id}` : ""}</p>
      </div>
      <button type="button" aria-label="Close record" onClick={close} disabled={busy} className="rounded-lg p-2" style={inputStyle}><FiX aria-hidden /></button>
    </div>
    <div className="p-5">
      {row && <HistoryPanel model={model} objectId={row.id} />}
      {isSponsorship && canSave && <label className="mb-5 inline-block cursor-pointer rounded-lg px-3 py-2 text-sm" style={inputStyle}>
        Upload covered emails
        <input type="file" accept=".csv,.xlsx" className="sr-only" disabled={busy} onChange={(event) => {
          const file = event.target.files?.[0]; if (file) void upload(file); event.target.value = "";
        }} />
      </label>}
      {notice && <p role="status" className="mb-4 whitespace-pre-line text-sm">{notice}</p>}
      <form onSubmit={submit}>
        {fieldsets.length ? fieldsets.map((fieldset) => <fieldset key={fieldset.title || "_"} disabled={busy} className="mb-5 rounded-xl border p-4" style={{ borderColor: "var(--border)" }}>
          {fieldset.title && <legend className="px-2 text-xs font-semibold" style={labelStyle}>{fieldset.title}</legend>}
          {fieldset.field_names.map((name) => fields.find((field) => field.name === name)).filter((field): field is AdminField => Boolean(field)).map(renderField)}
        </fieldset>) : fields.map(renderField)}
        {error && <p className="mb-4 whitespace-pre-line text-sm" role="alert" style={{ color: "var(--danger)" }}>{error}</p>}
        <div className="flex flex-wrap items-center gap-3">
          {canSave && <button disabled={busy} className="rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50" style={primaryStyle}>{busy ? "Working…" : "Save changes"}</button>}
          {row?._can_delete === true && <button type="button" onClick={() => void remove()} disabled={busy} className="rounded-lg px-4 py-2 text-sm underline" style={{ color: "var(--danger)" }}>Delete record</button>}
        </div>
      </form>
      {row && model.inlines.length > 0 && <div className="mt-6">{model.inlines.map((inline) => <InlineChildrenSection key={`${inline.app_label}.${inline.model_name}`} inline={inline} groups={groups} parentId={row.id} />)}</div>}
    </div>
  </dialog>;
}

export default function AdminLoginPage() {
  const { login, user, loading } = useAuth();
  const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [error, setError] = useState(""); const [submitting, setSubmitting] = useState(false);
  const handleSubmit = async (event: FormEvent) => { event.preventDefault(); setError(""); setSubmitting(true); try { await login(email, password); } catch (err) { setError(err instanceof ApiError ? err.detail : "Unable to sign in."); } finally { setSubmitting(false); } };
  if (loading) return <main className="p-8 text-sm" role="status">Loading admin console…</main>;
  if (user?.is_staff) return <AdminWorkspace />;
  if (user && !user.is_staff) return <main className="min-h-screen flex items-center justify-center px-4" style={{ background: "var(--page)" }}><div className="text-center"><h1 className="text-xl font-semibold" style={{ color: "var(--ink)" }}>Staff access required</h1><p className="mt-2 text-sm" style={{ color: "var(--ink-dim)" }}>This area is restricted to authorized staff accounts.</p><Link href="/dashboard" className="inline-block mt-6 text-sm underline" style={{ color: "var(--accent)" }}>Back to dashboard</Link></div></main>;
  return <main className="min-h-screen flex items-center justify-center px-4" style={{ background: "var(--page)" }}><div className="w-full max-w-md p-6 sm:p-8 fade-up"><div className="mb-8"><span className="text-2xl font-bold cursor-blink" style={{ color: "var(--ink)" }}>EvaluLabs</span><p className="mt-2 text-sm" style={{ color: "var(--ink-dim)" }}>Staff sign in</p></div><div className="mb-6"><GoogleSignInButton adminOnly onError={setError} onStart={() => setSubmitting(true)} /></div><div className="flex items-center gap-3 mb-6"><div className="h-px flex-1" style={{ background: "var(--border-mid)" }} /><span className="text-sm" style={{ color: "var(--ink-faint)" }}>or</span><div className="h-px flex-1" style={{ background: "var(--border-mid)" }} /></div><form onSubmit={handleSubmit} className="space-y-5"><input aria-label="Email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="staff@example.com" className="w-full rounded px-3.5 py-2.5 text-sm" style={{ background: "var(--surface)", border: "1px solid var(--border-mid)", color: "var(--ink)" }} /><input aria-label="Password" type="password" required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Password" className="w-full rounded px-3.5 py-2.5 text-sm" style={{ background: "var(--surface)", border: "1px solid var(--border-mid)", color: "var(--ink)" }} />{error && <p className="text-sm rounded px-3 py-2" style={{ color: "var(--danger)" }}>{error}</p>}<button disabled={submitting || loading} className="w-full rounded-full py-3 text-sm font-semibold disabled:opacity-50" style={{ background: "var(--accent)", color: "var(--accent-ink)" }}>{submitting ? "Signing in..." : "Sign in"}</button></form></div></main>;
}
