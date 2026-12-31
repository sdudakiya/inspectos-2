import { useState, useEffect } from "react";
import { CONFIGURABLE_ROLES, ROLE_LABELS, PERMISSION_CATALOG, type Role } from "@/lib/permissions";
import { useChange, useSection, type Row } from "@/lib/admin";
import { Grid, Status } from "./Grid";
import { Roles, Shops } from "./Directory";
type Rules = { roles: Record<string, string[]>; delegation: string[] };
type Exception = {
  shop_id: string;
  role: Role;
  subject: string | null;
  permission: string;
  enabled: boolean;
  delegated: boolean;
};
type AccessData = {
  rules: Rules;
  members: { id: string; email: string; role: Role }[];
  exceptions: Exception[];
};
const catalog = PERMISSION_CATALOG.filter((p) => !p.appManagerOnly && p.key !== "roles.manage");
export function Access({
  initial,
  inspect = false,
  local = false,
}: {
  initial?: string;
  inspect?: boolean;
  local?: boolean;
}) {
  const shops = useSection("shops", undefined, !local);
  const [id, setId] = useState(initial ?? "");
  const [subject, setSubject] = useState(""),
    [role, setRole] = useState<Role>("technician");
  const shop = id || String(shops.data?.[0]?.id ?? "");
  const q = useSection<AccessData>("access", shop, !!shop);
  const history = useSection("history", shop, local && !!shop);
  const mutation = useChange();
  const user = q.data?.members.find((m) => m.id === subject);
  const r = user?.role ?? role;
  return (
    <section className="box">
      <h2>
        {local
          ? "Staff access"
          : inspect
            ? "Inspect effective permissions"
            : "Shop and individual exceptions"}
      </h2>
      <div className="tools">
        {!local && (
          <select
            aria-label="Shop"
            value={shop}
            onChange={(e) => {
              setId(e.target.value);
              setSubject("");
            }}
          >
            <Shops rows={shops.data ?? []} />
          </select>
        )}
        <select aria-label="Target" value={subject} onChange={(e) => setSubject(e.target.value)}>
          <option value="">Role at this shop</option>
          {q.data?.members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.email}
            </option>
          ))}
        </select>
        {user ? (
          <strong>{ROLE_LABELS[r]}</strong>
        ) : (
          <select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <Roles />
          </select>
        )}
      </div>
      {!q.data ? (
        <Status error={q.error ?? shops.error} />
      ) : (
        <div className="scroll" tabIndex={0} role="region" aria-label="Permission matrix">
          <table>
            <thead>
              <tr>
                <th>Permission</th>
                <th>Global</th>
                <th>Shop</th>
                <th>Individual</th>
                <th>Effective</th>
                {!inspect && <th>Override</th>}
              </tr>
            </thead>
            <tbody>
              {catalog.map((p) => {
                const a = q.data.exceptions.filter((x) => x.role === r && x.permission === p.key);
                const branch = a.find((x) => !x.subject),
                  person = user && a.find((x) => x.subject === user.id),
                  current = user ? person : branch;
                const base = !!q.data.rules.roles[r]?.includes(p.key);
                const allowed = person?.enabled ?? branch?.enabled ?? base;
                const locked =
                  local &&
                  (!q.data.rules.delegation.includes(p.key) ||
                    ["owner", "mso_admin"].includes(r) ||
                    current?.delegated === false);
                return (
                  <tr key={p.key}>
                    <td title={p.description}>{p.label}</td>
                    <td>{base ? "Allow" : "Deny"}</td>
                    {[branch, person].map((v, i) => (
                      <td key={i}>{v ? (v.enabled ? "Allow" : "Deny") : "Inherit"}</td>
                    ))}
                    <td className={allowed ? "yes" : "no"}>
                      {allowed ? "Allowed" : "Denied"} ·{" "}
                      {person ? "User" : branch ? "Shop" : "Global"}
                    </td>
                    {!inspect && (
                      <td>
                        {locked ? (
                          "Managed centrally"
                        ) : (
                          <select
                            aria-label={p.label}
                            disabled={mutation.isPending}
                            value={String(current?.enabled ?? "")}
                            onChange={(e) =>
                              mutation.mutate([
                                "override",
                                {
                                  shop,
                                  user: user?.id ?? null,
                                  role: r,
                                  key: p.key,
                                  enabled: e.target.value === "" ? null : e.target.value === "true",
                                },
                              ])
                            }
                          >
                            <option value="">Inherit</option>
                            <option value="true">Allow</option>
                            <option value="false">Deny</option>
                          </select>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {local && history.data && (
        <>
          <h2>Support access history</h2>
          <Grid
            rows={history.data}
            columns={[
              "administrator",
              "reason",
              "started",
              "expires",
              "ended",
              "activity",
              "changes",
            ]}
          />
        </>
      )}
    </section>
  );
}
type Policy = {
  rules: Rules;
  base: number;
  draft?: { base: number; rules: Rules };
  versions: (Row & { rules: Rules })[];
  exceptions: Exception[];
};
export function Publishing({ page }: { page: string }) {
  const q = useSection<Policy>("permissions");
  return q.data ? (
    <Editor key={q.data.base} snapshot={q.data} page={page} />
  ) : (
    <Status error={q.error} />
  );
}
function Editor({ snapshot: s, page }: { snapshot: Policy; page: string }) {
  const [rules, set] = useState<Rules>(structuredClone(s.draft?.rules ?? s.rules));
  const [reason, explain] = useState(""),
    [decision, choose] = useState("");
  const [review, show] = useState(page.endsWith("drafts"));
  const mutation = useChange();
  const affected = s.exceptions.filter(
    (x) => x.delegated && !rules.delegation.includes(x.permission),
  );
  const changes = catalog.flatMap((p) =>
    [...CONFIGURABLE_ROLES, "delegation"].flatMap((r) => {
      const before =
        (r === "delegation" ? s.rules.delegation : s.rules.roles[r])?.includes(p.key) ?? false;
      const after =
        (r === "delegation" ? rules.delegation : rules.roles[r])?.includes(p.key) ?? false;
      return before === after ? [] : [{ role: r, permission: p.label, before, after }];
    }),
  );
  const dirty = JSON.stringify(rules) !== JSON.stringify(s.draft?.rules);
  const base = s.draft?.base ?? s.base;
  useEffect(() => {
    if (!dirty || !changes.length) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, changes.length]);
  const impact = useSection(
    decision === "retain" ? "impact" : "impact_revoke",
    undefined,
    review && !dirty,
  );
  if (page.endsWith("versions"))
    return (
      <section className="box">
        <Grid
          rows={s.versions}
          columns={["id", "created", "reason", "actor"]}
          actions={(v) => (
            <button
              disabled={mutation.isPending}
              onClick={() => {
                if (confirm("Replace your draft with version " + v.id + " for review?"))
                  mutation.mutate(["draft", { base: s.base, value: v.rules }], {
                    onSuccess: () => location.assign("/admin/access/drafts"),
                  });
              }}
            >
              Restore as draft
            </button>
          )}
        />
      </section>
    );
  return (
    <section className="box">
      <div className="tools">
        <strong>Global policy · v{s.base}</strong>
        <button onClick={() => show(false)}>Edit</button>
        <button onClick={() => show(true)}>Review ({changes.length})</button>
        <button
          className="primary ml-auto"
          disabled={mutation.isPending || !dirty || base !== s.base}
          onClick={() =>
            mutation.mutate(["draft", { base, value: rules }], { onSuccess: () => show(true) })
          }
        >
          Save draft
        </button>
      </div>
      {base !== s.base && (
        <p className="notice">
          A new version was published. Restore the latest version from version history before
          editing.
        </p>
      )}
      {!review ? (
        <>
          <p>
            Changes apply across all shops after publishing. Delegation allows authorized shop
            administrators to set exceptions.
          </p>
          <div className="scroll" tabIndex={0} role="region" aria-label="Permission matrix">
            <table>
              <thead>
                <tr>
                  <th>Permission</th>
                  {CONFIGURABLE_ROLES.map((r) => (
                    <th key={r}>{ROLE_LABELS[r]}</th>
                  ))}
                  <th>Delegation</th>
                </tr>
              </thead>
              <tbody>
                {catalog.map((p) => (
                  <tr key={p.key}>
                    <td title={p.description}>{p.label}</td>
                    {[...CONFIGURABLE_ROLES, "delegation"].map((r) => {
                      const checked =
                        (r === "delegation" ? rules.delegation : rules.roles[r])?.includes(p.key) ??
                        false;
                      return (
                        <td key={r}>
                          <input
                            type="checkbox"
                            aria-label={r + " " + p.label}
                            checked={checked}
                            onChange={() => {
                              const copy = structuredClone(rules);
                              const list =
                                r === "delegation" ? copy.delegation : (copy.roles[r] ??= []);
                              if (checked) list.splice(list.indexOf(p.key), 1);
                              else list.push(p.key);
                              set(copy);
                            }}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          <h2>Review changes</h2>
          <Grid rows={changes} columns={["role", "permission", "before", "after"]} />
          {!!affected.length && (
            <>
              <h2>Delegation ending</h2>
              <Grid
                rows={affected}
                columns={["shop_id", "subject", "role", "permission", "enabled"]}
              />
              <select
                aria-label="Existing overrides"
                value={decision}
                onChange={(e) => choose(e.target.value)}
              >
                <option value="">Choose how to handle exceptions</option>
                <option value="retain">Retain all</option>
                <option value="revoke">Revoke all</option>
              </select>
            </>
          )}
          {dirty ? (
            <p>Save a draft to preview affected users.</p>
          ) : (
            <>
              <h2>Access impact</h2>
              {impact.data ? (
                <Grid
                  rows={impact.data}
                  columns={["shop", "email", "role", "permission", "before", "after"]}
                />
              ) : (
                <Status error={impact.error} />
              )}
            </>
          )}
          <div className="tools">
            <input
              placeholder="Reason for publishing"
              value={reason}
              onChange={(e) => explain(e.target.value)}
            />
            <button
              className="primary"
              disabled={
                !impact.data ||
                !changes.length ||
                dirty ||
                base !== s.base ||
                reason.trim().length < 3 ||
                mutation.isPending ||
                (!!affected.length && !decision)
              }
              onClick={() =>
                mutation.mutate(
                  [
                    "publish",
                    {
                      value: rules,
                      reason,
                      enabled: decision === "retain",
                      reviewed: affected,
                      impact: impact.data,
                    },
                  ],
                  { onSuccess: () => location.assign("/admin/access/versions") },
                )
              }
            >
              Publish changes
            </button>
          </div>
        </>
      )}
    </section>
  );
}
