import { ArrowRight, Check, Circle, SkipForward } from "lucide-react";
import { memo, type CSSProperties } from "react";
import type { Status } from "@/lib/shop-data";
import { cn } from "@/lib/utils";

const SHORT_LABEL: Record<string, string> = {
  "Appointment Booked": "Booked",
  "Checked In / Intake": "Intake",
  "Digital Inspection (DVI)": "Inspection",
  "Waiting on Parts": "Parts",
  "In Progress (Active Labor)": "Repair",
  "Quality Control / Road Test": "QC",
  "Vehicle Ready / Invoiced": "Ready",
};

const STATE_LABEL = {
  current: "Current stage",
  visited: "Previously reached",
  skipped: "Skipped",
  inactive: "Inactive",
};

export const StageStrip = memo(function StageStrip({
  stages,
  activeId,
  transitions,
}: {
  stages: Status[];
  activeId: string | null;
  transitions?: { from: string; to: string }[];
}) {
  const positions = new Map(stages.map((stage, index) => [stage.id, index]));
  const visited = new Set<string>();
  const skipped = new Set<string>();
  for (const { from, to } of transitions ?? []) {
    visited.add(from);
    visited.add(to);
    const start = positions.get(from);
    const end = positions.get(to);
    if (start !== undefined && end !== undefined)
      for (const stage of stages.slice(start + 1, end)) skipped.add(stage.id);
  }

  if (!activeId || !positions.has(activeId))
    return <p className="text-xs text-muted-foreground">Current stage unavailable</p>;

  return (
    <ol
      aria-label="Stage progress"
      className="board-stage-strip flex flex-wrap items-center gap-y-1"
    >
      {stages.map((stage, index) => {
        const state =
          activeId === stage.id
            ? "current"
            : visited.has(stage.id)
              ? "visited"
              : skipped.has(stage.id)
                ? "skipped"
                : "inactive";
        const label = STATE_LABEL[state];
        const color = /^#[0-9a-f]{6}$/i.test(stage.color_hex) ? stage.color_hex : "var(--primary)";
        return (
          <li key={stage.id} className="flex min-w-0 max-w-full items-center">
            {index > 0 && (
              <ArrowRight
                aria-hidden
                strokeWidth={1.5}
                className={cn(
                  "board-stage-arrow mx-0.5 size-3 shrink-0 text-muted-foreground",
                  state === "current" && "board-stage-arrow-current text-foreground",
                )}
              />
            )}
            <span
              aria-current={state === "current" ? "step" : undefined}
              title={stage.label + " · " + label}
              className="board-stage-step inline-flex min-w-0 items-center gap-1 rounded-md border px-1.5 py-1 text-xs leading-tight font-medium"
              data-state={state}
              style={{ "--stage-color": color } as CSSProperties}
            >
              {state === "current" && <Circle size={7} fill="currentColor" aria-hidden />}
              {state === "visited" && <Check size={11} className="shrink-0" aria-hidden />}
              {state === "skipped" && <SkipForward size={11} className="shrink-0" aria-hidden />}
              <span className="min-w-0 break-words" aria-hidden>
                {SHORT_LABEL[stage.label] ?? stage.label}
              </span>
              <span className="sr-only">
                {stage.label}, {label}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
});
