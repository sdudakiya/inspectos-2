"use client";

import { useState, useRef, useEffect, type ReactNode } from "react";
import {
  ArrowRight,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  History,
  RotateCcw,
  X,
  ClipboardList,
  Store,
  Wrench,
  KeyRound,
  Package,
  ClipboardCheck,
  Star,
  CheckCircle2,
  Clock3,
  ReceiptText,
} from "lucide-react";
import { useNow, formatDuration } from "@/lib/time";
import { VehiclePlaceholder } from "@/components/VehiclePlaceholder";
import {
  roles,
  stages,
  checks,
  newVisit,
  advance,
  summary,
  nextStage,
  rehearse,
  person,
  sequence,
  blocked,
  money,
  atLeast,
  type Visit,
  type Role,
} from "./visit";
import "./demo.css";

const icons = {
  advisor: ClipboardList,
  owner: Store,
  tech: Wrench,
  driver: KeyRound,
  parts: Package,
  qc: ClipboardCheck,
};
const storageKey = "claritauto:practice-visit:2";
function restore(mode: Role | null): Visit {
  try {
    const raw = sessionStorage.getItem(mode ? storageKey + mode : storageKey);
    if (raw) {
      const visit = JSON.parse(raw) as Visit;
      if (
        sequence.includes(visit.stage) &&
        Object.hasOwn(roles, visit.role) &&
        visit.lines.length === checks.length
      )
        return visit;
    }
  } catch {
    /* Local files and private browsing may block storage. */
  }
  return mode ? rehearse(newVisit(), mode) : newVisit();
}
function LaborTimer({ v, patch }: { v: Visit; patch: (change: Partial<Visit>) => void }) {
  const now = useNow();
  const start = v.laborStartedAt;
  const elapsed = (time: number) => v.laborMs + (start == null ? 0 : Math.max(0, time - start));
  return (
    <div className="wd-total">
      <span>
        Labor · <b role="timer">{formatDuration(elapsed(now) / 1000)}</b>
      </span>
      <button
        type="button"
        className="wd-text"
        onClick={() =>
          patch(
            start == null
              ? { laborStartedAt: Date.now() }
              : { laborStartedAt: null, laborMs: elapsed(Date.now()) },
          )
        }
      >
        {start == null ? (v.laborMs ? "Resume labor" : "Start labor") : "Stop labor"}
      </button>
    </div>
  );
}
function Toggle({
  checked,
  change,
  children,
}: {
  checked: boolean;
  change: (value: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="wd-toggle">
      <input type="checkbox" checked={checked} onChange={(e) => change(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}
function Options({
  label,
  items,
  current,
  choose,
}: {
  label: string;
  items: string[];
  current: string;
  choose: (value: string) => void;
}) {
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="wd-options">
        {items.map((s) => (
          <button key={s} aria-pressed={current === s} onClick={() => choose(s)}>
            {s}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
function Trail({ visit }: { visit: Visit }) {
  return (
    <ol className="wd-trail">
      {visit.log.length === 0 && <li>Waiting for vehicle check-in</li>}
      {visit.log
        .slice()
        .reverse()
        .map((event, i) => (
          <li key={i}>
            <Check size={15} />
            <div>
              {event.note}
              <small>
                {event.by} · {roles[stages[event.stage][0]][0]}
              </small>
            </div>
          </li>
        ))}
    </ol>
  );
}
function Receipt({ visit: v }: { visit: Visit }) {
  const { total, approved } = summary(v);
  return (
    <div className="wd-receipt">
      <div>
        <strong>RO #2048</strong>
        <span>{v.plate}</span>
      </div>
      <div>
        <span>Inspection</span>
        <b>$0</b>
      </div>
      {v.lines.map(
        (l, i) =>
          l.status === "service" && (
            <div key={i}>
              <span>{checks[i]!.name}</span>
              <b>{l.decision === "yes" ? money(Number(l.price)) : "Declined"}</b>
            </div>
          ),
      )}
      {!approved.length && <p>No repair charges.</p>}
      <div className="wd-total">
        <strong>{atLeast(v, "keys") ? "Paid" : "Total due"}</strong>
        <strong>{money(total)}</strong>
      </div>
      {atLeast(v, "keys") && (
        <small>
          {total ? v.payment + " · " : ""}Pickup at {v.pickup}
        </small>
      )}
    </div>
  );
}
function Roadmap({ visit: v, forRole }: { visit: Visit; forRole?: Role }) {
  return (
    <ol className="wd-road">
      {sequence
        .slice(0, -1)
        .filter((s) => !forRole || stages[s][0] === forRole)
        .map((s) => {
          const [role, title] = stages[s];
          const state =
            v.stage === s
              ? "Current"
              : !atLeast(v, s)
                ? "Upcoming"
                : v.log.some((e) => e.stage === s)
                  ? "Complete"
                  : "Skipped";
          return (
            <li key={s} data-progress={state} aria-current={v.stage === s ? "step" : undefined}>
              <span>{state === "Complete" ? <Check size={15} /> : sequence.indexOf(s) + 1}</span>
              <div>
                {title}
                <small>
                  {forRole ? state : roles[role][0] + (state === "Skipped" ? " · Skipped" : "")}
                </small>
              </div>
            </li>
          );
        })}
    </ol>
  );
}

function Overview({ visit: v }: { visit: Visit }) {
  const { total } = summary(v);
  return (
    <>
      <div className="wd-stats">
        <div>
          <small>Bay</small>
          <b>{v.stage === "done" ? "Free" : atLeast(v, "inspect") ? v.bay : "Unassigned"}</b>
        </div>
        <div>
          <small>{atLeast(v, "keys") ? "Collected" : "Authorized"}</small>
          <b>{atLeast(v, "acknowledge") ? money(total) : "Pending"}</b>
        </div>
      </div>
      <p>
        {v.customer} · {v.plate} · {v.mileage} mi
      </p>
      <div className="wd-note">{v.concern}</div>
      {atLeast(v, "bill") && <Receipt visit={v} />}
      <h3>Visit history</h3>
      <Trail visit={v} />
    </>
  );
}

const desks = {
  owner: "Shop performance",
  tech: "My workbench",
  advisor: "Service desk",
  driver: "My garage",
  parts: "Parts counter",
  qc: "Quality review",
};
export function WorkshopDemo() {
  const [mode, choose] = useState<Role | null>(() => {
    try {
      const r = sessionStorage.getItem(storageKey + ":mode");
      if (r && Object.hasOwn(roles, r)) return r as Role;
    } catch {
      return null;
    }
    return null;
  });
  const visits = useRef(new Map<Role | null, Visit>());
  return <Workspace key={mode ?? "team"} mode={mode} choose={choose} visits={visits.current} />;
}
function Workspace({
  mode,
  choose,
  visits,
}: {
  mode: Role | null;
  choose: (r: Role | null) => void;
  visits: Map<Role | null, Visit>;
}) {
  const [v, set] = useState(() => visits.get(mode) ?? restore(mode));
  const [panel, open] = useState<"roles" | "history" | "reset" | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const { role, stage, lines } = v;
  const [owner, heading, action] = stages[stage];
  const current = role === owner || (!!mode && stage === "done");
  const Icon = icons[role];
  const { total, estimate, approved, quoted } = summary(v);
  const step = sequence.indexOf(stage);
  const next = stages[nextStage(v)][0];
  const inspecting = stage === "inspect" && current;
  const area = checks[v.check]!;
  const line = lines[v.check]!;
  const patch = (changes: Partial<Visit>) => set((old) => ({ ...old, ...changes }));
  const changeLine = (index: number, changes: Partial<Visit["lines"][number]>) =>
    set((old) => ({
      ...old,
      lines: old.lines.map((l, i) => (i === index ? { ...l, ...changes } : l)),
    }));
  useEffect(() => {
    visits.set(mode, v);
    try {
      sessionStorage.setItem(storageKey + ":mode", mode ?? "");
      sessionStorage.setItem(mode ? storageKey + mode : storageKey, JSON.stringify(v));
    } catch {
      /* Remain usable in memory. */
    }
  }, [v, mode, visits]);
  useEffect(() => {
    if (panel) {
      dialog.current?.showModal();
      dialog.current?.scrollTo(0, 0);
    } else dialog.current?.close();
  }, [panel]);
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
  }, [role, stage, v.log.length]);
  function commit(fail = false) {
    const result = advance(v, fail);
    set(mode ? rehearse(result, mode) : result);
    if (mode && fail) {
      requestAnimationFrame(() =>
        scroll.current?.querySelector("h1")?.focus({ preventScroll: true }),
      );
    }
  }
  function switchRole(r: Role) {
    patch({ role: r });
    open(null);
  }
  const label =
    stage === "pay" && !total
      ? "Schedule pickup"
      : stage === "quote" && !quoted.length
        ? "Send report"
        : stage === "consent" && !quoted.length
          ? "Acknowledge report"
          : action;
  function work() {
    if (!current)
      return (
        <>
          <p>{roles[role][2]}</p>
          <div className="wd-note">
            <b>
              {roles[owner][0]} · {heading}
            </b>
            <br />
            {stage === "done"
              ? "The customer has collected the vehicle."
              : person(v, owner) + " has the next step."}
          </div>
          <Roadmap visit={v} forRole={role} />
          {role === "owner" ? (
            <Overview visit={v} />
          ) : (
            <>
              {atLeast(v, "bill") && <Receipt visit={v} />}
              {atLeast(v, "consent") && !atLeast(v, "bill") && (
                <div className="wd-list">
                  {lines.map((l, i) => (
                    <div key={i}>
                      {checks[i]!.name}
                      <b>
                        {l.status === "good"
                          ? "Passed"
                          : atLeast(v, "acknowledge")
                            ? l.decision === "yes"
                              ? "Approved"
                              : "Declined"
                            : money(Number(l.price))}
                      </b>
                    </div>
                  ))}
                </div>
              )}
              <h3>Visit history</h3>
              <Trail visit={v} />
            </>
          )}
        </>
      );
    switch (stage) {
      case "intake":
        return (
          <>
            <p>Start with the sample or edit the details.</p>
            <div className="wd-pair">
              <label>
                Customer
                <input
                  value={v.customer}
                  maxLength={35}
                  onChange={(e) => patch({ customer: e.target.value })}
                />
              </label>
              <label>
                License plate
                <input
                  value={v.plate}
                  maxLength={12}
                  onChange={(e) => patch({ plate: e.target.value.toUpperCase() })}
                />
              </label>
            </div>
            <label>
              Mileage (mi)
              <input
                value={v.mileage}
                inputMode="numeric"
                maxLength={7}
                onChange={(e) => patch({ mileage: e.target.value.replace(/\D/g, "") })}
              />
            </label>
            <label>
              Customer concern
              <textarea
                rows={2}
                maxLength={180}
                value={v.concern}
                onChange={(e) => patch({ concern: e.target.value })}
              />
            </label>
            <small>Practice visit only. Keep personal information out of the demo.</small>
          </>
        );
      case "dispatch":
        return (
          <>
            <p>
              {v.customer} · {v.mileage} mi
            </p>
            <div className="wd-note">{v.concern}</div>
            <Options
              label="Available service bays"
              items={["Bay 01", "Bay 02", "Bay 03"]}
              current={v.bay}
              choose={(bay) => patch({ bay })}
            />
            <Options
              label="Technician on shift"
              items={["Leo Park", "Iris Chen"]}
              current={v.tech}
              choose={(tech) => patch({ tech })}
            />
            <small>
              The advisor inspects the vehicle. {v.tech} starts repairs after customer approval.
            </small>
          </>
        );
      case "inspect":
        return (
          <>
            <p>{v.concern}</p>
            <div className="wd-options">
              {checks.map((c, i) => (
                <button
                  aria-pressed={i === v.check}
                  key={c.name}
                  onClick={() => patch({ check: i })}
                >
                  {lines[i]!.status && <Check size={15} />}
                  {["Brakes", "Filter", "Wiper"][i]}
                </button>
              ))}
            </div>
            <div key={v.check} className="wd-inspect">
              <small>Check {v.check + 1} of 3</small>
              <h3>{area.name}</h3>
              <p>{area.observation}</p>
              <Options
                label="Record your finding"
                items={["Good", "Recommend service"]}
                current={line.status === "good" ? "Good" : line.status ? "Recommend service" : ""}
                choose={(s) => changeLine(v.check, { status: s === "Good" ? "good" : "service" })}
              />
            </div>
          </>
        );
      case "quote":
        return (
          <>
            <p>Your inspection is complete. Prices include parts and labor in USD.</p>
            {lines.map((l, i) => (
              <div className="wd-quote" key={i}>
                <div>
                  <b>{checks[i]!.name}</b>
                  <p>{checks[i]!.observation}</p>
                </div>
                {l.status === "good" ? (
                  <small>Passed</small>
                ) : (
                  <label>
                    $
                    <input
                      inputMode="numeric"
                      aria-label={checks[i]!.name + " price"}
                      maxLength={4}
                      value={l.price}
                      onChange={(e) => changeLine(i, { price: e.target.value.replace(/\D/g, "") })}
                    />
                  </label>
                )}
              </div>
            ))}
            <div className="wd-total">
              Estimate <b key={estimate}>{money(estimate)}</b>
            </div>
          </>
        );
      case "consent":
        return (
          <>
            <p>{v.customer}, choose the repairs you want. You can decline any item.</p>
            {lines.map((l, i) => (
              <section className="wd-decision" key={i}>
                <div>
                  <b>{checks[i]!.name}</b>
                  <strong>{l.status === "service" ? money(Number(l.price)) : "Passed"}</strong>
                </div>
                <p>{checks[i]!.observation}</p>
                {l.status === "service" && (
                  <div className="wd-options">
                    {(["yes", "no"] as const).map((answer) => (
                      <button
                        key={answer}
                        aria-label={(answer === "yes" ? "Approve " : "Decline ") + checks[i]!.name}
                        aria-pressed={l.decision === answer}
                        onClick={() => changeLine(i, { decision: answer })}
                      >
                        {answer === "yes" ? "Approve" : "Decline"}
                      </button>
                    ))}
                  </div>
                )}
              </section>
            ))}
            <div className="wd-total">
              Selected total <b key={total}>{money(total)}</b>
            </div>
            {!approved.length && quoted.every((l) => l.decision) && (
              <small>No work selected. Skip parts, repairs and QC.</small>
            )}
          </>
        );
      case "acknowledge":
        return (
          <>
            <p>
              {v.customer} has responded.{" "}
              {approved.length
                ? "Release only the approved items to parts and " + v.tech + "."
                : "No repairs were approved. Continue to handover without parts, labor or QC."}
            </p>
            <div className="wd-list">
              {lines.map(
                (l, i) =>
                  l.status === "service" && (
                    <div key={i}>
                      <span>{checks[i]!.name}</span>
                      <b>{l.decision === "yes" ? money(Number(l.price)) : "Declined"}</b>
                    </div>
                  ),
              )}
            </div>
            <div className="wd-total">
              Approved total <b>{money(total)}</b>
            </div>
          </>
        );
      case "stock":
      case "repair":
        return (
          <>
            <p>
              {v.bay} ·{" "}
              {stage === "stock"
                ? "Reserve one of each approved part for " + v.tech + "."
                : "Only complete the work approved by " + v.customer + "."}
            </p>
            {stage === "repair" && <LaborTimer v={v} patch={patch} />}
            {v.rework && (
              <div className="wd-note">
                <b>Returned by QC</b>
                <br />
                {v.rework}
              </div>
            )}
            {lines.map(
              (l, i) =>
                l.decision === "yes" && (
                  <Toggle
                    key={i}
                    checked={stage === "stock" ? l.issued : l.finished}
                    change={(value) =>
                      changeLine(i, stage === "stock" ? { issued: value } : { finished: value })
                    }
                  >
                    {stage === "stock"
                      ? checks[i]!.part
                      : "Replace " + checks[i]!.name.toLowerCase()}
                    <small>
                      {stage === "stock"
                        ? l.issued
                          ? "Reserved"
                          : "In stock · Qty 1"
                        : l.finished
                          ? "Completed"
                          : "Part received"}
                    </small>
                  </Toggle>
                ),
            )}
            <div className="wd-total">
              Approved <b>{money(total)}</b>
            </div>
          </>
        );
      case "verify":
        return (
          <>
            <p>
              {v.tech} completed{" "}
              {lines
                .flatMap((l, i) => (l.finished ? [checks[i]!.name.toLowerCase()] : []))
                .join(" and ")}
              .
            </p>
            <Toggle checked={v.repairCheck} change={(repairCheck) => patch({ repairCheck })}>
              Approved work verified
            </Toggle>
            <Toggle checked={v.roadTest} change={(roadTest) => patch({ roadTest })}>
              Operational checks passed
            </Toggle>
            <details>
              <summary>Something needs rework?</summary>
              <label>
                Return reason
                <textarea
                  value={v.rework}
                  rows={2}
                  onChange={(e) => patch({ rework: e.target.value })}
                />
              </label>
              <button className="wd-text" disabled={!v.rework.trim()} onClick={() => commit(true)}>
                Return to {v.tech} <ArrowLeft size={16} />
              </button>
            </details>
          </>
        );
      case "bill":
        return (
          <>
            <p>
              {approved.length ? "Quality checks passed." : "No work was authorized."} Review the
              final charges for {v.customer}.
            </p>
            <Receipt visit={v} />
          </>
        );
      case "pay":
        return (
          <>
            <Receipt visit={v} />
            <Options
              label="Pickup today"
              current={v.pickup}
              items={["3:00 PM", "4:30 PM", "6:00 PM"]}
              choose={(pickup) => patch({ pickup })}
            />
            {!!total && (
              <Options
                label="Simulated payment"
                items={["Demo card", "Demo wallet"]}
                current={v.payment}
                choose={(payment) => patch({ payment })}
              />
            )}
            <small>No real charges or messages. All times are simulated.</small>
          </>
        );
      case "keys":
        return (
          <>
            <p>
              {v.customer} is here for the {v.pickup} pickup.
            </p>
            <Receipt visit={v} />
            <Toggle checked={v.keys} change={(keys) => patch({ keys })}>
              I verified the customer and handed over the keys.
            </Toggle>
          </>
        );
      case "pickup":
        return (
          <>
            <p>Your car is ready, {v.customer}. Review the receipt and confirm pickup.</p>
            <Receipt visit={v} />
            <Toggle checked={v.collected} change={(collected) => patch({ collected })}>
              I have my car and keys.
            </Toggle>
            <fieldset>
              <legend>Rate the visit (optional)</legend>
              <div className="wd-stars">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    aria-label={n + " stars"}
                    aria-pressed={v.rating === n}
                    onClick={() => patch({ rating: v.rating === n ? 0 : n })}
                  >
                    <Star fill={n <= v.rating ? "currentColor" : "none"} />
                  </button>
                ))}
              </div>
            </fieldset>
          </>
        );
      case "done":
        if (mode && role !== "driver")
          return (
            <>
              <p>Vehicle collected. Your work on this visit is complete.</p>
              <Roadmap visit={v} forRole={role} />
              {role === "owner" ? <Overview visit={v} /> : <Trail visit={v} />}
            </>
          );
        return (
          <>
            <p>
              Thanks, {v.customer}. Your pickup is confirmed and {v.bay} is free.
            </p>
            <Receipt visit={v} />
            {!!v.rating && <p>Your rating · {v.rating} of 5 stars</p>}
            <button
              className="wd-text"
              onClick={() => (mode ? open("roles") : switchRole("owner"))}
            >
              {mode ? "Explore another role" : "View owner summary"} <ArrowRight size={18} />
            </button>
            <Trail visit={v} />
          </>
        );
    }
  }
  const issue = current ? blocked(v) : "";
  const last = v.log.at(-1);
  const pendingCheck = lines.findIndex((l) => !l.status);
  const inProgress = inspecting && pendingCheck !== -1;
  return (
    <div className="wd" data-stage={stage}>
      <header>
        <span className="wd-brand">
          <b>C</b>
          <span>
            ClaritAuto<small>Interactive demo</small>
          </span>
        </span>
        <button
          className="wd-role"
          aria-label={"Switch persona, " + roles[role][0]}
          onClick={() => open("roles")}
        >
          <Icon size={18} />
          {roles[role][0]}
          <ChevronDown size={15} />
        </button>
        <button
          className="wd-history"
          aria-label="Visit history and reset"
          onClick={() => open("history")}
        >
          <History size={20} />
        </button>
      </header>
      <div className="wd-frame" ref={scroll}>
        <aside>
          <div className="wd-id">
            <div>
              <small>RO #2048 · {v.plate || "New arrival"}</small>
              <h2>Porsche 911</h2>
            </div>
            <button
              aria-label={
                stage === "done"
                  ? "Collected · Visit progress"
                  : step + 1 + " / " + (sequence.length - 1) + " · Visit progress"
              }
              onClick={() => open("history")}
            >
              {stage === "done" ? <Check size={18} /> : <Clock3 size={16} />}{" "}
              {stage === "done" ? "Collected" : step + 1 + " / " + (sequence.length - 1)}
            </button>
          </div>
          {mode && !inspecting && role !== "tech" && role !== "driver" ? (
            <div className="desk" data-role={role}>
              <h2>
                <Icon />
                {desks[role]}
              </h2>
              {role === "owner" ? (
                <div className="wd-stats">
                  <div>
                    Open bays<b>{atLeast(v, "inspect") && stage !== "done" ? 2 : 3} / 3</b>
                  </div>
                  <div>
                    Collected<b>{atLeast(v, "keys") ? money(total) : "$0"}</b>
                  </div>
                </div>
              ) : role === "advisor" ? (
                <div className="wd-between">
                  <b>{v.customer}</b>
                  <span>
                    {atLeast(v, "keys") ? v.pickup : atLeast(v, "inspect") ? v.tech : "New arrival"}
                  </span>
                </div>
              ) : (
                lines.map(
                  (l, i) =>
                    l.decision === "yes" && (
                      <div className="wd-between" key={i}>
                        <b>{role === "parts" ? checks[i]!.part : checks[i]!.name}</b>
                        <span>
                          {role === "parts"
                            ? l.issued
                              ? stage === "stock"
                                ? "Reserved"
                                : "Issued"
                              : "1 needed"
                            : v.bay}
                        </span>
                      </div>
                    ),
                )
              )}
            </div>
          ) : (
            <div className="wd-car" data-done={stage === "done"}>
              <VehiclePlaceholder className="vehicle-placeholder" ariaLabel="Vehicle diagram" />
              {inspecting && (
                <div className="wd-spot" style={{ left: area.x + "%", top: area.y + "%" }}>
                  <i key={v.check} />
                </div>
              )}
            </div>
          )}
          <div className="wd-meter" aria-label={"Current stage: " + heading} role="group">
            {sequence.slice(0, -1).map((s, i) => (
              <i
                key={s}
                className={
                  i === step
                    ? "now"
                    : i < step
                      ? v.log.some((l) => l.stage === s)
                        ? "past"
                        : "skipped"
                      : ""
                }
              />
            ))}
          </div>
          <section className="wd-wide">
            <div className="wd-between">
              <h3>Visit progress</h3>
              <button className="wd-text" onClick={() => open("reset")}>
                <RotateCcw size={16} /> Reset
              </button>
            </div>
            <Roadmap visit={v} />
          </section>
        </aside>
        <main key={role + stage + v.log.length}>
          <div className="wd-between wd-person">
            <span>{person(v, role)}</span>
            <button onClick={() => open("roles")}>
              {mode ? "Change journey" : "Switch persona"} <ChevronDown size={14} />
            </button>
          </div>
          <h1 tabIndex={-1} aria-live="polite">
            {stage === "done" && current && <CheckCircle2 size={28} />}
            {current
              ? heading
              : role === "owner"
                ? "Shop overview"
                : role === "driver"
                  ? "My visit"
                  : "My queue"}
          </h1>
          {current && last && stage !== "done" && (
            <div className="wd-last" role="status">
              <Check size={15} />
              {last.note} · {last.by}
            </div>
          )}
          {mode && (
            <div className="wd-focus">
              <b>{desks[role]}</b> · Other roles simulated
              <details>
                <summary>My journey</summary>
                <Roadmap visit={v} forRole={role} />
                <Trail visit={v} />
              </details>
            </div>
          )}
          {work()}
        </main>
      </div>
      <footer>
        <div className="wd-footer">
          <button
            aria-label="Visit details"
            className="wd-receipt-btn"
            onClick={() => open("history")}
          >
            <ReceiptText size={23} />
          </button>
          <button
            className="wd-action"
            disabled={inProgress ? !line.status : !!issue}
            onClick={() => {
              if (inProgress) patch({ check: pendingCheck });
              else if (!current) switchRole(owner);
              else if (stage === "done") open("reset");
              else commit();
            }}
          >
            <span>
              {inProgress
                ? "Next unchecked item"
                : current
                  ? label
                  : "Continue as " + roles[owner][0]}
              {current && stage !== "done" && (
                <small>
                  {inProgress
                    ? line.status
                      ? "Continue inspection"
                      : "Choose a finding above"
                    : issue ||
                      (next === role
                        ? "Next · " + stages[nextStage(v)][1]
                        : mode
                          ? "Simulate handoffs · " + roles[next][0]
                          : "Next · " + roles[next][0])}
                </small>
              )}
            </span>
            {stage === "done" && current ? <RotateCcw /> : <ArrowRight />}
          </button>
        </div>
      </footer>
      <dialog
        ref={dialog}
        aria-labelledby="wd-heading"
        onCancel={() => open(null)}
        onClick={(e) => {
          if (e.target === dialog.current) open(null);
        }}
      >
        <div className="wd-sheet">
          <div className="wd-between">
            <h2 id="wd-heading">
              {panel === "roles"
                ? "Switch persona"
                : panel === "reset"
                  ? "Reset this visit?"
                  : "Visit details"}
            </h2>
            <button aria-label="Close" onClick={() => open(null)}>
              <X size={20} />
            </button>
          </div>
          {panel === "roles" ? (
            <>
              <p>
                Stay in one role from your first task through pickup. Other people’s steps are
                simulated. Each journey saves separately.
              </p>
              <button
                className="wd-option"
                aria-pressed={!mode}
                onClick={() => {
                  choose(null);
                  open(null);
                }}
              >
                <Store size={20} />
                <span>
                  Shared walkthrough<small>Play all roles on one visit</small>
                </span>
              </button>
              {(Object.keys(roles) as Role[]).map((r) => {
                const Symbol = icons[r];
                return (
                  <button
                    key={r}
                    className="wd-option"
                    aria-pressed={r === mode}
                    onClick={() => {
                      choose(r);
                      open(null);
                    }}
                  >
                    <Symbol size={20} />
                    <span>
                      {roles[r][0]}
                      <small>{roles[r][2]}</small>
                    </span>
                    {r === mode ? <Check size={17} /> : <ChevronRight size={17} />}
                  </button>
                );
              })}
              {!mode && (
                <details>
                  <summary>View this shared visit as…</summary>
                  {(Object.keys(roles) as Role[]).map((r) => (
                    <button className="wd-text" key={r} onClick={() => switchRole(r)}>
                      {roles[r][0]}
                    </button>
                  ))}
                </details>
              )}
            </>
          ) : panel === "reset" ? (
            <>
              <p>This clears the practice order, including all decisions and charges.</p>
              <button
                className="wd-action"
                onClick={() => {
                  set(mode ? rehearse(newVisit(), mode) : newVisit());
                  open(null);
                  scroll.current?.scrollTo(0, 0);
                }}
              >
                Start fresh <RotateCcw size={18} />
              </button>
              <button className="wd-text" onClick={() => open(null)}>
                Keep this visit
              </button>
            </>
          ) : (
            <>
              <p>RO #2048 · Porsche 911</p>
              <div className="wd-note">
                <strong>{heading}</strong>
                <br />
                {roles[owner][0]} · {person(v, owner)}
              </div>
              <Overview visit={v} />
              <h3>Visit progress</h3>
              <Roadmap visit={v} />
              <button className="wd-text" onClick={() => open("reset")}>
                <RotateCcw size={17} /> Reset demo
              </button>
            </>
          )}
        </div>
      </dialog>
    </div>
  );
}
