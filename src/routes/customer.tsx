import { privatePageHead } from "@/lib/page-head";
import { LoadingRows } from "@/components/ui/skeleton";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";

import { Brand } from "@/components/Brand";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/operations/ActionForm";
export const Route = createFileRoute("/customer")({
  ssr: false,
  head: () =>
    privatePageHead(
      "My vehicles & service history — ClaritAuto",
      "Sign in to view your vehicles and service history.",
    ),
  component: Customer,
});
type Service = {
  id: string;
  roNumber: string;
  vehicle: string;
  plate: string | null;
  shop: string;
  status: string;
  createdAt: string;
};
function Customer() {
  const { session, loading, signOut, me } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [reset, setReset] = useState(false);
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const records = useQuery({
    queryKey: ["customer-services", session?.user.id],
    enabled: !!session,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("customer_services");
      if (error) throw new Error(error.details ?? error.message);
      return data as unknown as Service[];
    },
  });
  async function auth() {
    setBusy(true);
    try {
      if (reset) {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: window.location.origin + "/reset-password",
        });
        if (error) throw error;
        setMessage("If that email has an account, a reset link is on its way.");
        setReset(false);
      } else if (signup) {
        const { error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { account_kind: "customer" },
            emailRedirectTo: `${window.location.origin}/customer`,
          },
        });
        if (error) throw error;
        setMessage(
          "Check your email to verify your account. Use the email address you gave the shop.",
        );
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function open(id: string) {
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("customer_services", { p_order: id });
      if (error) throw error;
      const { token } = data as { token: string };
      await navigate({ to: "/portal/$token", params: { token } });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="customer-access mx-auto min-h-stable-screen max-w-xl space-y-6 px-5 pt-[calc(20px+env(safe-area-inset-top))] pb-10">
      <Link to="/" className="inline-flex">
        <Brand />
      </Link>
      <div>
        <h1 className="text-4xl font-extrabold tracking-tight">
          {session ? "My vehicles" : "Service history"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {session
            ? "Visits linked to your verified email."
            : "Use the email you gave your shop. You can also open a service link without an account."}
        </p>
      </div>
      {loading ? (
        <LoadingRows label="Loading account" count={2} variant="form" />
      ) : !session ? (
        <section className="ticket">
          <h2 className="mb-4 text-xl font-bold">
            {reset ? "Reset password" : signup ? "Create a customer account" : "Customer sign in"}
          </h2>
          <form
            key={reset ? "reset" : signup ? "register" : "login"}
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void auth();
            }}
          >
            <Field label="Email">
              <input
                className={inputClass}
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            {!reset && (
              <Field label="Password">
                <input
                  className={inputClass}
                  type="password"
                  autoComplete={signup ? "new-password" : "current-password"}
                  minLength={8}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
            )}
            <Button className="w-full" disabled={busy}>
              {busy
                ? "Please wait…"
                : reset
                  ? "Send reset link"
                  : signup
                    ? "Create account"
                    : "Sign in"}
            </Button>
            <button
              type="button"
              className="block min-h-11 w-full text-sm font-semibold text-primary"
              onClick={() => {
                setMessage("");
                if (reset) setReset(false);
                else setSignup(!signup);
              }}
            >
              {reset
                ? "Back to sign in"
                : signup
                  ? "Already have an account? Sign in"
                  : "Create customer account"}
            </button>
            {!reset && !signup && (
              <button
                className="block min-h-11 w-full text-sm text-muted-foreground"
                type="button"
                onClick={() => {
                  setReset(true);
                  setMessage("");
                }}
              >
                Reset password
              </button>
            )}
            {message && (
              <p role="status" className="text-sm">
                {message}
              </p>
            )}
          </form>
        </section>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <span>{session.user.email}</span>
            <button
              className="ml-auto min-h-11 rounded-md border px-3"
              onClick={() => void signOut()}
            >
              Sign out
            </button>
            {me?.shop && (
              <Link to="/board" className="underline">
                Open staff workspace
              </Link>
            )}
          </div>
          {records.isError ? (
            <p role="alert">
              {records.error.message}{" "}
              <button className="underline" onClick={() => void records.refetch()}>
                Retry
              </button>
            </p>
          ) : records.isPending ? (
            <LoadingRows label="Loading service records" count={2} variant="vehicle" />
          ) : !records.data?.length ? (
            <p className="rounded border border-dashed p-6 text-sm">
              No service records match this verified email. Ask your shop to add this email to your
              customer details.
            </p>
          ) : (
            records.data.map((r) => (
              <article className="owner-car ticket space-y-3" key={r.id}>
                <div className="flex flex-wrap justify-between gap-1 text-sm font-semibold text-muted-foreground">
                  <span>{r.shop}</span>
                  <span>RO #{r.roNumber}</span>
                </div>
                <h2 className="text-2xl font-bold">{r.vehicle}</h2>
                {r.plate && <span className="plate">{r.plate}</span>}
                <div className="flex flex-wrap justify-between gap-1 border-t pt-3 text-sm">
                  <strong className="text-primary">{r.status}</strong> Visit opened{" "}
                  {new Date(r.createdAt).toLocaleDateString()}
                </div>
                <Button className="w-full" disabled={busy} onClick={() => void open(r.id)}>
                  Open service record
                </Button>
              </article>
            ))
          )}
        </>
      )}
    </div>
  );
}
