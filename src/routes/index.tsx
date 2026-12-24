import { workshopHome } from "@/lib/permissions";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, Eye, EyeOff, KeyRound, Store, UserRoundPlus } from "lucide-react";
import { Brand } from "@/components/Brand";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LandingPage } from "@/components/landing/LandingPage";

import { destination as staffDestination } from "@/lib/workspace";
import { workspaces } from "@/lib/admin";

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): { next?: string; reset?: boolean } => ({
    next: staffDestination(search.next),
    reset: search.reset === true ? true : undefined,
  }),
  head: () => ({
    meta: [
      { title: "ClaritAuto — Every repair, in plain view." },
      {
        name: "description",
        content:
          "ClaritAuto gives auto service teams a clear, customer-ready record of every inspection, update and approval.",
      },
      { property: "og:title", content: "ClaritAuto — Every repair, in plain view." },
      {
        property: "og:description",
        content: "A customer-ready record for every vehicle in your workshop.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: SignIn,
});

type Mode = "signin" | "signup" | "reset";

function SignIn() {
  const { session, loading, me } = useAuth();
  const navigate = useNavigate();
  const { next, reset } = Route.useSearch();
  const invited = next?.startsWith("/invite/");
  const [mode, setMode] = useState<Mode>(reset ? "reset" : "signin");
  const [authOpen, setAuthOpen] = useState(!!next || !!reset);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    email: "",
    password: "",
    firstName: "",
    lastName: "",
    shopName: "",
  });

  useEffect(() => {
    if (loading || !session || mode === "reset") return;
    if (next?.startsWith("/invite/")) {
      window.location.replace(next);
      return;
    }
    if (!me?.staff) {
      void navigate({ to: "/customer" });
      return;
    }
    if (next) {
      window.location.replace(next);
      return;
    }
    let active = true;
    void workspaces()
      .then(({ manager, shops }) => {
        if (!active) return;
        const last = shops.find((w) => w.last) ?? (shops.length === 1 ? shops[0] : undefined);
        window.location.replace(
          manager ? "/admin" : last ? "/app/" + last.id + workshopHome(last.role) : "/workspaces",
        );
      })
      .catch(() => {
        if (active) window.location.replace("/workspaces");
      });
    return () => {
      active = false;
    };
  }, [loading, session, navigate, me?.staff, next, mode]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({
          email: form.email,
          password: form.password,
        });
        if (error) throw error;
      } else if (mode === "signup") {
        const shopName = form.shopName.trim();
        if (!shopName && !invited) {
          toast.error("Enter your shop name to create your workspace.");
          return;
        }
        const { data, error } = await supabase.auth.signUp({
          email: form.email,
          password: form.password,
          options: {
            emailRedirectTo:
              window.location.origin + (invited ? "/?next=" + encodeURIComponent(next!) : "/"),
            data: {
              first_name: form.firstName,
              last_name: form.lastName,
              shop_name: shopName,
              ...(invited ? { account_kind: "customer" } : {}),
            },
          },
        });
        if (error) throw error;
        if (data.session) {
          if (invited) {
            location.assign(next!);
            return;
          }
          toast.success("Your shop is ready.");
          navigate({ to: "/board" });
          return;
        }
        toast.success("Check your email to confirm your account.");
        setMode("signin");
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(form.email, {
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (error) throw error;
        toast.success("If that email has an account, a reset link is on its way.");
        setMode("signin");
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function oauth(provider: "google") {
    const callback = new URL("/", window.location.origin);
    if (next) callback.searchParams.set("next", next);
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: callback.href,
      },
    });
    if (error) toast.error(error.message);
  }

  if (!authOpen) {
    return (
      <LandingPage
        onStart={() => {
          setMode("signup");
          window.scrollTo(0, 0);
          setAuthOpen(true);
        }}
        onSignIn={() => {
          setMode("signin");
          window.scrollTo(0, 0);
          setAuthOpen(true);
        }}
      />
    );
  }

  return (
    <div className="entry-screen min-h-dvh">
      <header className="flex items-center justify-between px-5 pb-3 pt-[calc(12px+env(safe-area-inset-top))]">
        <Brand />
        <Button
          variant="ghost"
          onClick={() => {
            setAuthOpen(false);
            setVisible(false);
          }}
        >
          <ArrowLeft /> Home
        </Button>
      </header>
      <div key={mode} className="entry-sheet mx-auto max-w-lg px-6 py-7">
        <div>
          <div className="mb-5 flex size-14 items-center justify-center rounded-2xl bg-secondary text-primary">
            {mode === "signin" ? <Store /> : mode === "signup" ? <UserRoundPlus /> : <KeyRound />}
          </div>
          <h1 className="text-4xl font-bold">
            {mode === "signin"
              ? "Sign in"
              : mode === "signup"
                ? invited
                  ? "Join your shop"
                  : "Set up your shop"
                : "Reset password"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {mode === "signup"
              ? invited
                ? "Use the email address on your invitation."
                : "Start with a repair pipeline, bays and an inspection template."
              : mode === "reset"
                ? "Enter your email to choose a new password."
                : next
                  ? "Sign in to continue to your requested page."
                  : "Open your shop’s workspace."}
          </p>

          <form onSubmit={submit} className="mt-6 space-y-4 [&_label]:inline-block [&_label]:mb-2">
            {mode === "signup" && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="fn">First name</Label>
                    <Input id="fn" required value={form.firstName} onChange={set("firstName")} />
                  </div>
                  <div>
                    <Label htmlFor="ln">Last name</Label>
                    <Input id="ln" required value={form.lastName} onChange={set("lastName")} />
                  </div>
                </div>
                {!invited && (
                  <div>
                    <Label htmlFor="shop">Shop name</Label>
                    <Input
                      id="shop"
                      required
                      placeholder="e.g. Northside Auto Care"
                      value={form.shopName}
                      onChange={set("shopName")}
                    />
                    <p className="mt-1 text-xs text-muted-foreground">
                      Enter the name your customers know.
                    </p>
                  </div>
                )}
              </>
            )}
            <div>
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                placeholder="you@shop.com"
                type="email"
                required
                autoComplete="email"
                value={form.email}
                onChange={set("email")}
              />
            </div>
            {mode !== "reset" && (
              <div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="password">Password</Label>
                  {mode === "signin" && (
                    <button
                      type="button"
                      className="min-h-10 text-sm text-primary hover:underline"
                      onClick={() => setMode("reset")}
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Input
                    id="password"
                    placeholder={mode === "signup" ? "At least 8 characters" : "Enter password"}
                    type={visible ? "text" : "password"}
                    className="pr-12"
                    required
                    minLength={8}
                    autoComplete={mode === "signup" ? "new-password" : "current-password"}
                    value={form.password}
                    onChange={set("password")}
                  />
                  <button
                    type="button"
                    className="absolute right-0 top-0 grid size-12 place-content-center text-muted-foreground"
                    aria-label={visible ? "Hide password" : "Show password"}
                    onClick={() => setVisible(!visible)}
                  >
                    {visible ? <EyeOff size={20} /> : <Eye size={20} />}
                  </button>
                </div>
              </div>
            )}
            <Button type="submit" className="w-full" disabled={busy}>
              {mode === "signin"
                ? "Sign in"
                : mode === "signup"
                  ? "Create account"
                  : "Send reset link"}
            </Button>
          </form>

          {mode !== "reset" && (
            <>
              <div className="my-6 flex items-center gap-3 text-xs text-muted-foreground">
                <div className="h-px flex-1 bg-border" /> or{" "}
                <div className="h-px flex-1 bg-border" />
              </div>
              <div className="space-y-2">
                <Button variant="secondary" className="w-full" onClick={() => oauth("google")}>
                  Continue with Google
                </Button>
              </div>
            </>
          )}

          <p className="mt-6 text-center text-sm text-muted-foreground">
            {mode === "signin" ? (
              <>
                New shop or invited?{" "}
                <button className="text-primary hover:underline" onClick={() => setMode("signup")}>
                  Create an account
                </button>
              </>
            ) : (
              <button className="text-primary hover:underline" onClick={() => setMode("signin")}>
                Back to sign in
              </button>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
