import { cn } from "@/lib/utils";

export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("load-shape rounded-md bg-primary/10", className)}
      {...props}
    />
  );
}

export function LoadingRows({
  label,
  count = 3,
  variant = "row",
}: {
  label: string;
  count?: number;
  variant?: "row" | "vehicle" | "appointment" | "form";
}) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="min-w-0 space-y-3">
      {Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          aria-hidden="true"
          className={cn("flex items-center gap-3", {
            "min-h-12": variant === "row",
            "min-h-[136px] rounded-2xl p-3": variant === "vehicle",
            "min-h-28 p-4": variant === "appointment",
          })}
        >
          {variant === "vehicle" && (
            <Skeleton className="h-[103px] w-[66px] shrink-0 rounded-2xl" />
          )}
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-3 w-1/3" />
            <Skeleton className={variant === "form" ? "h-11 w-full rounded-xl" : "h-4 w-2/3"} />

            {(variant === "vehicle" || variant === "appointment") && (
              <Skeleton className="h-3 w-1/2" />
            )}
          </div>
          {variant !== "form" && <Skeleton className="h-7 w-12 shrink-0 rounded-full" />}
        </div>
      ))}
    </div>
  );
}
