import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { createServiceLink } from "@/api/shop.functions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/auth-context";
import { parseAppError } from "@/lib/errors";
import { vehicleLabel, type BoardOrder } from "@/lib/shop-data";
import { ServiceTotals } from "./ServiceTotals";
import { WhatsAppLinkButton } from "./WhatsAppLinkButton";

export function ServicePanel({ order }: { order: BoardOrder }) {
  const { can, me } = useAuth();
  const qc = useQueryClient();
  const [url, setUrl] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [kind, setKind] = useState("progress");
  const [busy, setBusy] = useState(false);
  const updates = useQuery({
    queryKey: ["service-updates", order.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("service_updates")
        .select("*")
        .eq("shop_id", order.shop_id!)
        .eq("repair_order_id", order.id!)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-lg border bg-surface p-4">
        <h2 className="text-xl font-bold">Customer service page</h2>
        <p className="text-sm text-muted-foreground">
          Share one page for status, inspection versions, photos and customer decisions. Links last
          90 days; issuing another keeps existing links valid.
        </p>
        {can("dvi.send") && (
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const result = await createServiceLink({ data: { orderId: order.id! } });
                  if (!result.ok) toast.error(parseAppError(result.error).message);
                  else setUrl(result.data.portalUrl);
                } catch {
                  toast.error("Could not create a service link");
                } finally {
                  setBusy(false);
                }
              }}
            >
              Get service link
            </Button>
            <Button
              variant="outline"
              onClick={async () => {
                if (
                  !confirm(
                    "Revoke every existing customer link for this order? You will need to share a new link.",
                  )
                )
                  return;
                const { error } = await supabase.rpc("revoke_service_links", {
                  p_order: order.id!,
                });
                if (error) toast.error(parseAppError(error).message);
                else {
                  setUrl(null);
                  toast.success("Existing links revoked");
                }
              }}
            >
              Revoke existing links
            </Button>
          </div>
        )}
        {url && (
          <>
            <div className="flex items-center gap-2">
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className="min-w-0 flex-1 truncate font-mono text-sm text-primary"
              >
                {url}
              </a>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  navigator.clipboard
                    .writeText(url)
                    .then(() => toast.success("Link copied"))
                    .catch(() => toast.error("Copy failed. Select the link and copy it manually."))
                }
              >
                Copy
              </Button>
            </div>
            {can("messages.send") && (
              <WhatsAppLinkButton
                order={order}
                template="dvi_ready"
                portalUrl={url}
                vars={{
                  customer_name: order.customer_first_name ?? "",
                  shop_name: me?.shop?.name ?? "",
                  vehicle: vehicleLabel(order),
                }}
              />
            )}
          </>
        )}
      </section>
      {can("ro.transition") && (
        <section className="space-y-3 rounded-lg border p-4">
          <h2 className="text-xl font-bold">Post a customer update</h2>
          <p className="text-sm text-muted-foreground">
            Visible to the customer on their service page. Use this for progress, delays, completed
            work or handover details.
          </p>
          <label className="block text-sm">
            Update type
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value)}
              className="ml-2 rounded border bg-background p-2"
            >
              {["progress", "delay", "completed", "handover"].map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <Textarea
            aria-label="Customer update"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={2000}
            placeholder="Explain what the customer needs to know…"
          />
          <Button
            disabled={busy || !message.trim()}
            onClick={async () => {
              setBusy(true);
              const { error } = await supabase.rpc("post_service_update", {
                p_order: order.id!,
                p_message: message.trim(),
                p_kind: kind,
              });
              setBusy(false);
              if (error) toast.error(parseAppError(error).message);
              else {
                setMessage("");
                qc.invalidateQueries({ queryKey: ["service-updates", order.id] });
                toast.success("Update posted to the customer page");
              }
            }}
          >
            Post update
          </Button>
        </section>
      )}
      <ServiceTotals order={order} />
      {updates.isError && (
        <p role="alert">
          Updates could not be loaded.{" "}
          <button onClick={() => updates.refetch()} className="text-primary">
            Retry
          </button>
        </p>
      )}
      <ol className="space-y-3">
        {updates.data?.map((update) => (
          <li key={update.id} className="rounded border p-3">
            <p className="text-xs text-muted-foreground">
              {new Date(update.created_at).toLocaleString()} · {update.kind}
            </p>
            <p className="whitespace-pre-wrap">{update.message}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}
