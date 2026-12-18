import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { operate } from "@/lib/operations";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function ActionButton({
  action,
  orderId,
  data,
  children,
  disabled = false,
  onDone,
  className,
}: {
  action: string;
  orderId?: string | null;
  data?: Record<string, unknown>;
  children: ReactNode;
  disabled?: boolean;
  onDone?: () => void;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();

  return (
    <Button
      size="sm"
      variant="secondary"
      disabled={busy || disabled}
      className={cn(
        "h-8 rounded-xl border border-border/50 text-xs font-semibold shadow-xs transition-all active:scale-95",
        className,
      )}
      onClick={async () => {
        setBusy(true);
        try {
          await operate(action, orderId, data);
          onDone?.();
          await Promise.all([
            qc.invalidateQueries({ queryKey: ["operations"] }),
            qc.invalidateQueries({ queryKey: ["service-totals"] }),
            qc.invalidateQueries({ queryKey: ["board"] }),
            qc.invalidateQueries({ queryKey: ["order"] }),
            qc.invalidateQueries({ queryKey: ["dvi"] }),
            qc.invalidateQueries({ queryKey: ["staff"] }),
            qc.invalidateQueries({ queryKey: ["invites"] }),
            qc.invalidateQueries({ queryKey: ["reports"] }),
            qc.invalidateQueries({ queryKey: ["vendors"] }),
          ]);
          toast.success("Saved");
        } catch (error) {
          if (action === "invoice")
            void qc.invalidateQueries({ queryKey: ["service-totals", orderId] });
          toast.error((error as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? (
        <span className="inline-flex items-center gap-1.5">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>Saving…</span>
        </span>
      ) : (
        children
      )}
    </Button>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1.5 text-xs">
      <span className="font-semibold text-foreground/90">{label}</span>
      {children}
    </label>
  );
}

export function Panel({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "space-y-4 rounded-2xl border border-border/60 glass p-5 shadow-glass",
        className,
      )}
    >
      <div>
        <h2 className="font-display text-lg font-bold text-foreground">{title}</h2>
        {description && (
          <p className="mt-1 text-xs text-muted-foreground leading-relaxed">{description}</p>
        )}
      </div>
      {children}
    </section>
  );
}

export const inputClass =
  "min-h-10 w-full rounded-xl border border-border/60 bg-card/60 px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-50 transition-all";
