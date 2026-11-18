import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { operate } from "@/lib/operations";

export function ActionButton({
  action,
  orderId,
  data,
  children,
  disabled = false,
  onDone,
}: {
  action: string;
  orderId?: string | null;
  data?: Record<string, unknown>;
  children: ReactNode;
  disabled?: boolean;
  onDone?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  return (
    <Button
      size="sm"
      variant="secondary"
      disabled={busy || disabled}
      onClick={async () => {
        setBusy(true);
        try {
          await operate(action, orderId, data);
          await Promise.all([
            qc.invalidateQueries({ queryKey: ["operations"] }),
            qc.invalidateQueries({ queryKey: ["board"] }),
            qc.invalidateQueries({ queryKey: ["order"] }),
            qc.invalidateQueries({ queryKey: ["dvi"] }),
            qc.invalidateQueries({ queryKey: ["staff"] }),
            qc.invalidateQueries({ queryKey: ["invites"] }),
            qc.invalidateQueries({ queryKey: ["reports"] }),
            qc.invalidateQueries({ queryKey: ["vendors"] }),
          ]);
          toast.success("Saved");
          onDone?.();
        } catch (error) {
          toast.error((error as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? "Saving…" : children}
    </Button>
  );
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
    </label>
  );
}
export function Panel({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-4 rounded-lg border bg-card p-4">
      <div>
        <h2 className="text-xl font-bold">{title}</h2>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}
export const inputClass = "min-h-9 w-full rounded-md border bg-background px-3 py-2 text-sm";
