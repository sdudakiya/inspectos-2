import { LoadingRows } from "@/components/ui/skeleton";
import { useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CheckCheck, Clock, ExternalLink, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { OptimisticSwitch } from "@/components/ui/OptimisticSwitch";
import { useRuntime } from "@/lib/admin";
import { useAuth } from "@/lib/auth-context";
import { formatPhone } from "@/lib/phone";
import { renderPreview, TEMPLATES, type TemplateKey } from "@/lib/whatsapp-templates";
import { isWhatsAppLinkOpening } from "@/lib/whatsapp-links";
import { WhatsAppLinkButton } from "@/components/ro/WhatsAppLinkButton";
import {
  ACTIVITY_PAGE_SIZE,
  fetchMessagesPage,
  vehicleLabel,
  type BoardOrder,
} from "@/lib/shop-data";

const UPDATE_TYPES = ["status_update", "checked_in", "vehicle_ready"] as const;

const STATUS_ICON = {
  queued: Clock,
  sent: Check,
  delivered: CheckCheck,
  read: CheckCheck,
  failed: X,
  simulated: Clock,
} as const;

export function MessagesPanel({ order }: { order: BoardOrder }) {
  const { can, me } = useAuth();
  const features = useRuntime().data?.features;
  const qc = useQueryClient();
  const messagesResult = useInfiniteQuery({
    queryKey: ["messages", order.customer_id],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => fetchMessagesPage(order.customer_id!, pageParam),
    getNextPageParam: (lastPage, pages) =>
      lastPage.length === ACTIVITY_PAGE_SIZE ? pages.length : undefined,
    enabled: can("messages.view"),
  });
  const messages = messagesResult.data?.pages.flat() ?? [];
  const [update, setUpdate] = useState("");
  const [template, setTemplate] = useState<TemplateKey>("status_update");

  const templateField = {
    id: "whatsapp-template",
    value: template,
    onChange(event: React.ChangeEvent<HTMLSelectElement>) {
      const selected = UPDATE_TYPES.find((key) => key === event.currentTarget.value);
      if (selected) setTemplate(selected);
    },
    children: UPDATE_TYPES.map((key) => (
      <option key={key} value={key}>
        {TEMPLATES[key].label}
      </option>
    )),
  };

  const vars = {
    customer_name: order.customer_first_name ?? "",
    shop_name: me?.shop?.name ?? "",
    vehicle: vehicleLabel(order),
    update: update.trim(),
    shop_phone: me?.shop?.phone_number || "the shop",
  };
  const preview = renderPreview(template, vars);

  const [savingConsent, setSavingConsent] = useState(false);
  async function toggleConsent(v: boolean) {
    setSavingConsent(true);
    try {
      const { error } = await supabase.rpc("set_whatsapp_consent", {
        p_customer: order.customer_id!,
        p_opt_in: v,
        p_source: "verbal",
      });
      if (error) throw error;
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["order", order.id] }),
        qc.invalidateQueries({ queryKey: ["board"] }),
      ]);
    } finally {
      setSavingConsent(false);
    }
  }

  if (!can("messages.view"))
    return (
      <p className="text-sm text-muted-foreground">You don't have access to customer messages.</p>
    );
  if (messagesResult.isError && !messagesResult.data) {
    return (
      <div
        role="alert"
        className="flex items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm"
      >
        <span>Could not load message history.</span>
        <Button size="sm" variant="secondary" onClick={() => void messagesResult.refetch()}>
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 justify-between rounded-lg border bg-surface p-4">
        <div>
          <div className="font-medium">WhatsApp updates</div>
          <div className="text-xs text-muted-foreground">
            {formatPhone(order.customer_phone)} ·{" "}
            {savingConsent
              ? "Saving consent…"
              : order.whatsapp_opt_in
                ? "opted in"
                : "not opted in"}
          </div>
        </div>
        <OptimisticSwitch
          checked={!!order.whatsapp_opt_in}
          disabled={!can("customers.consent")}
          save={toggleConsent}
          label="WhatsApp consent"
        />
      </div>

      {features?.messaging !== false && can("messages.send") && (
        <div className="space-y-2 rounded-lg border p-4">
          <label htmlFor="whatsapp-template" className="label-caps">
            Customer update
          </label>
          <select
            {...templateField}
            className="h-9 w-full rounded-md border bg-background px-3 text-sm"
          />
          {template === "status_update" && (
            <Input
              aria-label="Status update"
              maxLength={300}
              placeholder="e.g. brakes are done, starting the alignment now"
              value={update}
              onChange={(e) => setUpdate(e.target.value)}
            />
          )}
          <p className="rounded bg-muted p-3 text-sm text-muted-foreground">{preview}</p>
          <WhatsAppLinkButton
            order={order}
            template={template}
            vars={vars}
            disabled={savingConsent || (template === "status_update" && !update.trim())}
          />
        </div>
      )}

      <div className="space-y-2">
        {messages.map((m) => {
          const opened = isWhatsAppLinkOpening(m.template_vars);
          const Icon = opened
            ? ExternalLink
            : (STATUS_ICON[m.delivery_status as keyof typeof STATUS_ICON] ?? Clock);
          return (
            <div key={m.id} className="rounded-md border bg-card p-3">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="label-caps">{m.template_key.replace("_", " ")}</span>
                <span className="inline-flex items-center gap-1">
                  <Icon
                    className={
                      m.delivery_status === "failed"
                        ? "h-3.5 w-3.5 text-destructive"
                        : m.delivery_status === "read"
                          ? "h-3.5 w-3.5 text-info"
                          : "h-3.5 w-3.5"
                    }
                  />
                  {opened ? "Opened in WhatsApp" : m.delivery_status} ·{" "}
                  {new Date(m.created_at).toLocaleString()}
                </span>
              </div>
              <p className="mt-1 text-sm">{m.body}</p>
              {opened && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Sending and delivery are not tracked.
                </p>
              )}
            </div>
          );
        })}
        {messagesResult.isLoading && (
          <LoadingRows label="Loading messages" count={2} variant="row" />
        )}
        {messagesResult.isSuccess && !messages.length && (
          <p className="text-sm text-muted-foreground">
            No messages yet. Ask the service advisor to send the first update.
          </p>
        )}
        {messagesResult.isFetchNextPageError && (
          <p role="alert" className="text-sm text-destructive">
            Could not load older messages.
          </p>
        )}
        {messagesResult.hasNextPage && (
          <Button
            size="sm"
            variant="secondary"
            disabled={messagesResult.isFetchingNextPage}
            onClick={() => void messagesResult.fetchNextPage()}
          >
            {messagesResult.isFetchingNextPage
              ? "Loading…"
              : messagesResult.isFetchNextPageError
                ? "Retry loading older messages"
                : "Load older messages"}
          </Button>
        )}
      </div>
    </div>
  );
}
