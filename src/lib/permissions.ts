// Mirrors public.app_role_permissions / public.role_permissions() in the database.
// The database is the enforcement point; this static copy provides metadata and defaults.
export type Role =
  | "app_manager"
  | "mso_admin"
  | "owner"
  | "advisor"
  | "technician"
  | "quality_analyst"
  | "parts_specialist";

export type Permission =
  | "board.view"
  | "ro.create"
  | "ro.transition"
  | "ro.reopen"
  | "ro.archive"
  | "ro.assign_bay"
  | "dvi.view"
  | "repair.perform"
  | "dvi.edit"
  | "dvi.send"
  | "qc.signoff"
  | "messages.view"
  | "messages.send"
  | "customers.consent"
  | "parts.manage"
  | "settings.shop"
  | "settings.pipeline"
  | "staff.manage"
  | "reports.shop"
  | "reports.mso"
  | "roles.manage";

const advisor: Permission[] = [
  "board.view",
  "ro.create",
  "ro.transition",
  "ro.assign_bay",
  "ro.archive",
  "dvi.view",
  "dvi.edit",
  "dvi.send",
  "messages.view",
  "messages.send",
  "customers.consent",
  "reports.shop",
];
const technician: Permission[] = ["board.view", "ro.transition", "dvi.view", "repair.perform"];
const quality: Permission[] = ["board.view", "dvi.view", "qc.signoff"];
const parts: Permission[] = ["board.view", "parts.manage", "ro.transition"];
const owner: Permission[] = [
  ...new Set<Permission>([
    ...advisor,
    ...technician,
    ...quality,
    ...parts,
    "ro.reopen",
    "staff.manage",
    "settings.shop",
    "settings.pipeline",
  ]),
];
const mso: Permission[] = [...owner, "reports.mso"];
const appManager: Permission[] = [...mso, "roles.manage"];

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  app_manager: new Set(appManager),
  mso_admin: new Set(mso),
  owner: new Set(owner),
  advisor: new Set(advisor),
  technician: new Set(technician),
  quality_analyst: new Set(quality),
  parts_specialist: new Set(parts),
};

export const workshopHome = (role: Role) =>
  ["advisor", "technician", "quality_analyst", "parts_specialist"].includes(role)
    ? "/work"
    : "/board";

export const can = (role: Role | null | undefined, p: Permission): boolean =>
  !!role && ROLE_PERMISSIONS[role].has(p);

export const ROLE_LABELS: Record<Role, string> = {
  app_manager: "Application manager",
  mso_admin: "MSO admin",
  owner: "Owner",
  advisor: "Service advisor",
  technician: "Technician",
  quality_analyst: "Quality analyst",
  parts_specialist: "Parts specialist",
};

export const CONFIGURABLE_ROLES: Role[] = [
  "mso_admin",
  "owner",
  "advisor",
  "technician",
  "quality_analyst",
  "parts_specialist",
];

export const PERMISSION_CATALOG: {
  key: Permission;
  group: string;
  label: string;
  description: string;
  appManagerOnly?: boolean;
}[] = [
  {
    key: "board.view",
    group: "Floor & Orders",
    label: "View live board",
    description: "Access the shop floor board and repair orders",
  },
  {
    key: "ro.create",
    group: "Floor & Orders",
    label: "Check in & schedule",
    description: "Check in vehicles, book appointments, edit customer email",
  },
  {
    key: "ro.transition",
    group: "Floor & Orders",
    label: "Move order status",
    description: "Transition repair order workflow stages and request parts",
  },
  {
    key: "ro.assign_bay",
    group: "Floor & Orders",
    label: "Assign bays & staff",
    description: "Assign technicians, service advisors, and bays; manage BayWatch",
  },
  {
    key: "ro.archive",
    group: "Floor & Orders",
    label: "Archive orders",
    description: "Archive completed or closed repair orders",
  },
  {
    key: "ro.reopen",
    group: "Floor & Orders",
    label: "Reopen closed orders",
    description: "Reopen terminal repair orders and correct check-in identity",
  },
  {
    key: "dvi.view",
    group: "Inspections & QC",
    label: "View inspections",
    description: "Read DVI checklists, findings, photos, and vehicle history",
  },
  {
    key: "dvi.edit",
    group: "Inspections & QC",
    label: "Perform inspections",
    description: "Record advisor findings, photos and inspection submissions",
  },
  {
    key: "repair.perform",
    group: "Repairs",
    label: "Perform approved repairs",
    description: "Work on assigned repairs, record labor and complete rework",
  },
  {
    key: "dvi.send",
    group: "Inspections & QC",
    label: "Review & publish estimates",
    description: "Approve submitted inspections, share portal links, acknowledge approvals",
  },
  {
    key: "qc.signoff",
    group: "Inspections & QC",
    label: "Quality control sign-off",
    description: "Record QC pass or failure outcomes",
  },
  {
    key: "messages.view",
    group: "Customer Comms",
    label: "View customer messages",
    description: "Read WhatsApp history, customer inquiries, and follow-ups",
  },
  {
    key: "messages.send",
    group: "Customer Comms",
    label: "Send customer updates",
    description: "Send WhatsApp templates, post portal updates, reply & manage follow-ups",
  },
  {
    key: "customers.consent",
    group: "Customer Comms",
    label: "Manage WhatsApp consent",
    description: "Record customer WhatsApp opt-in or opt-out",
  },
  {
    key: "parts.manage",
    group: "Parts & Inventory",
    label: "Manage parts & stock",
    description: "Order/receive/return parts, adjust stock, register suppliers",
  },
  {
    key: "reports.shop",
    group: "Reports & Billing",
    label: "Shop reports & billing",
    description: "View shop performance, service history, invoices, and payments",
  },
  {
    key: "reports.mso",
    group: "Reports & Billing",
    label: "Compare branches (MSO)",
    description: "View cross-branch performance comparisons in Reports",
  },
  {
    key: "staff.manage",
    group: "Administration",
    label: "Manage staff & branches",
    description: "Invite/deactivate staff, change staff roles, create/switch branches",
  },
  {
    key: "settings.shop",
    group: "Administration",
    label: "Shop configuration",
    description: "Edit shop profile, bays, parts vendors, and DVI templates",
  },
  {
    key: "settings.pipeline",
    group: "Administration",
    label: "Pipeline configuration",
    description: "Customize workflow status pipeline steps and guards",
  },
  {
    key: "roles.manage",
    group: "Platform Access",
    label: "Role access management",
    description: "Configure global permissions per role (locked to Application Manager)",
    appManagerOnly: true,
  },
];
