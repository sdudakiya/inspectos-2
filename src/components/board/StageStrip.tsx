import { Check, Circle, SkipForward } from "lucide-react";
import { memo, useEffect, useRef, type CSSProperties } from "react";
import type { Status } from "@/lib/shop-data";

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
  onSelect,
  canMove,
  canReopen,
}: {
  stages: Status[];
  activeId: string | null;
  transitions?: { from: string; to: string }[];
  onSelect: (stage: Status, trigger: HTMLButtonElement) => void;
  canMove: boolean;
  canReopen: boolean;
}) {
  const stripRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    function revealCurrentStage() {
      if (!strip || strip.scrollWidth <= strip.clientWidth) return;
      const active = strip.querySelector<HTMLElement>('[aria-current="step"]');
      if (!active) return;
      const offset = active.getBoundingClientRect().left - strip.getBoundingClientRect().left;
      strip.scrollLeft += offset - (strip.clientWidth - active.offsetWidth) / 2;
    }
    revealCurrentStage();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(revealCurrentStage);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [activeId, stages]);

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

  const current = activeId ? stages[positions.get(activeId) ?? -1] : undefined;
  if (!current) return <p className="text-xs text-muted-foreground">Current stage unavailable</p>;
  const next = stages.find((stage) => stage.step_order > current.step_order);

  return (
    <ol
      ref={stripRef}
      aria-label="Stage progress"
      tabIndex={0}
      className="board-stage-strip flex w-full items-center overflow-x-auto"
    >
      {stages.map((stage) => {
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
        const blocked = stage.step_order > current.step_order && stage.id !== next?.id;
        const enabled =
          canMove && (!current.is_terminal || canReopen) && state !== "current" && !blocked;
        const description = blocked ? label + " · Complete the prior stage first" : label;
        return (
          <li key={stage.id} className="shrink-0">
            <button
              type="button"
              disabled={!enabled}
              onClick={(event) => onSelect(stage, event.currentTarget)}
              aria-current={state === "current" ? "step" : undefined}
              title={stage.label + " · " + description}
              className="board-stage-step board-stage-arrow relative isolate inline-flex min-h-11 max-w-44 items-center gap-1 text-xs leading-tight font-semibold"
              data-state={state}
              data-next={stage.id === next?.id && enabled}
              style={{ "--stage-color": color } as CSSProperties}
            >
              {state === "current" && <Circle size={7} fill="currentColor" aria-hidden />}
              {state === "visited" && <Check size={11} className="shrink-0" aria-hidden />}
              {state === "skipped" && <SkipForward size={11} className="shrink-0" aria-hidden />}
              <span className="min-w-0 truncate" aria-hidden>
                {SHORT_LABEL[stage.label] ?? stage.label}
              </span>
              <span className="sr-only">
                {stage.label}, {description}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
});
