import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Panel, Field, inputClass } from "@/components/operations/ActionForm";
export const Route = createFileRoute("/customer")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "My vehicles & service history — ClaritAuto" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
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
      if (signup) {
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
    <div className="mx-auto max-w-4xl space-y-6 px-5 py-10">
      <Link to="/" className="text-sm text-primary underline">
        ClaritAuto
      </Link>
      <div>
        <p className="label-caps text-primary">Customer account</p>
        <h1 className="mt-2 text-3xl font-bold">My vehicles & service history</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Use the verified email address on your shop records to find visits across your vehicles.
          You can also use a service link without an account.
        </p>
      </div>
      {loading ? (
        <p>Loading…</p>
      ) : !session ? (
        <Panel title={signup ? "Create a customer account" : "Sign in to your service history"}>
          <form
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
            <Button disabled={busy}>
              {busy ? "Please wait…" : signup ? "Create account" : "Sign in"}
            </Button>
            <button
              type="button"
              className="ml-4 text-sm underline"
              onClick={() => setSignup(!signup)}
            >
              {signup ? "Already have an account? Sign in" : "Create customer account"}
            </button>
            <Link to="/reset-password" className="block text-sm underline">
              Reset password
            </Link>
            {message && (
              <p role="status" className="text-sm">
                {message}
              </p>
            )}
          </form>
        </Panel>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <span>{session.user.email}</span>
            <button className="underline" onClick={() => void signOut()}>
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
            <p>Loading records…</p>
          ) : !records.data?.length ? (
            <p className="rounded border border-dashed p-6 text-sm">
              No service records match this verified email. Ask your shop to add this email to your
              customer details.
            </p>
          ) : (
            records.data.map((r) => (
              <Panel
                key={r.id}
                title={r.vehicle}
                description={`${r.shop} · ${r.plate ?? ""} · RO #${r.roNumber}`}
              >
                <p className="text-sm">
                  {r.status} · Visit opened {new Date(r.createdAt).toLocaleDateString()}
                </p>
                <Button variant="secondary" disabled={busy} onClick={() => void open(r.id)}>
                  Open service record
                </Button>
              </Panel>
            ))
          )}
        </>
      )}
    </div>
  );
}
