import { RuntimeGate } from "@/components/admin/Runtime";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { workspaces } from "@/lib/admin";
import { ROLE_LABELS } from "@/lib/permissions";
export const Route = createFileRoute("/workspaces")({
  ssr: false,
  component: () => (
    <RuntimeGate>
      <Workspaces />
    </RuntimeGate>
  ),
});
function Workspaces() {
  const { session, loading, signOut } = useAuth();
  const q = useQuery({ queryKey: ["workspaces"], queryFn: workspaces, enabled: !!session });
  return (
    <main className="max-w-xl mx-auto p-8 space-y-4">
      <h1 className="text-2xl font-semibold">Choose a workspace</h1>
      {loading ? (
        "Loading…"
      ) : !session ? (
        <a href="/">Sign in</a>
      ) : q.isError ? (
        <button onClick={() => q.refetch()}>Retry loading workspaces</button>
      ) : q.isPending ? (
        "Loading…"
      ) : (
        <>
          {q.data.manager && (
            <a className="block text-primary" href="/admin">
              Administration
            </a>
          )}
          {!q.data.shops.length && <p>No active shop memberships. Contact your administrator.</p>}
          {q.data.shops.map((w) => (
            <a
              key={w.id}
              className="block border p-4 rounded-xl hover:bg-accent"
              href={"/app/" + w.id + "/board"}
            >
              <span className="float-right text-muted-foreground">
                {ROLE_LABELS[w.role] ?? "Application manager"}
              </span>
              <strong>{w.name}</strong>
              <div>{w.organization}</div>
            </a>
          ))}
          <button onClick={() => signOut()}>Sign out</button>
        </>
      )}
    </main>
  );
}
