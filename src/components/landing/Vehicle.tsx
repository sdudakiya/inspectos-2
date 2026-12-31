import { useId } from "react";
import coupe from "@/assets/clarit-coupe.webp";
import exploded from "@/assets/clarit-exploded.webp";

// Boundaries run through the transparent gaps in the 1448 × 1086 artwork.
// The offsets place each component near its mount before it separates.
const parts = [
  [
    "frame",
    55,
    -215,
    "90,612 620,610 781,548 1084,482 1100,590 1140,748 1094,788 997,793 950,1080 859,1080 857,836 677,838 612,945 90,945",
  ],
  ["wheel-front", -46, -266, "612,945 677,838 857,836 859,1086 612,1086"],
  ["wheel-rear", 60, -338, "950,1086 997,793 1094,788 1290,766 1290,1086"],
  [
    "shell",
    0,
    153,
    "100,395 292,381 399,319 419,163 583,87 1245,50 1218,325 1130,424 1084,482 781,548 620,610 90,612",
  ],
  ["door", -345, 90, "1084,482 1130,424 1218,325 1290,210 1448,210 1448,710 1140,710 1100,590"],
  ["engine", 143, 225, "60,152 285,150 414,160 399,319 292,381 100,395"],
  ["hood", 102, 450, "0,0 610,0 564,80 414,154 285,150 60,152 0,152"],
] as const;

function ease(value: number) {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

export function Vehicle({ progress }: { progress: number }) {
  const id = useId();
  const open = ease(progress);
  const reveal = ease((progress - 0.08) / 0.24);
  return (
    <svg
      viewBox="0 0 1448 1086"
      className="vehicle"
      role="img"
      aria-label={
        progress === 0
          ? "Assembled blue coupe"
          : "Blue coupe showing the engine, door, chassis and wheels"
      }
    >
      <defs>
        <image id={id} href={exploded} width="1448" height="1086" />
        {parts.map(([key, , , points]) => (
          <clipPath key={key} id={id + key}>
            <polygon points={points} />
          </clipPath>
        ))}
      </defs>
      {progress > 0 && progress < 1 && (
        <g opacity={reveal}>
          {parts.map(([key, x, y]) => (
            <use
              key={key}
              href={"#" + id}
              clipPath={`url(#${id + key})`}
              transform={`translate(${x * (1 - open)} ${y * (1 - open)})`}
            />
          ))}
        </g>
      )}
      {progress === 1 && <use href={"#" + id} />}
      <image
        href={coupe}
        width="1448"
        height="1086"
        opacity={1 - reveal}
        transform={`translate(${165 * open} ${116 * open}) scale(${1 - 0.23 * open})`}
      />
    </svg>
  );
}
