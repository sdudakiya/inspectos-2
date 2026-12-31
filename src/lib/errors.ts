export interface AppErrorInfo {
  code: string;
  message: string;
  retryAfterSeconds?: number;
  currentVersion?: number;
}

const FRIENDLY: Record<string, string> = {
  QC_RECHECK_REQUIRED: "A quality analyst must record a fresh pass in Work & QC after rework.",
  REWORK_REQUIRED: "Return the affected task for rework and complete it before passing QC.",
  ALREADY_COLLECTED: "This vehicle has already been collected.",
  OUTSTANDING_BALANCE: "Settle the outstanding invoice balance before confirming key handover.",
  HANDOVER_RETRY: "The order or invoice is being updated. Try confirming handover again.",
  ARRIVAL_REQUIRED: "Mark the customer as arrived before recording handover.",
  ORDER_NOT_READY: "Finish the repair and quality checks before handover.",
  PICKUP_EXISTS: "A pickup already exists. Reschedule the existing appointment.",
  MODULE_DISABLED: "New activity is disabled for this feature.",
  WORK_NOT_AUTHORIZED:
    "Customer approval and advisor acknowledgment are required before repair work.",
  WORK_INCOMPLETE: "Complete all approved repair tasks before quality control.",
  NO_ACTIVE_REPAIR: "Start or resume an approved repair before starting the labor clock.",
  LABOR_RUNNING: "Stop the running labor clock first.",
  SLOT_FULL: "This time is full or the selected bay is already booked.",
  COOLDOWN_ACTIVE: "Just changed — wait a moment before moving it again.",
  PARTS_VENDOR_REQUIRED: "Pick a parts vendor for this status.",
  QC_SIGNOFF_REQUIRED: "Quality control sign-off is required to complete this order.",
  DVI_REQUIRED: "The inspection must be approved by the customer first.",
  STALE_VERSION: "Someone else just updated this order. The board has been refreshed.",
  ALREADY_IN_STATUS: "The order is already in that status.",
  ORDER_ARCHIVED: "This order is archived.",
  REOPEN_NOT_ALLOWED: "Only an owner can reopen a completed order.",
  BAY_OCCUPIED: "That bay is already occupied.",
  ADVISOR_REQUIRED: "Choose an active service advisor with inspection access.",
  ORDER_CLOSED: "Reopen this order before recording more work.",
  TECHNICIAN_REQUIRED: "Assign a technician before starting work.",
  DVI_NOT_SENT: "Send the inspection to the customer before moving on.",
  FORBIDDEN: "You don't have permission to do that.",
  PORTAL_LINK_INVALID: "This link is not valid or has expired.",
  PORTAL_ALREADY_AUTHORIZED: "This inspection has already been authorized.",
  APPOINTMENT_DURATION_EXCEEDED:
    "Appointments cannot exceed 12 hours. For multi-day visits, check in the vehicle on the Board.",
};

/** Parses errors raised by database functions: message = CODE, details = text, hint = JSON extras. */
export function parseAppError(err: unknown): AppErrorInfo {
  const e = (err ?? {}) as { message?: string; details?: string; hint?: string };
  const raw = e.message ?? "Something went wrong";

  // Check for Postgres constraint violations
  if (raw.includes("appointments_check")) {
    return {
      code: "APPOINTMENT_DURATION_EXCEEDED",
      message:
        "Appointments cannot exceed 12 hours (same-day slot). For multi-day vehicle visits, please check in the vehicle as a Repair Order on the Board.",
    };
  }
  if (raw.includes("violates check constraint")) {
    return {
      code: "VALIDATION_FAILED",
      message: e.details ?? "The submitted information did not pass validation requirements.",
    };
  }

  const code = /^[A-Z_]+$/.test(raw) ? raw : "INTERNAL";
  let extra: Record<string, unknown> = {};
  if (e.hint) {
    try {
      extra = JSON.parse(e.hint);
    } catch {
      extra = {};
    }
  }
  const message =
    code === "INTERNAL"
      ? raw
      : e.details && !FRIENDLY[code]
        ? e.details
        : (FRIENDLY[code] ?? e.details ?? raw);
  return {
    code,
    message: code === "BAY_OCCUPIED" && e.details ? e.details : message,
    ...(typeof extra["retryAfterSeconds"] === "number"
      ? { retryAfterSeconds: extra["retryAfterSeconds"] }
      : {}),
    ...(typeof extra["currentVersion"] === "number"
      ? { currentVersion: extra["currentVersion"] }
      : {}),
  };
}
