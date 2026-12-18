import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronRight,
  ClipboardCheck,
  MessageCircleMore,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import shopFloor from "@/assets/shop-floor.jpg";

import { destination as staffDestination } from "@/lib/workspace";
import { workspaces } from "@/lib/admin";

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): { next?: string; reset?: boolean } => ({
    next: staffDestination(search.next),
    reset: search.reset === true ? true : undefined,
  }),
  head: () => ({
    meta: [
      { title: "ClaritAuto — Document every detail. Share every step." },
      {
        name: "description",
        content:
          "ClaritAuto gives auto service teams a clear, customer-ready record of every inspection, update and approval.",
      },
      { property: "og:title", content: "ClaritAuto — Document every detail. Share every step." },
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
          manager ? "/admin" : last ? "/app/" + last.id + "/board" : "/workspaces",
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
          setAuthOpen(true);
        }}
        onSignIn={() => {
          setMode("signin");
          setAuthOpen(true);
        }}
      />
    );
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden lg:block">
        <img
          src={shopFloor}
          alt="Repair shop floor at night with a car on a lift"
          width={1024}
          height={1280}
          className="absolute inset-0 h-full w-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-background via-background/40 to-transparent" />
        <div className="absolute inset-x-0 top-0 h-2 bg-hazard opacity-80" />
        <div className="absolute bottom-12 left-12 right-12">
          <p className="label-caps text-primary">Repair shop operations</p>
          <h1 className="mt-3 text-6xl font-bold leading-[0.95] text-foreground">
            Every car on the floor.
            <br />
            Every minute accounted for.
          </h1>
          <p className="mt-4 max-w-md text-muted-foreground">
            Live board, digital inspections, signed customer approvals and WhatsApp updates — in one
            place.
          </p>
        </div>
      </div>

      <div className="flex items-center justify-center bg-glow px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2">
            <div className="grid h-9 w-9 place-items-center rounded-md bg-primary font-display text-lg font-bold text-primary-foreground">
              C
            </div>
            <span className="font-display text-2xl font-bold tracking-wide">ClaritAuto</span>
          </div>
          <h2 className="text-3xl font-bold">
            {mode === "signin"
              ? "Sign in"
              : mode === "signup"
                ? "Set up your shop"
                : "Reset password"}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {mode === "signup"
              ? "Creates an empty shop with a starter pipeline, bays, vendors, and inspection template. Invited staff join their shop automatically."
              : mode === "reset"
                ? "Enter your email to choose a new password."
                : next
                  ? "Sign in to continue to your requested page."
                  : "Welcome back to the floor."}
          </p>

          <form onSubmit={submit} className="mt-6 space-y-4">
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
                      Invited staff can enter their shop name; your invitation determines where you
                      join.
                    </p>
                  </div>
                )}
              </>
            )}
            <div>
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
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
                      className="text-xs text-primary hover:underline"
                      onClick={() => setMode("reset")}
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <Input
                  id="password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete={mode === "signup" ? "new-password" : "current-password"}
                  value={form.password}
                  onChange={set("password")}
                />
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

function LandingPage({ onStart, onSignIn }: { onStart: () => void; onSignIn: () => void }) {
  return (
    <main className="min-h-screen overflow-hidden bg-[#101416] text-[#f3f0e9]">
      <section className="relative isolate overflow-hidden border-b border-white/10">
        <div className="absolute inset-0 -z-20 bg-[radial-gradient(circle_at_82%_8%,rgba(240,171,58,0.2),transparent_23%),radial-gradient(circle_at_0%_38%,rgba(47,111,99,0.28),transparent_28%),linear-gradient(125deg,#101416_15%,#19211f_60%,#121719)]" />
        <div className="absolute inset-0 -z-10 opacity-[0.16] [background-image:linear-gradient(rgba(255,255,255,.12)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.12)_1px,transparent_1px)] [background-size:58px_58px] [mask-image:linear-gradient(to_bottom,black,transparent)]" />
        <nav className="mx-auto flex max-w-7xl items-center justify-between px-6 py-6 lg:px-8">
          <a href="/" className="flex items-center gap-3" aria-label="ClaritAuto home">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#f0ab3a] font-display text-xl font-bold text-[#17201e] shadow-[0_8px_24px_rgba(240,171,58,.2)]">
              C
            </span>
            <span className="font-display text-2xl font-bold tracking-wide">ClaritAuto</span>
          </a>
          <div className="flex items-center gap-3">
            <button
              onClick={onSignIn}
              className="rounded-full px-3 py-2 text-sm font-medium text-white/75 transition hover:text-white"
            >
              Sign in
            </button>
            <button
              onClick={onStart}
              className="inline-flex items-center gap-2 rounded-full bg-[#f0ab3a] px-5 py-2.5 text-sm font-bold text-[#17201e] transition hover:-translate-y-0.5 hover:bg-[#ffd080]"
            >
              Start your shop <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </nav>

        <div className="mx-auto grid max-w-7xl gap-14 px-6 pb-20 pt-14 lg:grid-cols-[1.05fr_.95fr] lg:items-center lg:px-8 lg:pb-28 lg:pt-20">
          <div className="max-w-3xl">
            <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-[#f0ab3a]/30 bg-[#f0ab3a]/10 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.16em] text-[#f7c46a]">
              <Sparkles className="h-3.5 w-3.5" /> Built for customer confidence
            </div>
            <h1 className="font-display text-[clamp(4.2rem,9vw,8.5rem)] font-bold leading-[0.78] tracking-[-0.035em] text-balance">
              Document every detail.
              <br />
              <span className="text-[#f0ab3a]">Share every step.</span>
            </h1>
            <p className="mt-9 max-w-xl text-lg leading-8 text-[#c6cac2] sm:text-xl">
              Give every vehicle a clear story—from check-in to keys back. ClaritAuto turns workshop
              updates into a customer-ready record of care.
            </p>
            <div className="mt-10 flex flex-col gap-4 sm:flex-row sm:items-center">
              <button
                onClick={onStart}
                className="group inline-flex items-center justify-center gap-2 rounded-full bg-[#f0ab3a] px-7 py-4 text-base font-bold text-[#17201e] transition hover:bg-[#ffd080]"
              >
                Create your workspace{" "}
                <ArrowRight className="h-4 w-4 transition group-hover:translate-x-1" />
              </button>
              <a
                href="#how-it-works"
                className="inline-flex items-center justify-center gap-2 rounded-full border border-white/15 px-7 py-4 text-base font-semibold text-white/90 transition hover:border-white/40 hover:bg-white/5"
              >
                See how it works <ChevronRight className="h-4 w-4" />
              </a>
            </div>
            <div className="mt-12 flex flex-wrap gap-x-8 gap-y-3 text-sm text-[#b6bdb4]">
              <span className="inline-flex items-center gap-2">
                <Check className="h-4 w-4 text-[#f0ab3a]" /> Digital inspections
              </span>
              <span className="inline-flex items-center gap-2">
                <Check className="h-4 w-4 text-[#f0ab3a]" /> Photo-backed updates
              </span>
              <span className="inline-flex items-center gap-2">
                <Check className="h-4 w-4 text-[#f0ab3a]" /> Customer approvals
              </span>
            </div>
          </div>

          <div className="relative mx-auto w-full max-w-xl lg:max-w-none">
            <div className="absolute -inset-12 -z-10 rounded-full bg-[#f0ab3a]/10 blur-3xl" />
            <div className="relative overflow-hidden rounded-[2rem] border border-white/15 bg-[#1b2421] p-3 shadow-[0_32px_100px_rgba(0,0,0,.45)]">
              <img
                src={shopFloor}
                alt="Vehicle in a professional repair workshop"
                className="h-[29rem] w-full rounded-[1.4rem] object-cover opacity-75"
              />
              <div className="absolute inset-3 rounded-[1.4rem] bg-gradient-to-t from-[#13201c] via-[#13201c]/15 to-transparent" />
              <div className="absolute inset-x-7 top-7 flex items-center justify-between rounded-full border border-white/15 bg-[#16201e]/85 px-4 py-2.5 backdrop-blur">
                <span className="font-display text-lg font-bold tracking-wide">
                  TODAY&apos;S BOARD
                </span>
                <span className="rounded-full bg-[#f0ab3a] px-2.5 py-1 text-[10px] font-bold tracking-wider text-[#17201e]">
                  LIVE
                </span>
              </div>
              <div className="absolute inset-x-7 bottom-7 grid gap-3 sm:grid-cols-[1.1fr_.9fr]">
                <div className="rounded-2xl border border-white/12 bg-[#15201d]/95 p-4 backdrop-blur-md">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-[.14em] text-[#aeb8ad]">
                        Inspection update
                      </p>
                      <p className="mt-1 font-display text-2xl font-bold">Honda City · 2481</p>
                    </div>
                    <ClipboardCheck className="h-6 w-6 text-[#f0ab3a]" />
                  </div>
                  <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/10">
                    <div className="h-full w-[74%] rounded-full bg-[#f0ab3a]" />
                  </div>
                  <p className="mt-2 text-xs text-[#d1d5ce]">12 of 16 checks documented</p>
                </div>
                <div className="rounded-2xl border border-[#f0ab3a]/30 bg-[#f0ab3a] p-4 text-[#17201e]">
                  <MessageCircleMore className="h-6 w-6" />
                  <p className="mt-5 font-display text-2xl font-bold leading-5">Update shared</p>
                  <p className="mt-2 text-xs font-medium leading-4">
                    Your customer can review photos and approve recommended work.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="how-it-works" className="mx-auto max-w-7xl px-6 py-24 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-[.75fr_1.25fr] lg:items-end">
          <div>
            <p className="label-caps text-[#f0ab3a]">A clearer kind of service</p>
            <h2 className="mt-4 font-display text-5xl font-bold leading-[.88] sm:text-6xl">
              Less chasing.
              <br />
              More certainty.
            </h2>
          </div>
          <p className="max-w-2xl text-lg leading-8 text-[#b6bdb4]">
            Your workshop already does careful work. ClaritAuto makes that care visible at every
            handoff, so your team stays aligned and your customers never have to wonder what&apos;s
            happening to their car.
          </p>
        </div>
        <div className="mt-14 grid gap-px overflow-hidden rounded-3xl border border-white/10 bg-white/10 md:grid-cols-3">
          {[
            [
              "01",
              "Capture the condition",
              "Check in vehicles, assign work, and document inspections with photos that speak for themselves.",
            ],
            [
              "02",
              "Keep the floor moving",
              "Run every repair order from one live board, with clear ownership, bays, and next actions.",
            ],
            [
              "03",
              "Bring customers along",
              "Send concise updates and collect approvals without scattered calls or confusing paper trails.",
            ],
          ].map(([number, title, copy]) => (
            <article key={number} className="group bg-[#151b19] p-8 transition hover:bg-[#1b2521]">
              <p className="font-mono text-xs text-[#f0ab3a]">{number}</p>
              <h3 className="mt-14 font-display text-3xl font-bold">{title}</h3>
              <p className="mt-4 leading-7 text-[#aeb8ad]">{copy}</p>
              <div className="mt-8 h-px w-10 bg-[#f0ab3a] transition-all group-hover:w-20" />
            </article>
          ))}
        </div>
      </section>

      <section className="border-y border-white/10 bg-[#e7e4dc] text-[#17201e]">
        <div className="mx-auto grid max-w-7xl gap-10 px-6 py-16 lg:grid-cols-[1.15fr_.85fr] lg:px-8">
          <div>
            <p className="label-caps !text-[#6d746c]">One reliable record</p>
            <h2 className="mt-4 max-w-2xl font-display text-5xl font-bold leading-[.88] sm:text-6xl">
              Professional work should feel professional to the customer.
            </h2>
          </div>
          <div className="grid gap-6 sm:grid-cols-2">
            <div className="border-l-2 border-[#f0ab3a] pl-5">
              <p className="font-display text-4xl font-bold">One view</p>
              <p className="mt-2 text-sm leading-6 text-[#56605a]">
                of each vehicle, its work, and its history.
              </p>
            </div>
            <div className="border-l-2 border-[#f0ab3a] pl-5">
              <p className="font-display text-4xl font-bold">Every proof</p>
              <p className="mt-2 text-sm leading-6 text-[#56605a]">
                kept where your team and customer need it.
              </p>
            </div>
          </div>
        </div>
      </section>

      <footer className="mx-auto flex max-w-7xl flex-col gap-8 px-6 py-10 text-sm text-[#aeb8ad] sm:flex-row sm:items-center sm:justify-between lg:px-8">
        <div className="flex items-center gap-3">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#f0ab3a] font-display font-bold text-[#17201e]">
            C
          </span>
          <span className="font-display text-lg font-bold tracking-wide text-white">
            ClaritAuto
          </span>
        </div>
        <p>Document every detail. Share every step.</p>
        <button onClick={onSignIn} className="text-white transition hover:text-[#f0ab3a]">
          Sign in <span aria-hidden="true">→</span>
        </button>
      </footer>
    </main>
  );
}
