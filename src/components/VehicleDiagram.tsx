import overhead from "@/assets/clarit-overhead.webp";

export function VehicleDiagram({ ariaLabel = "" }: { ariaLabel?: string }) {
  return (
    <img
      className="vehicle-diagram"
      src={overhead}
      alt={ariaLabel}
      width={1024}
      height={1536}
      decoding="async"
      draggable={false}
    />
  );
}
