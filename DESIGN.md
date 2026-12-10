# ClaritAuto workshop UI

## Direction

Clean industrial workshop. Staff use this application to check in vehicles, coordinate inspections, obtain approvals, complete repairs, and hand vehicles back. Screens prioritize scanning and dependable task completion.

## Foundations

- IBM Plex Sans carries headings, body copy, labels, and controls. JetBrains Mono is reserved for repair-order numbers, plates, durations, and other identifiers.
- Main headings use 24–30px type; section titles 14–18px; body and controls 14px; compact operational metadata 12px. Use weight and space before adding color.
- Keep the five existing theme choices. Use opaque surfaces and subtle depth. Daylight Workshop uses warm neutral surfaces and a restrained copper action color.
- Primary color identifies actions and selection. Green, amber, red, and blue identify meaningful operational state, with text labels alongside color.
- Use the existing radius tokens, consistent borders, visible keyboard focus, and reduced-motion support. Avoid decorative glow and blur on operational panels.

## Application shell

Desktop navigation starts expanded and remembers the user's choice. Collapsed links retain accessible names. Mobile keeps the established bottom navigation. A skip link moves keyboard users directly to the main content.

## Workshop board

Preserve pipeline order and all existing order actions. Compact empty desktop stages to make room for active work. The stage navigator shows loaded counts and jumps to the selected lane. Search, visit filters, and mobile lane toggles expose names and state to assistive technology.

Repair-order cards separate the identifier, customer, vehicle, concern, and operational state. Update status is always visible. Urgency lives in the labeled pickup badge rather than a full card of warning decoration. Customer decision and work links retain their original destinations.

## Guardrails

Keep permission checks, tenant boundaries, SQL mutation functions, workflow order, versioning, and customer approval rules intact. Status dialogs retain their viewport-capped scrolling body and fixed actions. Do not add 3D or marketing choreography to task screens.

## Skill sources

Pinned installation sources are recorded in docs/implementation/design-skills.json. The initial pass draws from Impeccable's Operate guidance, TasteSkill's consistent visual systems, Awesome Design's enterprise hierarchy, and Playwright browser verification. img2threejs is installed for future reference-based 3D work and is not used by the workshop interface.
