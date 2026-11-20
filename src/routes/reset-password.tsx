import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth-context";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ArrowLeft, KeyRound, ShieldCheck } from "lucide-react";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "Choose a new password — ClaritAuto" },
      { name: "description", content: "Set a new password for your ClaritAuto account." },
      { property: "og:title", content: "Choose a new password — ClaritAuto" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:description", content: "Set a new password for your ClaritAuto account." },
    ],
  }),
  component: ResetPassword,
});

function ResetPassword() {
  const navigate = useNavigate();
  const { passwordLink, loading, me } = useAuth();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!passwordLink) return;
    if (password !== confirmPassword) {
      return toast.error("Passwords do not match.");
    }
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success("Password updated successfully.");
    navigate({ to: me?.shop ? "/board" : "/customer" });
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-glow px-4 py-8 safe-top safe-bottom">
      <div className="w-full max-w-sm rounded-2xl border border-border/60 glass p-6 shadow-glass space-y-5 animate-slide-up">
        {/* Branding */}
        <div className="flex items-center gap-2.5">
          <div className="grid h-8 w-8 place-items-center rounded-lg bg-primary font-display font-bold text-sm text-primary-foreground shadow-glow-primary">
            C
          </div>
          <span className="font-display text-base font-bold text-foreground">ClaritAuto</span>
        </div>

        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            Set New Password
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {passwordLink
              ? "Enter a new password for your account."
              : "Use the password link from your email to continue."}
          </p>
        </div>

        {loading ? (
          <p role="status">Checking your password link…</p>
        ) : !passwordLink ? (
          <div className="space-y-3">
            <p role="status">This password link is missing or expired.</p>
            <Link to="/" search={{ reset: true }} className="font-semibold text-primary underline">
              Request a new reset link
            </Link>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="pw" className="text-xs font-semibold text-foreground">
                New Password
              </Label>
              <Input
                id="pw"
                type="password"
                minLength={8}
                required
                placeholder="Minimum 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-10 rounded-xl border-border/60 bg-card/60 text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pw-confirm" className="text-xs font-semibold text-foreground">
                Confirm New Password
              </Label>
              <Input
                id="pw-confirm"
                type="password"
                minLength={8}
                required
                placeholder="Re-enter password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="h-10 rounded-xl border-border/60 bg-card/60 text-xs"
              />
            </div>

            <Button
              type="submit"
              className="w-full h-10 rounded-xl bg-primary text-xs font-semibold text-primary-foreground shadow-glow-primary transition-all active:scale-95"
              disabled={busy || password.length < 8}
            >
              {busy ? "Updating Password…" : "Save New Password"}
            </Button>

            <div className="pt-2 text-center">
              <Link
                to="/"
                className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Return to sign in
              </Link>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
