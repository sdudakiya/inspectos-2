type VehiclePlaceholderProps = {
  className?: string;
  ariaLabel?: string;
};

/** Original SVG vehicle mark used when no licensed vehicle artwork is available. */
export function VehiclePlaceholder({ className, ariaLabel }: VehiclePlaceholderProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 240 420"
      role={ariaLabel ? "img" : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
      focusable="false"
    >
      <rect x="42" y="20" width="156" height="380" rx="70" fill="#d9e5ec" />
      <rect x="58" y="72" width="124" height="102" rx="38" fill="#28485a" opacity="0.9" />
      <path d="M68 190h104l16 86H52l16-86Z" fill="#f3f6f8" />
      <rect x="58" y="286" width="124" height="64" rx="26" fill="#28485a" opacity="0.9" />
      <path
        d="M42 112h-14v52h14m156-52h14v52h-14M42 278h-14v48h14m156-48h14v48h-14"
        fill="none"
        stroke="#9db2bf"
        strokeWidth="8"
        strokeLinecap="round"
      />
      <path
        d="M74 42h92M74 378h92"
        stroke="#ffffff"
        strokeWidth="5"
        strokeLinecap="round"
        opacity="0.8"
      />
      <circle cx="82" cy="238" r="7" fill="#ff7055" />
      <circle cx="158" cy="238" r="7" fill="#ff7055" />
    </svg>
  );
}
