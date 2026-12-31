import { useState, useEffect, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { updateProfile } from "@/api/shop.functions";
import { parseAppError } from "@/lib/errors";
import { ROLE_LABELS, type Role } from "@/lib/permissions";
import { Loader2, User, ShieldCheck, Mail, Building2 } from "lucide-react";

export function EditProfileDialog({
  trigger,
  open: controlledOpen,
  onOpenChange: setControlledOpen,
}: {
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const { me, refresh } = useAuth();
  const qc = useQueryClient();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;
  const setOpen = isControlled ? setControlledOpen! : setUncontrolledOpen;

  const [firstName, setFirstName] = useState(me?.firstName ?? "");
  const [lastName, setLastName] = useState(me?.lastName ?? "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setFirstName(me?.firstName ?? "");
      setLastName(me?.lastName ?? "");
    }
  }, [open, me?.firstName, me?.lastName]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!firstName.trim()) {
      return toast.error("First name is required");
    }
    setBusy(true);
    try {
      const cleanFirst = firstName.trim();
      const cleanLast = lastName.trim();
      const fullName = `${cleanFirst} ${cleanLast}`.trim();

      // 1. Update auth metadata directly with active session credentials (never requires service role)
      const { error: authError } = await supabase.auth.updateUser({
        data: {
          first_name: cleanFirst,
          last_name: cleanLast,
          full_name: fullName,
        },
      });
      if (authError) {
        console.warn("auth.updateUser warning:", authError);
      }

      // 2. Update database profile via SECURITY DEFINER RPC
      const { error: rpcError } = await supabase.rpc(
        "update_profile_name" as never,
        {
          p_first_name: cleanFirst,
          p_last_name: cleanLast,
        } as never,
      );

      // 3. Fallback to server function if RPC not yet created in remote database
      if (rpcError) {
        const res = await updateProfile({
          data: {
            firstName: cleanFirst,
            lastName: cleanLast,
          },
        });
        if (!res.ok) {
          toast.error(parseAppError(res.error).message);
          return;
        }
      }

      await refresh();
      await qc.invalidateQueries({ queryKey: ["staff"] });
      toast.success("Profile name updated successfully");
      setOpen(false);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="sm:max-w-md glass-raised border-border/60">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="grid h-8 w-8 place-items-center rounded-xl bg-primary/10 text-primary">
              <User className="h-4 w-4" />
            </div>
            <div>
              <DialogTitle className="font-display text-lg font-bold">
                Edit Profile Name
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                Update how your name appears across the workshop and customer portal.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
          {/* Identity context info */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/40 bg-card/40 p-2.5 text-xs text-muted-foreground">
            {me?.role && (
              <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 font-semibold text-primary">
                <ShieldCheck className="h-3 w-3" />
                {ROLE_LABELS[me.role as Role] ?? me.role}
              </span>
            )}
            {me?.shop?.name && (
              <span className="inline-flex items-center gap-1 font-medium text-foreground">
                <Building2 className="h-3 w-3 text-muted-foreground" />
                {me.shop.name}
              </span>
            )}
            <span className="ml-auto flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
              <Mail className="h-3 w-3" />
              {me?.email}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5 text-xs">
              <span className="font-semibold text-foreground/90">First Name</span>
              <input
                className="h-9 rounded-xl border border-border/60 bg-card/60 px-3 text-xs text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="First name"
                required
                maxLength={100}
                autoFocus
              />
            </label>

            <label className="grid gap-1.5 text-xs">
              <span className="font-semibold text-foreground/90">Last Name</span>
              <input
                className="h-9 rounded-xl border border-border/60 bg-card/60 px-3 text-xs text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="Last name"
                maxLength={100}
              />
            </label>
          </div>

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setOpen(false)}
              className="rounded-xl text-xs"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={busy || !firstName.trim()}
              className="gap-1.5 rounded-xl bg-primary text-xs font-semibold text-primary-foreground shadow-glow-primary active:scale-95"
            >
              {busy ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Saving…</span>
                </>
              ) : (
                <span>Save Profile</span>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
