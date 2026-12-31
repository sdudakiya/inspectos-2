import { useState } from "react";
import { toast } from "sonner";
import { Switch } from "./switch";

// Keep speculative state local. Permission and workflow checks always use confirmed data.
export function OptimisticSwitch({
  label,
  checked,
  save,
  disabled,
  showLabel,
}: {
  label: string;
  disabled?: boolean;
  showLabel?: boolean;
  checked: boolean;
  save: (value: boolean) => Promise<void>;
}) {
  const [pending, setPending] = useState<boolean | null>(null);
  const control = (
    <Switch
      aria-label={label}
      checked={pending ?? checked}
      disabled={disabled || pending !== null}
      aria-busy={pending !== null}
      onCheckedChange={async (value) => {
        setPending(value);
        try {
          await save(value);
        } catch {
          toast.error(`Couldn’t save “${label}”. The switch was reset. Try again.`);
        } finally {
          setPending(null);
        }
      }}
    />
  );
  return showLabel ? (
    <label className="flex min-h-12 items-center justify-between gap-2 border-b">
      {label}
      {control}
    </label>
  ) : (
    control
  );
}
