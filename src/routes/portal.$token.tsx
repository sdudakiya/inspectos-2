import { LoadingRows } from "@/components/ui/skeleton";
import {
  CustomerConversation,
  ReplacementLink,
  CustomerBillingAndCollection,
} from "@/components/portal/CustomerConversation";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { hasCollectedVehicle } from "@/lib/portal";
import { isPortalTokenValid } from "@/lib/portal-token";
import { authorizePortal, getPortal } from "@/api/portal.functions";
import { CustomerServicePage } from "@/components/portal/CustomerServicePage";
import { ThemeSwitcher } from "@/components/ui/ThemeSwitcher";
import { ClipboardCheck, MessageSquare, Receipt, ShieldX } from "lucide-react";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/portal/$token")({
  loader: ({ params }) =>
    isPortalTokenValid(params.token)
      ? getPortal({ data: { token: params.token } })
      : { ok: false as const, message: "This link is not valid or has expired." },
  head: () => ({
    meta: [
      { title: "Your vehicle service record — ClaritAuto" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
      {
        name: "description",
        content: "Review your inspection, authorize work, and follow your vehicle's progress.",
      },
    ],
  }),
  pendingMs: 0,
  pendingMinMs: 0,
  pendingComponent: () => (
    <main className="mx-auto max-w-3xl p-5">
      <LoadingRows label="Loading service record" count={1} variant="vehicle" />
      <LoadingRows label="Loading inspection" count={4} variant="row" />
    </main>
  ),
  component: Portal,
});

type PortalTab = "inspection" | "billing" | "chat";

function Portal() {
  const initialData = Route.useLoaderData();
  const { token } = Route.useParams();
  const [activeTab, setActiveTab] = useState<PortalTab>("inspection");

  const query = useQuery({
    queryKey: ["portal", token],
    queryFn: async () => {
      const result = await getPortal({ data: { token } });
      if (!result.ok && /temporarily|Too many/.test(result.message))
        throw new Error(result.message);
      return result;
    },
    initialData,
    enabled: isPortalTokenValid(token),
    refetchInterval: 60_000,
    staleTime: 30_000,
    retry: false,
  });

  const data = query.data;

  if (!data?.ok) {
    return (
      <div className="flex min-h-stable-screen items-center justify-center p-4 bg-background safe-top safe-bottom">
        <div className="w-full max-w-md rounded-2xl border border-destructive/40 glass p-6 text-center shadow-glass animate-slide-up">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-destructive/15 text-destructive">
            <ShieldX className="h-6 w-6" />
          </div>
          <h1 className="font-display text-2xl font-bold text-foreground">Link Unavailable</h1>
          <p className="mt-2 text-xs text-muted-foreground leading-relaxed">
            {data?.message ??
              "Could not load this vehicle service record. The link may have expired or been replaced."}
          </p>
          <ReplacementLink token={token} />
        </div>
      </div>
    );
  }

  return (
    <div className="driver-portal min-h-stable-screen bg-background text-foreground flex flex-col safe-top">
      {/* ── Fixed / Sticky App Header ── */}
      <header className="sticky top-0 z-30 shrink-0 border-b border-border/60 bg-sidebar/90 backdrop-blur-xl">
        <div className="mx-auto max-w-3xl px-4 py-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="grid h-8 w-8 place-items-center rounded-lg bg-primary font-display text-sm font-bold text-primary-foreground shadow-glow-primary">
              C
            </div>
            <div className="leading-tight">
              <span className="font-display text-base font-bold">{data.shop.name}</span>
              <span className="block text-[11px] text-muted-foreground">
                Digital Service Portal
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <ThemeSwitcher className="size-11 rounded-lg border-0 bg-accent/60 p-0 text-muted-foreground hover:text-foreground" />
            <div className="rounded-full bg-accent px-2.5 py-0.5 font-mono text-xs font-semibold text-muted-foreground">
              RO #{data.roNumber}
            </div>
          </div>
        </div>

        {/* ── Segmented Navigation Tabs ── */}
        <div className="mx-auto max-w-3xl px-4 pb-2">
          <div className="flex rounded-xl bg-card/60 p-1 border border-border/50">
            <button
              aria-pressed={activeTab === "inspection"}
              onClick={() => setActiveTab("inspection")}
              className={cn(
                "flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-all",
                activeTab === "inspection"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <ClipboardCheck className="hidden size-4 sm:block" />
              Inspection
            </button>

            <button
              aria-pressed={activeTab === "billing"}
              onClick={() => setActiveTab("billing")}
              className={cn(
                "flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-all",
                activeTab === "billing"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Receipt className="hidden size-4 sm:block" />
              Invoice & Pickup
            </button>

            <button
              aria-pressed={activeTab === "chat"}
              onClick={() => setActiveTab("chat")}
              className={cn(
                "flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-all",
                activeTab === "chat"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <MessageSquare className="hidden size-4 sm:block" />
              Chat
            </button>
          </div>
        </div>
      </header>

      {/* ── Tabbed View Content ── */}
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pt-4 pb-12 safe-bottom">
        <div hidden={activeTab !== "inspection"}>
          <CustomerServicePage
            key={token}
            data={data}
            refreshing={query.isFetching}
            refreshError={query.isError}
            onRefresh={() => void query.refetch()}
            onAuthorize={(input) => authorizePortal({ data: { token, ...input } })}
          />
        </div>

        <div key={"billing-" + token} hidden={activeTab !== "billing"}>
          <CustomerBillingAndCollection
            active={activeTab === "billing"}
            workshop={data.shop.name}
            vehicle={data.vehicle}
            orderNumber={String(data.roNumber)}
            token={token}
            complete={data.isComplete || hasCollectedVehicle(data)}
            currency={data.shop.currency}
            locale={data.shop.locale}
            timezone={data.shop.timezone}
          />
        </div>
        <div key={"chat-" + token} hidden={activeTab !== "chat"}>
          <CustomerConversation
            active={activeTab === "chat"}
            token={token}
            complete={data.isComplete || hasCollectedVehicle(data)}
          />
        </div>
      </main>
    </div>
  );
}
