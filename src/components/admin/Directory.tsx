import { useState, useRef, useEffect, type ReactNode } from "react";
import { useSection, useChange, type Row } from "@/lib/admin";
import { CONFIGURABLE_ROLES, ROLE_LABELS } from "@/lib/permissions";
import { display } from "@/lib/admin";
import { Grid, Status } from "./Grid";
const fields: Record<string, string[]> = {
  organizations: ["name", "branches", "created_at"],
  shops: ["name", "organization", "currency_code", "timezone", "created_at"],
  users: ["email", "name", "is_active", "created_at"],
  audit: ["action", "email", "name", "recorded"],
  support: ["name", "email", "started", "expires", "ended", "reason"],
};
export function Drawer({ children, close }: { children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onCancel={close}>
      <button className="float-right" onClick={close}>
        Close ×
      </button>
      {children}
    </dialog>
  );
}
export function Roles() {
  return CONFIGURABLE_ROLES.map((r) => (
    <option value={r} key={r}>
      {ROLE_LABELS[r]}
    </option>
  ));
}
export function Shops({ rows }: { rows: Row[] }) {
  return rows.map((s) => (
    <option key={String(s.id)} value={String(s.id)}>
      {String(s.organization ?? "")} · {String(s.name)}
    </option>
  ));
}
export function Directory({ section }: { section: string }) {
  const params = new URLSearchParams(location.search);
  const q = useSection(section),
    shops = useSection("shops", undefined, section === "users"),
    orgs = useSection("organizations", undefined, section === "shops");
  const [filter, set] = useState(params.get("q") ?? ""),
    [selected, select] = useState(params.get("id")),
    [mode, open] = useState(params.has("new") ? "new" : "");
  const [checked, mark] = useState<string[]>([]);
  const mutation = useChange();
  const settings = useSection<Record<string, Row>>("settings", undefined, section === "audit");
  const columns = fields[section]!;
  const row = q.data?.find((r) => String(r.id) === selected);
  const create: Record<string, string> = {
    organizations: "Create organization",
    shops: "Add branch",
    users: "Invite user",
  };
  if (!q.data) return <Status error={q.error} />;
  const rows = q.data.filter((r) =>
    JSON.stringify(r).toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const close = () => {
    select(null);
    open("");
  };
  return (
    <section className="box">
      <div className="tools">
        <input
          aria-label="Filter records"
          value={filter}
          onChange={(e) => set(e.target.value)}
          placeholder="Filter records…"
        />
        <span>{rows.length} records</span>
        {create[section] && (
          <button className="primary ml-auto" onClick={() => open("new")}>
            {create[section]}
          </button>
        )}
        {section === "audit" && settings.data && settings.data.Audit?.exportEnabled !== false && (
          <button
            onClick={() => {
              const link = document.createElement("a");
              link.href = URL.createObjectURL(
                new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" }),
              );
              link.download = "audit.json";
              link.click();
              URL.revokeObjectURL(link.href);
            }}
          >
            Export filtered events
          </button>
        )}
        {checked.length > 0 && (
          <button onClick={() => open("batch")}>Review {checked.length} accounts</button>
        )}
      </div>
      <Grid
        rows={rows}
        columns={columns}
        actions={(r) => (
          <>
            {section === "users" && r.role !== "app_manager" && (
              <input
                type="checkbox"
                aria-label={"Select " + r.email}
                checked={checked.includes(String(r.id))}
                onChange={(e) =>
                  mark(
                    e.target.checked
                      ? [...checked, String(r.id)]
                      : checked.filter((id) => id !== r.id),
                  )
                }
              />
            )}
            <button onClick={() => select(String(r.id))}>Details</button>
          </>
        )}
      />
      {section === "users" && <Invitations />}
      {(row || mode) && (
        <Drawer close={close}>
          {mode === "batch" ? (
            <>
              <h2>Account access across all shops</h2>
              {q.data
                .filter((r) => checked.includes(String(r.id)))
                .map((r) => (
                  <p key={String(r.id)}>{String(r.email)}</p>
                ))}
              <div className="tools">
                {[false, true].map((enabled) => (
                  <button
                    key={String(enabled)}
                    disabled={mutation.isPending}
                    onClick={() =>
                      mutation.mutate(["accounts", { users: checked, enabled }], {
                        onSuccess: () => {
                          close();
                          mark([]);
                        },
                      })
                    }
                  >
                    {enabled ? "Reactivate" : "Suspend"} all selected
                  </button>
                ))}
              </div>
            </>
          ) : mode === "new" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const body = Object.fromEntries(new FormData(e.currentTarget)) as Record<
                  string,
                  string
                >;
                mutation.mutate(
                  [
                    section === "organizations"
                      ? "organization"
                      : section === "shops"
                        ? "branch"
                        : "invite",
                    body,
                  ],
                  {
                    onSuccess: (res) => {
                      if (res.shop) location.assign("/admin/shops?id=" + res.shop);
                      else close();
                    },
                  },
                );
              }}
            >
              <h2>{create[section]}</h2>
              {section === "shops" && (
                <label>
                  Organization
                  <select
                    name="organization"
                    required
                    defaultValue={params.get("organization") ?? ""}
                  >
                    {orgs.data?.map((o) => (
                      <option key={String(o.id)} value={String(o.id)}>
                        {String(o.name)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {section === "users" ? (
                <>
                  <label>
                    Shop
                    <select name="shop" required defaultValue={params.get("shop") ?? ""}>
                      <Shops rows={shops.data ?? []} />
                    </select>
                  </label>
                  <label>
                    Email
                    <input type="email" name="email" required />
                  </label>
                  <label>
                    Role
                    <select name="role" defaultValue={params.get("shop") ? "owner" : "technician"}>
                      <Roles />
                    </select>
                  </label>
                  <p>
                    Copy the invitation link below after saving and share it with the intended
                    recipient. They must verify this email.
                  </p>
                </>
              ) : (
                <label>
                  {section === "organizations" ? "Organization and first shop name" : "Branch name"}
                  <input name="name" minLength={2} maxLength={100} required />
                </label>
              )}
              <button className="primary" disabled={mutation.isPending}>
                {section === "users" ? "Create invitation" : create[section]}
              </button>
            </form>
          ) : (
            row && (
              <>
                <h2>{display(row.name || row.email || row.action)}</h2>
                {Object.entries(row).map(([k, val]) => (
                  <div className="line" key={k}>
                    <b>{k.replaceAll("_", " ")}</b>
                    <pre>{display(val)}</pre>
                  </div>
                ))}
                {section === "organizations" && (
                  <div className="tools">
                    <a href={"/admin/shops?q=" + row.id}>View branches</a>
                    <a href={"/admin/shops?new=1&organization=" + row.id}>Add branch</a>
                  </div>
                )}
                {section === "shops" && (
                  <>
                    <div className="tools">
                      <a href={"/admin/users?new=1&shop=" + row.id}>Invite owner or staff</a>
                      <a href={"/admin/access/overrides?shop=" + row.id}>Permissions</a>
                      <a href={"/admin/audit?q=" + row.id}>Activity</a>
                      <a href={"/admin/analytics?shop=" + row.id}>Analytics</a>
                    </div>
                    <details>
                      <summary>Configure shop</summary>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const f = new FormData(e.currentTarget);
                          mutation.mutate([
                            "update_shop",
                            {
                              shop: row.id,
                              name: String(f.get("name")),
                              timezone: String(f.get("timezone")),
                              currency: String(f.get("currency")),
                            },
                          ]);
                        }}
                      >
                        <label>
                          Shop name
                          <input required name="name" defaultValue={String(row.name)} />
                        </label>
                        <label>
                          Time zone
                          <input required name="timezone" defaultValue={String(row.timezone)} />
                        </label>
                        <label>
                          Currency
                          <input
                            required
                            pattern="[A-Z]{3}"
                            name="currency"
                            defaultValue={String(row.currency_code ?? "")}
                          />
                        </label>
                        <button disabled={mutation.isPending}>Save shop</button>
                      </form>
                    </details>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        mutation.mutate(
                          [
                            "start",
                            {
                              shop: row.id,
                              reason: String(new FormData(e.currentTarget).get("reason")),
                            },
                          ],
                          {
                            onSuccess: (res) =>
                              location.assign("/app/" + row.id + "/support/" + res.id + "/board"),
                          },
                        );
                      }}
                    >
                      <label>
                        Reason for support
                        <textarea name="reason" required minLength={3} maxLength={500} />
                      </label>
                      <p>Owners can review your visit, including this reason.</p>
                      <button className="primary" disabled={mutation.isPending}>
                        Start Support Mode
                      </button>
                    </form>
                  </>
                )}
                {section === "users" && row.role !== "app_manager" && (
                  <Memberships user={String(row.id)} shops={shops.data ?? []} />
                )}
              </>
            )
          )}
        </Drawer>
      )}
    </section>
  );
}
function Invitations() {
  const mutation = useChange();
  const q = useSection("invitations");
  return (
    <>
      <h2>Pending invitations</h2>
      {q.data ? (
        <Grid
          rows={q.data}
          columns={["email", "name", "role", "expires"]}
          actions={(r) => (
            <>
              <button
                onClick={() => navigator.clipboard.writeText(location.origin + "/invite/" + r.id)}
              >
                Copy invite link
              </button>{" "}
              <button
                disabled={mutation.isPending}
                onClick={() => {
                  if (confirm("Revoke invitation for " + r.email + "?"))
                    mutation.mutate(["cancel_invite", { invite: r.id }]);
                }}
              >
                Revoke
              </button>
            </>
          )}
        />
      ) : (
        <Status error={q.error} />
      )}
    </>
  );
}
function Memberships({ user, shops }: { user: string; shops: Row[] }) {
  const q = useSection("memberships", user),
    mutation = useChange();
  const [id, set] = useState("");
  const r = q.data?.find((x) => x.shop_id === id);
  return (
    <>
      <h2>Organization & branch access</h2>
      <select aria-label="Select branch" value={id} onChange={(e) => set(e.target.value)}>
        <option value="">Select a branch…</option>
        <Shops rows={shops} />
      </select>
      {id && q.data && (
        <form
          key={id}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            mutation.mutate([
              "membership",
              {
                user,
                shop: id,
                role: String(f.get("role")),
                branchRole: String(f.get("branchRole")) || null,
                all: f.has("all"),
                suspended: f.has("suspended"),
                blocked: f.has("blocked"),
              },
            ]);
          }}
        >
          <p className="notice">
            {r
              ? "Organization defaults affect all assigned branches."
              : "Saving will grant membership in this organization."}
          </p>
          <label>
            Organization role
            <select name="role" defaultValue={String(r?.default_role ?? "technician")}>
              <Roles />
            </select>
          </label>
          <label>
            Branch role
            <select name="branchRole" defaultValue={String(r?.role_override ?? "")}>
              <option value="">Inherit</option>
              <Roles />
            </select>
          </label>
          {Object.entries({
            all: ["All current and future branches", r?.all_branches],
            suspended: ["Suspend this organization", r?.organization_suspended],
            blocked: ["Suspend this branch", r?.branch_suspended],
          }).map(([name, [label, value]]) => (
            <p key={name}>
              <label style={{ display: "block" }}>
                <input name={name} type="checkbox" defaultChecked={!!value} />
                {String(label)}
              </label>
            </p>
          ))}
          <button className="primary" disabled={mutation.isPending}>
            Save assignment
          </button>
        </form>
      )}
    </>
  );
}
