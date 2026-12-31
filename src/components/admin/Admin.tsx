import { LoadingRows } from "@/components/ui/skeleton";
import { Grid, Status } from "./Grid";
import { useEffect, useState } from "react";
import { useLocation } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  Building2,
  ChevronRight,
  ClipboardList,
  FilePenLine,
  Headphones,
  History,
  LayoutDashboard,
  LogOut,
  PanelLeft,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  Users,
  Waypoints,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useSection, workspaces, type Row } from "@/lib/admin";
import { useRuntime } from "@/lib/admin";
import { Access, Publishing } from "./Access";
import { Analytics, Platform } from "./Platform";
import { Directory } from "./Directory";
import "./admin.css";

const sections = [
  [
    "Workspace",
    [
      ["", "Overview", LayoutDashboard],
      ["analytics", "Analytics", BarChart3],
    ],
  ],
  [
    "Organization",
    [
      ["organizations", "Organizations", Building2],
      ["shops", "Shops & branches", Store],
      ["users", "Users", Users],
    ],
  ],
  [
    "Access management",
    [
      ["access/roles", "Roles & permissions", ShieldCheck],
      ["access/overrides", "Permission overrides", SlidersHorizontal],
      ["access/explorer", "Access explorer", Waypoints],
      ["access/drafts", "Drafts & publishing", FilePenLine],
      ["access/versions", "Version history", History],
    ],
  ],
  [
    "Monitoring",
    [
      ["audit", "Audit logs", ClipboardList],
      ["support", "Support sessions", Headphones],
    ],
  ],
  ["System", [["settings", "Platform settings", Settings2]]],
] as const;
export function Admin() {
  const { session, loading, me, signOut } = useAuth();
  const runtime = useRuntime();
  const path = useLocation({ select: (l) => l.pathname })
    .replace(/^\/admin\/?/, "")
    .replace(/\/$/, "");
  const [small, toggle] = useState(false);
  const [search, setSearch] = useState("");
  const check = useQuery({ queryKey: ["workspaces"], queryFn: workspaces, enabled: !!session });
  useEffect(() => {
    if (!loading && !session)
      window.location.replace("/?next=" + encodeURIComponent(location.pathname + location.search));
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        document.getElementById("admin-search")?.focus();
      }
      if (e.key === "Escape") setSearch("");
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [session, loading]);
  if (loading || check.isPending)
    return <LoadingRows label="Loading administration" count={4} variant="row" />;
  if (!check.data?.manager)
    return (
      <main className="p-8">
        <h1>Administration unavailable</h1>
        <a href="/workspaces">Return to workspaces</a>
      </main>
    );
  const page = sections.flatMap(([, items]) => [...items]).find(([key]) => key === path);
  const params = new URLSearchParams(location.search);
  const shop = params.get("shop") ?? undefined;
  return (
    <div className={"console " + (small ? "compact" : "")}>
      <aside>
        <div className="brand">
          <ShieldCheck size={24} />
          <span>
            {String(runtime.data?.settings?.General?.brand ?? "ShopOS")} <small>ADMIN</small>
          </span>
        </div>
        <nav>
          {sections.map(([group, items]) => (
            <section key={group}>
              <h3>{group}</h3>
              {items.map(([key, label, Icon]) => (
                <a
                  title={label}
                  aria-current={key === path ? "page" : undefined}
                  key={key}
                  href={"/admin" + (key ? "/" + key : "")}
                >
                  <Icon size={16} />
                  <span>{label}</span>
                </a>
              ))}
            </section>
          ))}
        </nav>
        <a href="/workspaces" title="Switch workspace">
          <ArrowLeftRight size={16} />
          <span>Switch workspace</span>
        </a>
        <a
          href="/"
          onClick={async (e) => {
            e.preventDefault();
            await signOut();
            location.replace("/");
          }}
          title="Sign out"
        >
          <LogOut size={16} />
          <span>Sign out</span>
        </a>
      </aside>
      <div className="console-body">
        <header>
          <button aria-label="Toggle sidebar" onClick={() => toggle(!small)}>
            <PanelLeft size={17} />
          </button>
          <div className="lookup">
            <Search size={16} />
            <input
              id="admin-search"
              placeholder="Search shops, users, pages…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <kbd>⌘ K</kbd>
            {search.trim() && (
              <div className="results">
                {sections
                  .flatMap(([, items]) => [...items])
                  .filter(([, label]) => label.toLowerCase().includes(search.toLowerCase()))
                  .map(([key, label]) => (
                    <a key={key} href={"/admin/" + key}>
                      {label}
                    </a>
                  ))}
                <Lookup term={search} />
              </div>
            )}
          </div>
          <span className="identity">{me?.email}</span>
        </header>
        <main key={path}>
          <div className="crumb">
            Administration <ChevronRight size={14} /> {page?.[1] ?? "Unknown page"}
          </div>
          <h1>{page?.[1] ?? "Page not found"}</h1>
          {!path ? (
            <Overview />
          ) : path === "settings" ? (
            <Platform />
          ) : path === "analytics" ? (
            <Analytics />
          ) : path === "access/overrides" || path === "access/explorer" ? (
            <Access initial={shop} inspect={path === "access/explorer"} />
          ) : path.startsWith("access/") ? (
            <Publishing page={path} />
          ) : page ? (
            <Directory section={path} />
          ) : (
            <a href="/admin">Return to Overview</a>
          )}
        </main>
      </div>
    </div>
  );
}
function Lookup({ term }: { term: string }) {
  const shops = useSection("shops"),
    users = useSection("users");
  return (
    <>
      {[shops, users].map((q, i) =>
        q.data
          ?.filter((r) =>
            [r.name, r.email, r.organization].join(" ").toLowerCase().includes(term.toLowerCase()),
          )
          .slice(0, 5)
          .map((r) => (
            <a href={"/admin/" + (i ? "users" : "shops") + "?id=" + r.id} key={String(r.id)}>
              {String(r.email || r.name)}
            </a>
          )),
      )}
    </>
  );
}
function Overview() {
  const q = useSection<Row>("overview"),
    audit = useSection("audit");
  const cards = [
    ["organizations", "Organizations", "organizations"],
    ["shops", "Shops", "shops"],
    ["users", "Active accounts", "users"],
    ["sessions", "Live support", "support"],
  ];
  if (!q.data) return <Status error={q.error} />;
  return (
    <>
      <div className="metrics">
        {cards.map(([key, label, to]) => (
          <a key={key} href={"/admin/" + to}>
            {label}
            <strong>{String(q.data[key!])}</strong>
          </a>
        ))}
      </div>
      <div className="columns">
        <section className="box">
          <h2>Requires attention</h2>
          {[
            ["drafts", "Permission drafts", "access/drafts"],
            ["sessions", "Active support sessions", "support"],
            ["invitations", "Pending invitations", "users"],
          ].map(([key, label, to]) => (
            <a className="line" key={key} href={"/admin/" + to}>
              <b>{String(q.data[key!])}</b>
              {label}
              <ChevronRight size={15} />
            </a>
          ))}
        </section>
        <section className="box">
          <h2>Quick actions</h2>
          <a className="line" href="/admin/organizations?new=1">
            Create organization
          </a>
          <a className="line" href="/admin/users?new=1">
            Invite a user
          </a>
          <a className="line" href="/admin/access/explorer">
            Inspect access
          </a>
        </section>
      </div>
      <section className="box">
        <h2>
          <Activity size={17} /> Recent activity
        </h2>
        {audit.data ? (
          <Grid rows={audit.data.slice(0, 8)} columns={["action", "email", "name", "recorded"]} />
        ) : (
          <Status error={audit.error} />
        )}
        <a href="/admin/audit">View audit logs →</a>
      </section>
    </>
  );
}
