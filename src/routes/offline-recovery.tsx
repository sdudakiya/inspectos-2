import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Brand } from "@/components/Brand";
import { useAuth } from "@/lib/auth-context";
import { pendingForUser, type OfflineJob } from "@/lib/offline-inspections";
import { readOfflineBoardSnapshot, type OfflineBoardSnapshot } from "@/lib/offline-board";
import { subscribeOutbox } from "@/lib/outbox-events";
import { scopeOf } from "@/lib/workspace";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/offline-recovery")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Offline recovery — ClaritAuto" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  validateSearch: (search: Record<string, unknown>) => ({
    offline:
      search.offline === "1" || search.offline === 1 || search.offline === true ? true : undefined,
    returnTo:
      typeof search.returnTo === "string" &&
      search.returnTo.startsWith("/") &&
      !search.returnTo.startsWith("//")
        ? search.returnTo
        : undefined,
  }),
  component: OfflineRecovery,
});

function OfflineRecovery() {
  const { session } = useAuth();
  const { returnTo: requestedReturnTo } = Route.useSearch();
  const returnTo = requestedReturnTo ?? "/";
  const userId = session?.user.id;
  return (
    <RecoveryView key={JSON.stringify([userId, returnTo])} userId={userId} returnTo={returnTo} />
  );
}

function RecoveryView({ userId, returnTo }: { userId?: string; returnTo: string }) {
  const [online, setOnline] = useState(false);
  const [jobs, setJobs] = useState<OfflineJob[]>([]);
  const [readError, setReadError] = useState(false);
  const [board, setBoard] = useState<OfflineBoardSnapshot | null>(null);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  useEffect(() => {
    if (!userId) return;
    let generation = 0;
    const refresh = () => {
      const read = ++generation;
      void pendingForUser(userId)
        .then((items) => {
          if (read !== generation) return;
          setJobs(items);
          setReadError(false);
        })
        .catch(() => {
          if (read === generation) setReadError(true);
        });
    };
    const unsubscribe = subscribeOutbox(refresh);
    refresh();
    return () => {
      generation++;
      unsubscribe();
    };
  }, [userId]);

  useEffect(() => {
    let active = true;
    let target: URL | null = null;
    try {
      target = new URL(returnTo, window.location.origin);
    } catch {
      target = null;
    }
    const shopId =
      target?.origin === window.location.origin ? scopeOf(target.pathname)?.shop : undefined;
    const supportVisit =
      target?.origin === window.location.origin ? scopeOf(target.pathname)?.visit : undefined;
    if (userId && shopId && !supportVisit) {
      void readOfflineBoardSnapshot(userId, shopId)
        .then((snapshot) => {
          if (active) setBoard(snapshot);
        })
        .catch(() => {
          if (active) setBoard(null);
        });
    }
    return () => {
      active = false;
    };
  }, [userId, returnTo]);

  return (
    <main className="mx-auto min-h-stable-screen max-w-xl space-y-6 px-5 pt-[calc(28px+env(safe-area-inset-top))] pb-10">
      <Brand />
      <section aria-labelledby="offline-title" className="ticket space-y-4">
        <p className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          {online ? "Network available" : "Offline mode"}
        </p>
        <h1 id="offline-title" className="text-3xl font-bold tracking-tight">
          {online ? "Retry your workshop page" : "Your app is available offline"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {online
            ? "Reconnect the original page to verify your shop access and sync saved work."
            : "The app could not reach the workshop service. Locally saved work stays on this device until the same account reconnects and the server verifies it."}
        </p>
        {readError ? (
          <p role="alert" className="text-sm text-destructive">
            Saved work could not be read from this device. Keep this browser profile intact and
            retry when connected.
          </p>
        ) : userId ? (
          <div className="space-y-2" aria-live="polite">
            <h2 className="font-semibold">Saved on this device</h2>
            {jobs.length ? (
              <ul className="space-y-2">
                {jobs.map((job) => (
                  <li key={job.id} className="rounded-lg border p-3 text-sm">
                    <strong>{job.title}</strong>
                    <span className="ml-2 text-muted-foreground">{job.kind}</span>
                    {job.error && <p className="mt-1 text-destructive">{job.error}</p>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                No queued items were found for this account.
              </p>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Reconnect and sign in to review work saved by your account.
          </p>
        )}
        {board && (
          <section aria-labelledby="offline-board-title" className="space-y-3 border-t pt-4">
            <div>
              <h2 id="offline-board-title" className="font-semibold">
                Recent repair orders from {board.shopName}
              </h2>
              <p className="text-xs text-muted-foreground">
                Read-only snapshot saved {new Date(board.fetchedAt).toLocaleString()}. It may be up
                to 24 hours old.
              </p>
            </div>
            {board.orders.length ? (
              <ul className="space-y-2">
                {board.orders.map((order) => (
                  <li key={order.id} className="rounded-lg border p-3 text-sm">
                    <div className="flex flex-wrap justify-between gap-2">
                      <strong>{order.roNumber}</strong>
                      <span className="text-muted-foreground">{order.status}</span>
                    </div>
                    <p>{order.customerName}</p>
                    <p className="text-muted-foreground">{order.vehicle}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                No repair orders were in this snapshot.
              </p>
            )}
          </section>
        )}
        <Button
          disabled={!online}
          onClick={() => {
            const target = new URL(returnTo, window.location.origin);
            window.location.assign(target.origin === window.location.origin ? target.href : "/");
          }}
        >
          {online ? "Retry workshop page" : "Waiting for connection"}
        </Button>
      </section>
    </main>
  );
}
