import { LoadingRows } from "@/components/ui/skeleton";
import { RuntimeGate } from "@/components/admin/Runtime";
import { createFileRoute } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth-context";
import { useChange } from "@/lib/admin";
export const Route = createFileRoute("/invite/$inviteId")({
  ssr: false,
  component: () => (
    <RuntimeGate>
      <Invite />
    </RuntimeGate>
  ),
});
function Invite() {
  const { inviteId } = Route.useParams();
  const { session, loading } = useAuth();
  const m = useChange();
  if (loading) return <LoadingRows label="Loading invitation" count={1} variant="form" />;
  return (
    <main className="access-page p-6 mx-auto max-w-lg">
      <h1 className="font-semibold text-xl">Shop invitation</h1>
      {session ? (
        <button
          className="mt-6 text-primary"
          disabled={m.isPending}
          onClick={() =>
            m.mutate(["accept", { invite: inviteId }], {
              onSuccess: () => location.replace("/workspaces"),
            })
          }
        >
          Accept as {session.user.email}
        </button>
      ) : (
        <a href={"/?next=" + encodeURIComponent("/invite/" + inviteId)}>
          Sign in with your invited email
        </a>
      )}
    </main>
  );
}
