import { LoadingRows } from "@/components/ui/skeleton";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { customerOperation } from "@/api/customer-workflows.functions";
import { Button } from "@/components/ui/button";
import { Calendar, Clock, MessageSquare, Printer, Send, Star } from "lucide-react";
import { cn } from "@/lib/utils";

type Message = {
  id: string;
  body: string;
  direction: string;
  rating: number | null;
  createdAt: string;
};

export function CustomerConversation({
  token,
  complete,
  active = true,
}: {
  token: string;
  complete: boolean;
  active?: boolean;
}) {
  const qc = useQueryClient();
  const [body, setBody] = useState("");
  const [rating, setRating] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const messages = useQuery({
    queryKey: ["customer-conversation", token],
    enabled: active,
    refetchInterval: 60000,
    retry: false,
    queryFn: async () => {
      const result = await customerOperation({ data: { action: "conversation", token } });
      if (!result.ok) throw new Error(result.message);
      return result.data as Message[];
    },
  });

  async function send() {
    if (!body.trim()) return;
    setBusy(true);
    setError("");
    try {
      const result = await customerOperation({
        data: { action: "conversation", token, body, rating: rating || undefined },
      });
      if (!result.ok) setError(result.message);
      else {
        setBody("");
        setRating(0);
        await qc.cancelQueries({ queryKey: ["customer-conversation", token] });
        qc.setQueryData(["customer-conversation", token], result.data);
      }
    } catch {
      setError("Could not send your message. Please check connection and retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-border/60 glass p-5 shadow-glass animate-fade-in">
      <div className="flex items-center gap-2">
        <div className="grid h-8 w-8 place-items-center rounded-lg bg-secondary/15 text-foreground">
          <MessageSquare className="h-4 w-4" />
        </div>
        <div>
          <h2 className="font-display text-lg font-bold text-foreground">Direct Shop Message</h2>
          <p className="text-xs text-muted-foreground">
            Questions about estimates, repairs, or pickup are answered directly here.
          </p>
        </div>
      </div>

      {messages.isError && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          Could not load recent messages.{" "}
          <button className="underline font-semibold" onClick={() => void messages.refetch()}>
            Retry
          </button>
        </div>
      )}

      {/* ── Message Thread (WhatsApp / iMessage bubbles) ── */}
      <div
        role="log"
        aria-label="Shop messages"
        className="conversation space-y-3 rounded-2xl p-4 max-h-96 overflow-y-auto"
      >
        {messages.isPending && <LoadingRows label="Loading messages" count={2} variant="row" />}
        {messages.isSuccess && !messages.data?.length && (
          <p className="py-6 text-center text-xs text-muted-foreground">
            No messages yet. Send a note below to reach your service advisor.
          </p>
        )}

        {messages.data?.map((m) => {
          const isShop = m.direction === "shop";
          return (
            <div key={m.id} className={cn("flex flex-col", isShop ? "items-start" : "items-end")}>
              <div
                className={cn(
                  "max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs shadow-sm",
                  isShop
                    ? "rounded-tl-xs border border-border/50 bg-surface text-foreground"
                    : "rounded-tr-xs bg-secondary/20 text-foreground border border-secondary/30",
                )}
              >
                <div className="flex items-center gap-2 mb-1">
                  <span className="font-semibold text-[11px] opacity-75">
                    {isShop ? "Service Team" : "You"}
                  </span>
                  {m.rating ? (
                    <span className="flex items-center text-warning text-[11px]">
                      <Star className="h-3 w-3 fill-warning inline mr-0.5" />
                      {m.rating}/5
                    </span>
                  ) : null}
                </div>
                <p className="whitespace-pre-wrap leading-relaxed">{m.body}</p>
              </div>
              <span className="mt-1 px-1 text-[10px] text-muted-foreground">
                {new Date(m.createdAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            </div>
          );
        })}
      </div>

      {/* ── Message Input & Optional Rating ── */}
      <div className="space-y-3 pt-2">
        {complete && (
          <div className="rounded-xl border border-border/40 bg-card/30 p-3">
            <p className="text-xs font-medium text-foreground mb-1.5">
              Rate your workshop experience:
            </p>
            <div className="flex items-center gap-1.5">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  type="button"
                  key={star}
                  disabled={busy}
                  onClick={() => setRating(rating === star ? 0 : star)}
                  aria-pressed={rating === star}
                  className="grid min-h-11 flex-1 place-items-center p-1 rounded-md transition-transform hover:scale-110 active:scale-95"
                  aria-label={`${star} star`}
                >
                  <Star
                    className={cn(
                      "h-5 w-5",
                      star <= rating ? "fill-warning text-warning" : "text-muted-foreground",
                    )}
                  />
                </button>
              ))}
              {rating > 0 && (
                <span className="text-xs font-semibold text-warning ml-2">{rating} of 5 stars</span>
              )}
            </div>
          </div>
        )}

        <div className="relative">
          <textarea
            className="w-full min-h-[80px] rounded-xl border border-border/60 bg-card/60 p-3 text-xs text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-1 focus:ring-primary resize-none"
            aria-label="Message to service advisor"
            placeholder="Write a message to your service advisor..."
            disabled={busy}
            value={body}
            maxLength={2000}
            onChange={(e) => setBody(e.target.value)}
          />
        </div>

        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}

        <div className="flex items-center justify-between">
          <Link to="/customer" className="text-xs text-primary underline">
            View full service account
          </Link>
          <Button
            size="sm"
            disabled={busy || !body.trim()}
            onClick={() => void send()}
            className="min-h-12 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-glow-primary transition-all active:scale-95"
          >
            <Send className="mr-1.5 h-3.5 w-3.5" />
            {busy ? "Sending…" : "Send Note"}
          </Button>
        </div>
      </div>
    </section>
  );
}

/* ═══════════════════════════════════════════════════════
   ReplacementLink Component
   ═══════════════════════════════════════════════════════ */

export function ReplacementLink({ token }: { token: string }) {
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  return (
    <div className="mx-auto mt-6 max-w-sm space-y-3 rounded-2xl border border-border/60 glass p-5 text-left shadow-glass">
      <p className="text-xs text-muted-foreground leading-relaxed">
        Need a fresh link? Enter your phone number registered on this repair order to request a new
        one.
      </p>

      <div className="space-y-1">
        <label className="text-xs font-medium text-foreground">
          Phone number with country code
        </label>
        <input
          className="min-h-12 w-full rounded-xl border border-input bg-card px-3 font-mono text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-primary"
          type="tel"
          value={phone}
          maxLength={30}
          placeholder="+1234567890"
          onChange={(e) => setPhone(e.target.value)}
        />
      </div>

      <Button
        className="w-full h-10 rounded-xl text-xs font-semibold"
        disabled={busy || !/^\+[1-9]\d{6,14}$/.test(phone)}
        onClick={async () => {
          setBusy(true);
          try {
            const result = await customerOperation({
              data: { action: "replacement", token, phone },
            });
            setMessage(
              result.ok
                ? "If these details match an active vehicle record, a new link will be shared."
                : result.message,
            );
          } catch {
            setMessage("Could not submit request. Please contact your shop.");
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Requesting..." : "Send New Link"}
      </Button>

      {message && (
        <p role="status" className="text-xs font-medium text-primary">
          {message}
        </p>
      )}

      <div className="pt-1 text-center">
        <Link to="/customer" className="text-xs text-primary underline">
          Sign in to Customer Portal
        </Link>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════
   CustomerBillingAndCollection Component
   ═══════════════════════════════════════════════════════ */

export function CustomerBillingAndCollection({
  token,
  complete,
  currency,
  locale,
  timezone,
  active = true,
  workshop,
  vehicle,
  orderNumber,
}: {
  active?: boolean;
  workshop?: string;
  vehicle?: string;
  orderNumber?: string;
  token: string;
  complete: boolean;
  currency: string | null;
  locale: string | null;
  timezone: string;
}) {
  const qc = useQueryClient();
  const [slot, setSlot] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const billing = useQuery({
    queryKey: ["customer-billing", token],
    enabled: active,
    refetchInterval: 60000,
    retry: false,
    queryFn: async () => {
      const result = await customerOperation({ data: { action: "billing", token } });
      if (!result.ok) throw new Error(result.message);
      return result.data as {
        id: string;
        number: string;
        currency: string;
        lines: { description: string; quantity: number; unitCents: number }[];
        taxCents: number;
        totalCents: number;
        collectedCents: number;
        note: string;
      }[];
    },
  });

  const collection = useQuery({
    queryKey: ["customer-collection", token],
    enabled: complete && active,
    refetchInterval: 60000,
    retry: false,
    queryFn: async () => {
      const result = await customerOperation({ data: { action: "collection", token } });
      if (!result.ok) throw new Error(result.message);
      return result.data as {
        slots: string[];
        booking: string | null;
        collected?: boolean;
        arrived?: boolean;
        disabled?: boolean;
      };
    },
  });

  const money = (n: number, code = currency) =>
    new Intl.NumberFormat(locale ?? "en", { style: "currency", currency: code ?? "USD" }).format(
      n / 100,
    );

  const date = (s: string) =>
    new Date(s).toLocaleString(locale ?? "en", {
      timeZone: timezone,
      dateStyle: "medium",
      timeStyle: "short",
    });

  return (
    <div className="space-y-6 animate-fade-in">
      {/* ── Invoice Cards ── */}
      {billing.isError && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          Could not load invoice statement.{" "}
          <button className="underline font-semibold" onClick={() => void billing.refetch()}>
            Retry
          </button>
        </div>
      )}

      {billing.isPending && <LoadingRows label="Loading invoice" count={2} variant="row" />}
      {billing.isSuccess && !billing.data.length && (
        <p className="rounded-xl bg-card p-4">
          Your invoice will appear here when the shop issues it.
        </p>
      )}
      {billing.data?.map((i) => {
        const balance = i.totalCents - i.collectedCents;
        return (
          <section
            key={i.id}
            className="customer-invoice rounded-2xl border border-border/60 glass p-5 shadow-glass space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/40 pb-3">
              <div>
                <div className="hidden print:block">
                  <strong>{workshop}</strong>
                  <p>
                    {vehicle} · RO #{orderNumber}
                  </p>
                </div>
                <span className="label-caps text-primary">Official Invoice</span>
                <h2 className="font-display text-xl font-bold text-foreground">#{i.number}</h2>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={(event) => {
                  const invoice = event.currentTarget.closest("section");
                  if (!invoice) return;
                  invoice.setAttribute("data-print-invoice", "");
                  window.addEventListener(
                    "afterprint",
                    () => invoice.removeAttribute("data-print-invoice"),
                    { once: true },
                  );
                  window.print();
                }}
                className="min-h-11 gap-1.5 rounded-xl border border-border/50 text-xs font-semibold"
              >
                <Printer className="h-3.5 w-3.5 text-muted-foreground" />
                Print / PDF
              </Button>
            </div>

            {/* Line items table */}
            <div className="space-y-2 rounded-xl border border-border/30 bg-card/40 p-3">
              {i.lines.map((l, index) => (
                <div key={index} className="flex justify-between text-xs">
                  <span className="text-foreground">
                    {l.description} <span className="text-muted-foreground">× {l.quantity}</span>
                  </span>
                  <span className="font-mono font-medium text-foreground">
                    {money(l.unitCents * l.quantity, i.currency)}
                  </span>
                </div>
              ))}

              <div className="border-t border-border/30 pt-2 space-y-1 text-xs">
                <div className="flex justify-between text-muted-foreground">
                  <span>Taxes & Fees</span>
                  <span className="font-mono">{money(i.taxCents, i.currency)}</span>
                </div>
                <div className="flex justify-between text-muted-foreground">
                  <span>Invoice total</span>
                  <span className="font-mono">{money(i.totalCents, i.currency)}</span>
                </div>
                <div className="flex justify-between text-muted-foreground">
                  <span>Net payments received</span>
                  <span className="font-mono">{money(i.collectedCents, i.currency)}</span>
                </div>
                <div className="flex flex-wrap justify-between gap-2 pt-2 text-base font-bold">
                  <span>{balance > 0 ? "Outstanding balance" : "Paid in full"}</span>
                  <strong className="font-mono">{money(balance, i.currency)}</strong>
                </div>
              </div>
            </div>

            {i.note && <p className="text-xs text-muted-foreground italic">{i.note}</p>}
          </section>
        );
      })}

      {/* ── Vehicle Collection Booking ── */}
      {complete &&
        (collection.data?.collected || collection.data?.arrived || collection.data?.disabled ? (
          <section role="status" className="rounded-2xl bg-card p-5">
            <h2 className="text-xl font-semibold">
              {collection.data.collected
                ? "Vehicle collected"
                : collection.data.arrived
                  ? "You’ve arrived"
                  : "Online scheduling is unavailable"}
            </h2>
            <p>
              {collection.data.collected
                ? "Your handover is complete. Thank you for visiting."
                : collection.data.arrived
                  ? "Check in with your service advisor to collect your keys."
                  : collection.data.booking
                    ? "Confirmed pickup · " + date(collection.data.booking)
                    : "Contact your service advisor to arrange pickup."}
            </p>
          </section>
        ) : (
          <section className="rounded-2xl border border-secondary/40 glass p-5 shadow-glass space-y-4">
            <div className="flex items-center gap-2">
              <div className="grid h-8 w-8 place-items-center rounded-lg bg-secondary/15 text-foreground">
                <Calendar className="h-4 w-4" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-foreground">
                  Book Vehicle Pickup
                </h2>
                <p className="text-xs text-muted-foreground">
                  Select a convenient 30-minute window for vehicle handover.
                </p>
              </div>
            </div>

            {collection.isError ? (
              <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                Could not load pickup slots.{" "}
                <button
                  className="underline font-semibold"
                  onClick={() => void collection.refetch()}
                >
                  Retry
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {collection.data?.booking && (
                  <div className="rounded-xl border border-success/40 bg-success/10 p-3 text-xs font-medium text-success flex items-center gap-2">
                    <Clock className="h-4 w-4 shrink-0" />
                    <span>Confirmed Pickup Time: {date(collection.data.booking)}</span>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="handover-window" className="text-xs font-medium text-foreground">
                    Available Handover Windows ({timezone})
                  </label>
                  <select
                    id="handover-window"
                    className="min-h-12 w-full rounded-xl border border-input bg-card px-3 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-secondary"
                    disabled={busy}
                    value={slot}
                    onChange={(e) => setSlot(e.target.value)}
                  >
                    <option value="">Select a pickup window</option>
                    {collection.data?.slots.map((s) => (
                      <option key={s} value={s}>
                        {date(s)}
                      </option>
                    ))}
                  </select>
                </div>

                <Button
                  className="w-full h-10 rounded-xl bg-secondary text-xs font-semibold text-secondary-foreground shadow-sm transition-all active:scale-95"
                  disabled={!slot || busy || !collection.data?.slots.includes(slot)}
                  onClick={async () => {
                    setBusy(true);
                    setMessage("");
                    try {
                      const result = await customerOperation({
                        data: { action: "collection", token, start: new Date(slot).toISOString() },
                      });
                      if (
                        !result.ok ||
                        Date.parse((result.data as { booking?: string })?.booking ?? "") !==
                          Date.parse(slot)
                      ) {
                        setMessage(
                          result.ok
                            ? "Pickup was not confirmed. Check availability."
                            : result.message,
                        );
                        setSlot("");
                        void qc.invalidateQueries({ queryKey: ["portal", token] });
                        await collection.refetch();
                      } else {
                        setMessage("Your collection time is booked!");
                        setSlot("");
                        await collection.refetch();
                      }
                    } catch {
                      setMessage("Could not book this window. Please retry.");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {busy
                    ? "Booking handover..."
                    : collection.data?.booking
                      ? "Change Selected Time"
                      : "Confirm Pickup Time"}
                </Button>

                {message && (
                  <p role="status" className="text-xs font-medium text-foreground">
                    {message}
                  </p>
                )}
              </div>
            )}
          </section>
        ))}
    </div>
  );
}
