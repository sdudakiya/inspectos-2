import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { customerOperation } from "@/api/customer-workflows.functions";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/operations/ActionForm";
type Message = {
  id: string;
  body: string;
  direction: string;
  rating: number | null;
  createdAt: string;
};
export function CustomerConversation({ token, complete }: { token: string; complete: boolean }) {
  const [body, setBody] = useState("");
  const [rating, setRating] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const messages = useQuery({
    queryKey: ["customer-conversation", token],
    refetchInterval: 120000,
    retry: false,
    queryFn: async () => {
      const result = await customerOperation({ data: { action: "conversation", token } });
      if (!result.ok) throw new Error(result.message);
      return result.data as Message[];
    },
  });
  async function send() {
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
        await messages.refetch();
      }
    } catch {
      setError("Could not save your message. Please retry.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="mx-auto mt-8 max-w-3xl space-y-4 border-t px-5 py-6">
      <h2 className="text-2xl font-bold">Questions for the shop</h2>
      <p className="text-sm text-muted-foreground">
        Ask about a recommendation or request a collection time. The shop will reply here. Call the
        shop if you need an urgent answer.
      </p>
      {messages.isError && (
        <p role="alert">
          Could not load replies.{" "}
          <button className="underline" onClick={() => void messages.refetch()}>
            Retry
          </button>
        </p>
      )}
      {messages.data?.map((m) => (
        <article key={m.id} className="rounded border p-3">
          <p className="text-xs text-muted-foreground">
            {m.direction === "shop" ? "Shop" : "You"}
            {m.rating ? ` · ${m.rating}/5` : ""} · {new Date(m.createdAt).toLocaleString()}
          </p>
          <p className="mt-1 whitespace-pre-wrap text-sm">{m.body}</p>
        </article>
      ))}
      <Field label="Your message">
        <textarea
          className={inputClass}
          value={body}
          maxLength={2000}
          onChange={(e) => setBody(e.target.value)}
        />
      </Field>
      {complete && (
        <Field label="Optional service rating">
          <select
            className={inputClass}
            value={rating}
            onChange={(e) => setRating(Number(e.target.value))}
          >
            <option value={0}>Send a question or collection request</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n} out of 5
              </option>
            ))}
          </select>
        </Field>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button disabled={busy || !body.trim()} onClick={() => void send()}>
        {busy ? "Saving…" : rating ? "Share feedback" : "Send message"}
      </Button>
      <p className="text-sm text-muted-foreground">
        <Link to="/customer" className="text-primary underline">
          View all your vehicles and service history
        </Link>{" "}
        with a verified customer account.
      </p>
    </section>
  );
}
export function ReplacementLink({ token }: { token: string }) {
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  return (
    <div className="mx-auto mt-6 max-w-sm space-y-3 text-left">
      <p className="text-sm">
        Request a replacement link from your shop using the phone number on your service record.
      </p>
      <Field label="Phone with country code">
        <input
          className={inputClass}
          type="tel"
          value={phone}
          maxLength={30}
          placeholder="+919876543210"
          onChange={(e) => setPhone(e.target.value)}
        />
      </Field>
      <Button
        disabled={busy || !/^\+[1-9]\d{6,14}$/.test(phone)}
        onClick={async () => {
          setBusy(true);
          try {
            const result = await customerOperation({
              data: { action: "replacement", token, phone },
            });
            setMessage(
              result.ok
                ? "If these details match a service record, the shop will receive your request. You can also contact the shop directly."
                : result.message,
            );
          } catch {
            setMessage("Could not submit the request. Please retry.");
          } finally {
            setBusy(false);
          }
        }}
      >
        Request a replacement link
      </Button>
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
      <Link to="/customer" className="block text-sm text-primary underline">
        Open my customer account
      </Link>
    </div>
  );
}

export function CustomerBillingAndCollection({
  token,
  complete,
  currency,
  locale,
  timezone,
}: {
  token: string;
  complete: boolean;
  currency: string | null;
  locale: string | null;
  timezone: string;
}) {
  const [slot, setSlot] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const billing = useQuery({
    queryKey: ["customer-billing", token],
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
    enabled: complete,
    retry: false,
    queryFn: async () => {
      const result = await customerOperation({ data: { action: "collection", token } });
      if (!result.ok) throw new Error(result.message);
      return result.data as { slots: string[]; booking: string | null };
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
    <div className="mx-auto max-w-3xl space-y-6 px-5 pt-6">
      {billing.isError && (
        <p role="alert" className="text-sm">
          Could not load invoice details.{" "}
          <button className="underline" onClick={() => void billing.refetch()}>
            Retry
          </button>
        </p>
      )}
      {billing.data?.map((i) => (
        <section key={i.id} className="space-y-3 rounded-lg border p-4">
          <h2 className="text-xl font-bold">Invoice {i.number}</h2>
          <ul className="space-y-1 text-sm">
            {i.lines.map((l, index) => (
              <li key={index}>
                {l.description} · {l.quantity} × {money(l.unitCents, i.currency)}
              </li>
            ))}
          </ul>
          <p className="text-sm">Tax {money(i.taxCents, i.currency)}</p>
          <p className="font-bold">
            Total {money(i.totalCents, i.currency)} · Balance{" "}
            {money(i.totalCents - i.collectedCents, i.currency)}
          </p>
          <p className="text-sm text-muted-foreground">{i.note}</p>
          <p className="text-xs text-muted-foreground">
            Payments are recorded by the shop after collection. Contact the shop about payment
            methods or a refund.
          </p>
          <Button size="sm" variant="secondary" onClick={() => window.print()}>
            Print / Save invoice page as PDF
          </Button>
        </section>
      ))}
      {complete && (
        <section className="space-y-4 rounded-lg border p-4">
          <h2 className="text-xl font-bold">Book vehicle collection</h2>
          <p className="text-sm text-muted-foreground">
            Times use the shop timezone: {timezone}. Choose a 30-minute collection window.
          </p>
          {collection.isError ? (
            <p role="alert" className="text-sm">
              Could not load collection times.{" "}
              <button className="underline" onClick={() => void collection.refetch()}>
                Retry
              </button>
            </p>
          ) : (
            <>
              {collection.data?.booking && (
                <p className="font-medium">Your collection: {date(collection.data.booking)}</p>
              )}
              <Field label="Available collection time">
                <select
                  className={inputClass}
                  value={slot}
                  onChange={(e) => setSlot(e.target.value)}
                >
                  <option value="">Choose a time</option>
                  {collection.data?.slots.map((s) => (
                    <option key={s} value={s}>
                      {date(s)}
                    </option>
                  ))}
                </select>
              </Field>
              <Button
                disabled={!slot || busy}
                onClick={async () => {
                  setBusy(true);
                  setMessage("");
                  try {
                    const result = await customerOperation({
                      data: { action: "collection", token, start: new Date(slot).toISOString() },
                    });
                    if (!result.ok) setMessage(result.message);
                    else {
                      setMessage("Your collection time is booked.");
                      setSlot("");
                      await collection.refetch();
                    }
                  } catch {
                    setMessage("Could not book this time. Please retry.");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy
                  ? "Booking…"
                  : collection.data?.booking
                    ? "Change collection time"
                    : "Book collection time"}
              </Button>
            </>
          )}
          {message && (
            <p role="status" className="text-sm">
              {message}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
