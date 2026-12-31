import { LoadingRows } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { localInput, operationsQuery } from "@/lib/operations";
import type { BoardOrder } from "@/lib/shop-data";
import { ActionButton, Field, Panel, inputClass } from "./ActionForm";
export function CoordinationPanel({ order }: { order: BoardOrder }) {
  const { me, can } = useAuth();
  const canReadComms = can("messages.view") || can("messages.send");
  const followups = useQuery(
    operationsQuery("followups", canReadComms ? me?.shop?.id : undefined, order.id!),
  );
  const conversation = useQuery(
    operationsQuery("service_conversations", canReadComms ? me?.shop?.id : undefined, order.id!),
  );
  const customer = useQuery({
    queryKey: ["operations", "customer-email", order.customer_id, me?.shop?.id],
    enabled: can("ro.create") && !!me?.shop?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("customers")
        .select("email")
        .eq("id", order.customer_id!)
        .eq("shop_id", me!.shop!.id)
        .single();
      if (error) throw error;
      return data;
    },
  });
  const [customerEmail, setCustomerEmail] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState("general");
  const [due, setDue] = useState(localInput(new Date(Date.now() + 86400000)));
  return (
    <div className="space-y-6">
      {can("ro.create") && (
        <Panel
          title="Customer account email"
          description="Use the customer's own email. After verification, their account can view service history across matching customer records."
        >
          {customer.isError ? (
            <p role="alert">
              Could not load customer details.{" "}
              <button onClick={() => void customer.refetch()}>Retry</button>
            </p>
          ) : (
            <>
              <Field label="Customer email">
                <input
                  className={inputClass}
                  type="email"
                  value={customerEmail ?? customer.data?.email ?? ""}
                  maxLength={255}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                />
              </Field>
              <ActionButton
                action="customer_email"
                orderId={order.id}
                data={{
                  email: customerEmail ?? customer.data?.email ?? "",
                  expectedEmail: customer.data?.email ?? null,
                }}
                disabled={
                  customer.isPending ||
                  customerEmail === null ||
                  (!!customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail))
                }
                onDone={() => setCustomerEmail(null)}
              >
                Save customer email
              </ActionButton>
            </>
          )}
        </Panel>
      )}

      {canReadComms && (
        <>
          <Panel
            title="Customer conversation"
            description="Replies appear on the customer service page. Use Messages to send a WhatsApp notification when needed."
          >
            {conversation.isError && (
              <p role="alert">
                Conversation could not be loaded.{" "}
                <button onClick={() => void conversation.refetch()}>Retry</button>
              </p>
            )}
            {conversation.isPending && (
              <LoadingRows label="Loading conversation" count={2} variant="row" />
            )}
            {conversation.isSuccess && !conversation.data?.length && (
              <p className="text-sm text-muted-foreground">
                No questions or replies yet. Check back after the customer opens the service page.
              </p>
            )}
            {conversation.data
              ?.sort((a, b) => a.created_at.localeCompare(b.created_at))
              .map((m) => (
                <article key={m.id} className="border-l-2 pl-3">
                  <p className="text-xs text-muted-foreground">
                    {m.direction === "shop"
                      ? "Shop"
                      : m.direction === "feedback"
                        ? `Customer feedback · ${m.rating}/5`
                        : "Customer"}{" "}
                    · {new Date(m.created_at).toLocaleString()}
                  </p>
                  <p className="whitespace-pre-wrap text-sm">{m.body}</p>
                </article>
              ))}
            {can("messages.send") && (
              <>
                <Field label="Reply to customer">
                  <textarea
                    className={inputClass}
                    value={body}
                    maxLength={2000}
                    onChange={(e) => setBody(e.target.value)}
                  />
                </Field>
                <ActionButton
                  action="reply"
                  orderId={order.id}
                  data={{ body }}
                  disabled={!body.trim()}
                  onDone={() => setBody("")}
                >
                  Post reply
                </ActionButton>
              </>
            )}
          </Panel>
          <Panel
            title="Follow-ups"
            description="Estimate reminders are created automatically. Schedule maintenance, declined-work follow-up, or a feedback call here. Completing a follow-up records that staff handled it; it does not claim a message was delivered."
          >
            {followups.isError && (
              <p role="alert">
                Follow-ups could not be loaded.{" "}
                <button onClick={() => void followups.refetch()}>Retry</button>
              </p>
            )}
            {followups.isLoading && <LoadingRows label="Loading follow-ups" count={2} />}
            {followups.isSuccess && !followups.data?.length && (
              <p className="text-sm text-muted-foreground">
                No follow-ups scheduled.{" "}
                {can("messages.send")
                  ? "Add a reminder below."
                  : "Ask an advisor to schedule a reminder."}
              </p>
            )}
            {followups.data
              ?.sort((a, b) => a.due_at.localeCompare(b.due_at))
              .map((f) => (
                <article
                  key={f.id}
                  className="flex flex-wrap items-center justify-between gap-3 border-t pt-3"
                >
                  <div>
                    <strong className="text-sm">{f.title}</strong>
                    <p className="text-xs text-muted-foreground">
                      {new Date(f.due_at).toLocaleString()} ·{" "}
                      {f.completed_at
                        ? "Handled"
                        : new Date(f.due_at) < new Date()
                          ? "Overdue"
                          : "Scheduled"}
                    </p>
                    {f.note && <p className="text-sm">{f.note}</p>}
                  </div>
                  {can("messages.send") && !f.completed_at && (
                    <ActionButton action="followup_done" orderId={order.id} data={{ id: f.id }}>
                      Mark handled
                    </ActionButton>
                  )}
                </article>
              ))}
            {can("messages.send") && (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Follow-up">
                    <input
                      className={inputClass}
                      value={title}
                      maxLength={200}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </Field>
                  <Field label="Purpose">
                    <select
                      className={inputClass}
                      value={kind}
                      onChange={(e) => setKind(e.target.value)}
                    >
                      {["general", "approval", "parts", "maintenance", "declined", "feedback"].map(
                        (k) => (
                          <option key={k}>{k}</option>
                        ),
                      )}
                    </select>
                  </Field>
                  <Field label="Due (your local time)">
                    <input
                      className={inputClass}
                      type="datetime-local"
                      value={due}
                      onChange={(e) => setDue(e.target.value)}
                    />
                  </Field>
                </div>
                <ActionButton
                  action="followup"
                  orderId={order.id}
                  data={{ title, kind, dueAt: due ? new Date(due).toISOString() : null }}
                  disabled={!title.trim() || !due}
                  onDone={() => setTitle("")}
                >
                  Schedule follow-up
                </ActionButton>
              </>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
