import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import {
  ArrowLeft,
  ArrowRight,
  Car,
  CheckCircle2,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  Shield,
  User,
} from "lucide-react";
import { cn } from "@/lib/utils";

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
          "Check your email inbox to verify your account. Please use the email registered with your workshop.",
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
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 pb-20 animate-fade-in safe-top">
      {/* ── Top branding ── */}
      <div className="flex items-center justify-between">
        <Link
          to="/"
          className="inline-flex items-center gap-2 font-display text-base font-bold text-foreground"
        >
          <div className="grid h-7 w-7 place-items-center rounded-lg bg-primary font-bold text-xs text-primary-foreground">
            C
          </div>
          <span>ClaritAuto</span>
        </Link>

        {session && (
          <div className="flex items-center gap-3">
            <span className="text-xs text-muted-foreground hidden sm:inline">
              {session.user.email}
            </span>
            <button
              onClick={() => void signOut()}
              className="inline-flex items-center gap-1 rounded-lg border border-border/50 px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        )}
      </div>

      {/* ── Page Title ── */}
      <div>
        <p className="label-caps text-primary">Owner Portal</p>
        <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
          My Vehicles & Service History
        </h1>
        <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
          Access every inspection, authorization, and invoice connected to your verified email.
        </p>
      </div>

      {loading ? (
        <div className="space-y-3">
          <div className="h-32 rounded-2xl bg-card/40 animate-pulse" />
        </div>
      ) : !session ? (
        <div className="mx-auto max-w-md rounded-2xl border border-border/60 glass p-6 shadow-glass space-y-5 animate-slide-up">
          <div className="flex items-center gap-2.5 border-b border-border/40 pb-3">
            <div className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary">
              <User className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-foreground">
                {signup ? "Register Customer Account" : "Sign In to Your History"}
              </h2>
              <p className="text-[11px] text-muted-foreground">
                Enter your workshop registered credentials
              </p>
            </div>
          </div>

          <form
            className="space-y-3.5"
            onSubmit={(e) => {
              e.preventDefault();
              void auth();
            }}
          >
            <div className="space-y-1">
              <label className="text-xs font-medium text-foreground">Email Address</label>
              <input
                className="h-10 w-full rounded-xl border border-border/60 bg-card/60 px-3 text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-primary"
                type="email"
                autoComplete="email"
                placeholder="name@example.com"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-foreground">Password</label>
              <input
                className="h-10 w-full rounded-xl border border-border/60 bg-card/60 px-3 text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-primary"
                type="password"
                autoComplete={signup ? "new-password" : "current-password"}
                minLength={8}
                placeholder="••••••••"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            <Button
              disabled={busy}
              className="w-full h-10 rounded-xl bg-primary text-xs font-semibold text-primary-foreground shadow-glow-primary transition-all active:scale-95"
            >
              {busy ? "Authenticating…" : signup ? "Create Customer Account" : "Access Records"}
            </Button>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs">
              <button
                type="button"
                className="text-primary hover:underline"
                onClick={() => setSignup(!signup)}
              >
                {signup ? "Existing account? Sign in" : "Create new account"}
              </button>
              <Link to="/reset-password" className="text-muted-foreground hover:underline">
                Forgot password?
              </Link>
            </div>

            {message && (
              <p
                role="status"
                className="rounded-xl border border-primary/30 bg-primary/10 p-3 text-xs text-primary leading-relaxed"
              >
                {message}
              </p>
            )}
          </form>
        </div>
      ) : (
        <div className="space-y-4">
          {me?.shop && (
            <div className="flex items-center justify-between rounded-xl border border-secondary/40 bg-secondary/10 px-4 py-2.5 text-xs">
              <span className="text-secondary font-medium">
                Logged in with shop operator privileges.
              </span>
              <Link to="/board" className="font-semibold text-secondary underline">
                Go to Workshop Floor →
              </Link>
            </div>
          )}

          {records.isError ? (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-3.5 text-xs text-destructive"
            >
              <span>{records.error.message}</span>
              <Button size="sm" variant="secondary" onClick={() => void records.refetch()}>
                <RefreshCw className="mr-1 h-3 w-3" /> Retry
              </Button>
            </div>
          ) : records.isPending ? (
            <div className="space-y-3">
              <div className="h-28 rounded-2xl bg-card/40 animate-pulse" />
              <div className="h-28 rounded-2xl bg-card/40 animate-pulse" />
            </div>
          ) : !records.data?.length ? (
            <div className="rounded-2xl border border-dashed border-border/60 glass p-10 text-center text-xs text-muted-foreground space-y-2">
              <p className="font-medium text-foreground">No matching vehicle records found</p>
              <p>
                Ask your service shop to add this email ({session.user.email}) to your customer
                contact record.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {records.data.map((r) => (
                <article
                  key={r.id}
                  className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-2xl border border-border/50 glass p-4 shadow-glass transition-all hover:border-primary/40"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-primary">
                        RO #{r.roNumber}
                      </span>
                      <h3 className="font-display text-base font-bold text-foreground">
                        {r.vehicle}
                      </h3>
                      {r.plate && (
                        <span className="rounded bg-muted/80 px-1.5 py-0.5 font-mono text-xs text-foreground/80">
                          {r.plate}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {r.shop} · {r.status} · Visit opened{" "}
                      {new Date(r.createdAt).toLocaleDateString()}
                    </p>
                  </div>

                  <div className="shrink-0 pt-2 sm:pt-0">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => void open(r.id)}
                      className="w-full sm:w-auto h-9 gap-1.5 rounded-xl border border-border/60 text-xs font-semibold hover:border-primary/40 hover:text-primary"
                    >
                      <span>Open Service Portal</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
