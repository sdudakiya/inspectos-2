export const roles = {
  advisor: ["Service advisor", "Mira Shah", "Check-in, inspection, estimates and handover"],
  owner: ["Workshop owner", "Aarav Das", "Dispatch, bay occupancy and revenue"],
  tech: ["Technician", "Leo Park", "Approved repairs, labor and rework"],
  driver: ["Customer", "Alex Morgan", "Decisions, payment and pickup"],
  parts: ["Parts specialist", "Nina Roy", "Reserve and issue the right parts"],
  qc: ["Quality analyst", "Sam Patel", "Verify repairs or return for rework"],
} as const;
export type Role = keyof typeof roles;
export const stages = {
  intake: ["advisor", "Vehicle check-in", "Check in vehicle"],
  dispatch: ["owner", "Assign the job", "Assign to technician"],
  inspect: ["advisor", "Inspect the vehicle", "Submit inspection"],
  quote: ["advisor", "Prepare estimate", "Send to customer"],
  consent: ["driver", "Review findings", "Confirm decisions"],
  acknowledge: ["advisor", "Confirm repair scope", "Acknowledge decisions"],
  stock: ["parts", "Issue parts", "Release parts"],
  repair: ["tech", "Complete repairs", "Send for QC"],
  verify: ["qc", "Quality check", "Pass QC"],
  bill: ["advisor", "Close out the work", "Send invoice"],
  pay: ["driver", "Plan your pickup", "Pay & schedule"],
  keys: ["advisor", "Hand over the keys", "Release vehicle"],
  pickup: ["driver", "Collect your car", "Confirm pickup"],
  done: ["driver", "Visit complete", "Start another visit"],
} as const;
export type Stage = keyof typeof stages;
export const sequence = Object.keys(stages) as Stage[];
export const checks = [
  {
    name: "Front brake pads",
    part: "Front pad set",
    observation: "Pads measure 3 mm. Wear is visible on both sides.",
    price: 240,
    x: 23,
    y: 81,
  },
  {
    name: "Engine air filter",
    part: "Air filter",
    observation: "Dust is building up between the filter pleats.",
    price: 45,
    x: 24,
    y: 50,
  },
  {
    name: "Rear wiper",
    part: "Rear wiper blade",
    observation: "The blade clears the glass without streaks.",
    price: 30,
    x: 77,
    y: 46,
  },
];
export const money = (amount: number) =>
  amount.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
export function newVisit() {
  return {
    stage: "intake" as Stage,
    role: "advisor" as Role,
    customer: "Alex Morgan",
    plate: "CA 7LX 204",
    mileage: "42860",
    concern: "Squealing when braking at low speeds.",
    bay: "Bay 01",
    tech: "Leo Park",
    lines: checks.map((c) => ({
      status: "" as "" | "good" | "service",
      price: String(c.price),
      decision: "" as "" | "yes" | "no",
      issued: false,
      finished: false,
    })),
    laborStartedAt: null as number | null,
    laborMs: 0,
    check: 0,
    repairCheck: false,
    roadTest: false,
    rework: "",
    pickup: "",
    payment: "Demo card",
    keys: false,
    collected: false,
    rating: 0,
    log: [] as { stage: Stage; note: string; by: string }[],
  };
}
export type Visit = ReturnType<typeof newVisit>;
export const atLeast = (v: Visit, stage: Stage) =>
  sequence.indexOf(v.stage) >= sequence.indexOf(stage);
export function person(v: Visit, r: Role) {
  if (r === "driver") return v.customer.trim() || roles.driver[1];
  return r === "tech" ? v.tech : roles[r][1];
}
export function summary(v: Visit) {
  const quoted = v.lines.filter((l) => l.status === "service");
  const approved = quoted.filter((l) => l.decision === "yes");
  const total = approved.reduce((a, l) => a + Number(l.price), 0);
  const estimate = quoted.reduce((a, l) => a + (Number(l.price) || 0), 0);
  return { quoted, approved, total, estimate };
}
export function nextStage(v: Visit): Stage {
  if (v.stage === "acknowledge" && !summary(v).approved.length) return "bill";
  return sequence[sequence.indexOf(v.stage) + 1] ?? "done";
}
export function blocked(v: Visit) {
  const { quoted, approved } = summary(v);
  switch (v.stage) {
    case "intake":
      return !v.customer.trim() ||
        !v.plate.trim() ||
        !/^\d{1,7}$/.test(v.mileage) ||
        !v.concern.trim()
        ? "Enter a name, plate, mileage and concern."
        : "";
    case "inspect":
      return v.lines.some((l) => !l.status) ? "Record all three checks." : "";
    case "quote":
      return quoted.some((l) => !/^\d{1,4}$/.test(l.price) || Number(l.price) < 1)
        ? "Use whole dollars from 1 to 9,999."
        : "";
    case "consent":
      return quoted.some((l) => !l.decision) ? "Choose approve or decline for each repair." : "";
    case "stock":
      return approved.some((l) => !l.issued) ? "Reserve every approved part." : "";
    case "repair":
      if (v.laborStartedAt !== null) return "Stop the labor timer before sending for QC.";
      return approved.some((l) => !l.finished) ? "Mark each approved repair complete." : "";
    case "verify":
      return !v.roadTest || !v.repairCheck ? "Verify both checks to pass." : "";
    case "pay":
      return !v.pickup ? "Choose a pickup time." : "";
    case "keys":
      return !v.keys ? "Confirm the key handover." : "";
    case "pickup":
      return !v.collected ? "Confirm you received your vehicle." : "";
    default:
      return "";
  }
}
export function advance(v: Visit, fail = false): Visit {
  if (v.stage === "done" || v.role !== stages[v.stage][0]) return v;
  if (fail ? v.stage !== "verify" || !v.rework.trim() : blocked(v)) return v;
  const { approved, estimate, total } = summary(v);
  const notes: Record<Stage, string> = {
    intake: "Checked in " + v.plate,
    dispatch: v.tech + " assigned to " + v.bay,
    inspect: "Inspection submitted",
    quote: estimate ? money(estimate) + " estimate sent" : "Inspection report sent",
    consent: approved.length
      ? approved.length + " approved · " + money(total)
      : "No repairs authorized",
    acknowledge: approved.length ? "Approved work released to parts" : "No repairs released",
    stock: "Parts issued to " + v.tech,
    repair: v.rework ? "Rework complete · Ready for reinspection" : "Work completed",
    verify: fail ? "Rework requested · " + v.rework : "Quality checks passed",
    bill: "Invoice issued · " + money(total),
    pay: (total ? money(total) + " paid" : "No balance") + " · Pickup at " + v.pickup,
    keys: "Keys handed over",
    pickup: "Vehicle collected",
    done: "",
  };
  const stage = fail ? "repair" : nextStage(v);
  return {
    ...v,
    stage,
    role: stages[stage][0],
    ...(fail
      ? {
          lines: v.lines.map((l) => ({ ...l, finished: false })),
          roadTest: false,
          repairCheck: false,
        }
      : {}),
    ...(v.stage === "repair" ? { rework: "" } : {}),
    log: [...v.log, { stage: v.stage, note: notes[v.stage], by: person(v, v.role) }],
  };
}

// A role rehearsal uses its own sample order. All handoffs pass through the
// same validation and audit log as the shared walkthrough.
export function rehearse(v: Visit, role: Role): Visit {
  let job = v;
  while (job.stage !== "done" && stages[job.stage][0] !== role) {
    const actor = stages[job.stage][0];
    const draft = { ...job, role: actor };
    switch (job.stage) {
      case "inspect":
        draft.lines = job.lines.map((l, i) => ({ ...l, status: i === 2 ? "good" : "service" }));
        break;
      case "consent":
        draft.lines = job.lines.map((l) => ({
          ...l,
          decision: l.status === "service" ? "yes" : "",
        }));
        break;
      case "stock":
        draft.lines = job.lines.map((l) => ({ ...l, issued: l.decision === "yes" }));
        break;
      case "repair":
        draft.laborMs += 45 * 60 * 1000;
        draft.lines = job.lines.map((l) => ({ ...l, finished: l.decision === "yes" }));
        break;
      case "verify":
        draft.roadTest = draft.repairCheck = true;
        break;
      case "pay":
        draft.pickup = "4:30 PM";
        break;
      case "keys":
        draft.keys = true;
        break;
      case "pickup":
        draft.collected = true;
        break;
    }
    const next = advance(draft);
    if (next === draft) throw new Error("Incomplete demo handoff");
    job = next;
  }
  return { ...job, role };
}
