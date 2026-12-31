import { ArrowLeft, ArrowRight } from "lucide-react";
import { VehiclePlaceholder } from "@/components/VehiclePlaceholder";

const areas = [
  {
    label: "Rear wheels",
    pattern: /rear.*(brake|rotor|pad|tyre|tire|wheel|suspension)/i,
    x: 78,
    y: 84,
  },
  { label: "Rear", pattern: /rear|tail|trunk|exhaust|boot/i, x: 83, y: 53 },
  {
    label: "Under the hood",
    pattern: /engine|fluid|belt|radiator|coolant|filter|battery|oil|under.?hood/i,
    x: 24,
    y: 50,
  },
  {
    label: "Wheels and brakes",
    pattern: /brake|rotor|pad|tyre|tire|wheel|suspension|tread/i,
    x: 22,
    y: 84,
  },
  { label: "Cabin", pattern: /cabin|interior|seat|steering|dash|air conditioning/i, x: 51, y: 50 },
  {
    label: "Body and glass",
    pattern: /exterior|glass|mirror|door|body|outside|window/i,
    x: 57,
    y: 87,
  },

  { label: "Front", pattern: /headlight|front|wiper|windshield/i, x: 13, y: 44 },
];
export function VehicleGuide({
  steps,
  index,
  onSelect,
}: {
  steps: { category: string; title: string; checked: boolean }[];
  index: number;
  onSelect: (index: number) => void;
}) {
  const current = steps[index]!;
  const completed = steps.filter((step) => step.checked).length;
  const area =
    areas.find((a) => a.pattern.test(current.title)) ??
    areas.find((a) => a.pattern.test(current.category));
  return (
    <div className="guide">
      <div className="guide-art">
        <VehiclePlaceholder
          className="vehicle-placeholder"
          ariaLabel={
            area
              ? `Vehicle diagram highlighting ${area.label.toLowerCase()}`
              : "Top view of vehicle"
          }
        />
        {area && (
          <span
            className="guide-position"
            style={{ transform: `translate(${area.x}%,${area.y}%)` }}
          >
            <span key={index} className="guide-pin" title={area.label} />
          </span>
        )}
      </div>
      <div className="guide-head">
        <div className="flex items-center justify-between gap-2">
          <button
            aria-label="Previous check"
            disabled={index === 0}
            onClick={() => onSelect(index - 1)}
          >
            <ArrowLeft size={20} />
          </button>
          <select
            aria-label="Choose inspection check"
            value={index}
            onChange={(event) => onSelect(Number(event.target.value))}
          >
            {steps.map((s, i) => (
              <option key={i} value={i}>
                {i + 1} / {steps.length} · {s.category} · {s.title}
                {s.checked ? " ✓" : ""}
              </option>
            ))}
          </select>
          <button
            aria-label="Next check"
            disabled={index === steps.length - 1}
            onClick={() => onSelect(index + 1)}
          >
            <ArrowRight size={20} />
          </button>
        </div>
        <div className="mt-3 flex items-center gap-3 text-xs font-semibold text-muted-foreground">
          <progress
            aria-label="Inspection progress"
            className="flex-1 min-w-0"
            value={completed}
            max={steps.length}
          />
          <span role="status">
            <span key={completed} className="amount-change inline-block">
              {completed}
            </span>{" "}
            of {steps.length} checked
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 mt-3 min-h-11">
          <h3 aria-live="polite" className="text-xl font-bold">
            {current.category}
          </h3>
          {completed < steps.length && current.checked && (
            <button
              type="button"
              className="next-unchecked"
              onClick={() => {
                const next = steps.findIndex((step, i) => i > index && !step.checked);
                onSelect(next < 0 ? steps.findIndex((step) => !step.checked) : next);
              }}
            >
              Next unchecked item <ArrowRight size={16} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
