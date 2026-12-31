import { Verification } from "./Verification";
import { useState } from "react";
import { useChange, useSection, type Row } from "@/lib/admin";
import { Grid, Status } from "./Grid";
import { Shops } from "./Directory";

const categories: Record<string, Row> = {
  General: { brand: "ShopOS", language: "en", timezone: "UTC" },
  Security: { idleMinutes: 60, requireMfa: false },
  Organizations: { timezone: "UTC", currency: "USD", country: "US" },
  Features: {
    scheduling: true,
    inspections: true,
    bays: true,
    parts: true,
    labor: true,
    billing: true,
    messaging: true,
    portal: true,
    reports: true,
    branches: true,
  },
  Communication: { email: true, whatsapp: true, notifications: true },
  Financial: { currency: "USD", rates: "{}" },
  Support: { minutes: 30, extensions: true },
  Audit: { retentionDays: 365, exportEnabled: true },
  Maintenance: { enabled: false, announcement: "", status: "Operational" },
};
export function Platform() {
  const q = useSection<Record<string, Row>>("settings"),
    shops = useSection("organizations");
  const [category, set] = useState("General"),
    [org, choose] = useState("");
  const key = category === "Features" && org ? "Features/" + org : category;
  const mutation = useChange();
  const [pending, review] = useState<Row>();
  const preview = useSection("dependencies", org || undefined, category === "Features");
  if (!q.data) return <Status error={q.error} />;
  const values = { ...categories[category], ...q.data[category], ...q.data[key] };
  return (
    <section className="box">
      <div className="tools">
        {Object.keys(categories).map((k) => (
          <button
            key={k}
            className={k === category ? "primary" : ""}
            onClick={() => {
              set(k);
              choose("");
              review(undefined);
            }}
          >
            {k}
          </button>
        ))}
      </div>
      <h2>{category}</h2>
      {category === "Security" && (
        <>
          <p>
            Verify your own authenticator before requiring MFA across the platform. An MFA policy
            will require staff to enroll before accessing the workshop.
          </p>
          <Verification />
        </>
      )}
      {category === "Features" && (
        <>
          <p>
            Disabling a module prevents new activity. Existing records remain available to
            authorized staff.
          </p>
          <select
            value={org}
            aria-label="Scope"
            onChange={(e) => {
              choose(e.target.value);
              review(undefined);
            }}
          >
            <option value="">Platform defaults</option>
            <Shops rows={shops.data ?? []} />
          </select>
        </>
      )}
      {category === "Financial" && (
        <p>
          Historical rates use a date and currency pair. For example,{" "}
          <code>{'{"2026-01-02:EUR:USD":1.04}'}</code> converts one euro to US dollars. Missing
          rates are excluded from converted totals.
        </p>
      )}
      {category === "Communication" && (
        <p>
          Email controls staff invitation delivery. WhatsApp controls new message records.
          Notifications control workshop announcements. Provider credentials stay on the server.
        </p>
      )}
      <form
        key={key}
        className="max-w-xl"
        onChange={() => review(undefined)}
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const data: Row = {};
          for (const [k, v] of Object.entries(values))
            data[k] =
              typeof v === "boolean"
                ? f.has(k)
                : typeof v === "number"
                  ? Number(f.get(k))
                  : String(f.get(k)).trim();
          review(data);
        }}
      >
        {Object.entries(values).map(([k, v]) => (
          <label key={k} style={typeof v === "boolean" ? { display: "block" } : {}}>
            {typeof v === "boolean" && <input type="checkbox" defaultChecked={v} name={k} />}
            <span className="capitalize">{k.replace(/[A-Z]/g, (l) => " " + l.toLowerCase())}</span>
            {typeof v !== "boolean" &&
              (k === "rates" ? (
                <textarea name={k} defaultValue={String(v)} />
              ) : (
                <input
                  type={typeof v === "number" ? "number" : "text"}
                  required={k !== "announcement"}
                  min={1}
                  maxLength={500}
                  name={k}
                  defaultValue={String(v)}
                />
              ))}
          </label>
        ))}
        <button>Review settings</button>
      </form>
      {pending && (
        <div className="notice">
          <h2>Confirm changes</h2>
          {Object.entries(pending)
            .filter(([k, v]) => v !== values[k])
            .map(([k, v]) => (
              <p key={k}>
                {k} · {String(values[k])} → {String(v)}
              </p>
            ))}
          {category === "Features" && (
            <>
              <p>
                Resolve required workflow steps in Shop Settings first. Active work can finish.
                Mandatory inspection approvals remain enforced.
              </p>
              {preview.data && (
                <Grid
                  rows={preview.data}
                  columns={["name", "open_orders", "upcoming", "requires_inspection"]}
                />
              )}
            </>
          )}
          <button
            className="primary"
            disabled={mutation.isPending}
            onClick={() =>
              mutation.mutate(["settings", { key, value: pending }], {
                onSuccess: () => review(undefined),
              })
            }
          >
            Apply settings
          </button>
        </div>
      )}
    </section>
  );
}
type Fact = { currency: string; transaction_day: string; invoiced: number; paid: number };
export function Analytics() {
  const q = useSection("analytics"),
    settings = useSection<Record<string, Row>>("settings");
  const [shop, set] = useState(new URLSearchParams(location.search).get("shop") ?? "");
  const performance = useSection("performance", shop || undefined),
    growth = useSection("growth");
  const usage = useSection("usage", shop || undefined);
  const [convert, toggle] = useState(false),
    [from, start] = useState(""),
    [to, end] = useState("");
  if (!q.data) return <Status error={q.error} />;
  const reporting = String(settings.data?.Financial?.currency ?? "USD");
  const rates = JSON.parse(String(settings.data?.Financial?.rates ?? "{}")) as Record<
    string,
    number
  >;
  const rows = q.data.filter((x) => !shop || shop === x.id);
  let missing = 0;
  const totals = new Map<string, { currency: string; invoiced: number; collections: number }>();
  const money = rows.flatMap((row) => {
    const sums = new Map<
      string,
      { shop: string; currency: string; invoiced: number; collections: number }
    >();
    for (const f of (row.financials ?? []) as unknown as Fact[]) {
      if ((from && f.transaction_day < from) || (to && f.transaction_day > to)) continue;
      const unit = convert ? reporting : f.currency;
      const rate =
        unit === f.currency ? 1 : rates[f.transaction_day + ":" + f.currency + ":" + unit];
      if (!rate) {
        missing++;
        continue;
      }
      const item = sums.get(unit) ?? {
        shop: String(row.name),
        currency: unit,
        invoiced: 0,
        collections: 0,
      };
      const total = totals.get(unit) ?? { currency: unit, invoiced: 0, collections: 0 };
      for (const value of [item, total]) {
        value.invoiced += Math.round(f.invoiced * rate);
        value.collections += Math.round(f.paid * rate);
      }
      sums.set(unit, item);
      totals.set(unit, total);
    }
    return [...sums.values()];
  });
  return (
    <>
      <section className="box">
        <div className="tools">
          <select aria-label="Shop" value={shop} onChange={(e) => set(e.target.value)}>
            <option value="">All shops</option>
            <Shops rows={q.data} />
          </select>
        </div>
        <h2>Workshop comparison · all time</h2>
        <Grid
          rows={rows}
          columns={["name", "created_at", "staff", "orders", "inspections", "hours"]}
        />
        <h2>Operations and inspections</h2>
        <p className="muted">
          Cycle hours measure average time to the final status. Occupied bays count active vehicles
          with an assigned bay.
        </p>
        {performance.data ? (
          <Grid
            rows={performance.data}
            columns={[
              "name",
              "open_orders",
              "cycle_hours",
              "occupied",
              "bays",
              "published",
              "decided",
              "approved_items",
              "quoted_items",
            ]}
          />
        ) : (
          <Status error={performance.error} />
        )}
        {!shop && growth.data && (
          <>
            <h2>Shop registrations by month</h2>
            <Grid rows={growth.data} columns={["period", "registrations", "setup_complete"]} />
          </>
        )}
        <h2>Monthly usage · recorded activity</h2>
        {usage.data && (
          <Grid rows={usage.data} columns={["name", "period", "active_users", "events"]} />
        )}
        <h2>Technician workload</h2>
        <Grid
          rows={rows.flatMap((r) =>
            ((r.technicians ?? []) as Row[]).map((t) => ({ ...t, shop: r.name })),
          )}
          columns={["shop", "email", "hours", "orders"]}
        />
      </section>
      <section className="box">
        <h2>Financial performance</h2>
        <div className="tools">
          <label>
            From <input type="date" value={from} onChange={(e) => start(e.target.value)} />
          </label>
          <label>
            Through <input type="date" value={to} onChange={(e) => end(e.target.value)} />
          </label>
          <label>
            <input type="checkbox" checked={convert} onChange={() => toggle(!convert)} />
            Convert to {reporting}
          </label>
        </div>
        {missing > 0 && (
          <p className="notice">{missing} daily entries excluded because rates are missing.</p>
        )}
        <div className="metrics">
          {[...totals.values()].map((t) => (
            <div key={t.currency}>
              Net collections · {t.currency}
              <strong>{(t.collections / 100).toFixed(2)}</strong>Invoiced{" "}
              {(t.invoiced / 100).toFixed(2)}
            </div>
          ))}
        </div>
        <Grid
          rows={money.map((m) => ({
            ...m,
            invoiced: (m.invoiced / 100).toFixed(2),
            collections: (m.collections / 100).toFixed(2),
          }))}
          columns={["shop", "currency", "invoiced", "collections"]}
        />
      </section>
    </>
  );
}
