import { rehearse } from "@/components/demo/visit";
import { expect, it } from "vitest";
import { advance, newVisit, summary, type Visit } from "@/components/demo/visit";

function inspect() {
  const v = advance(advance(newVisit()));
  v.lines.forEach((l, i) => (l.status = i === 2 ? "good" : "service"));
  return advance(advance(v));
}
function run(v: Visit, change: Partial<Visit> = {}) {
  return advance({ ...v, ...change });
}
it("respects persona and step prerequisites", () => {
  const v = newVisit();
  expect(run(v, { role: "driver" }).stage).toBe("intake");
  expect(run(v, { plate: " " }).stage).toBe("intake");
  const t = advance(advance(v));
  expect(advance(t)).toBe(t);
  const c = inspect();
  expect(advance(c)).toBe(c);
});
it("skips work without approvals and still requires handover", () => {
  const v = inspect();
  v.lines.forEach((l) => (l.decision = "no"));
  const bill = advance(advance(v));
  expect(bill.stage).toBe("bill");
  expect(summary(bill).total).toBe(0);
  const collection = advance(bill);
  expect(advance(collection)).toBe(collection);
  const keys = run(collection, { pickup: "4:30 PM" });
  expect(advance(keys)).toBe(keys);
  const pickup = run(keys, { keys: true });
  expect(advance(pickup)).toBe(pickup);
  expect(run(pickup, { collected: true }).stage).toBe("done");
});
it("retains the approved amount through QC failure, rework and pickup", () => {
  const c = inspect();
  c.lines[0]!.decision = "yes";
  c.lines[1]!.decision = "no";
  const ack = advance(c);
  expect(ack).toMatchObject({ role: "advisor", stage: "acknowledge" });
  expect(run(ack, { role: "tech" }).stage).toBe("acknowledge");
  const stock = advance(ack);
  expect(advance(stock)).toBe(stock);
  stock.lines[0]!.issued = true;
  const repair = advance(stock);
  repair.lines[0]!.finished = true;
  expect(run(repair, { laborStartedAt: Date.now() }).stage).toBe("repair");
  const qc = advance(repair);
  expect(advance(qc)).toBe(qc);
  const rework = advance({ ...qc, rework: "Repeat check" }, true);
  expect(rework.stage).toBe("repair");
  expect(advance(rework)).toBe(rework);
  rework.lines[0]!.finished = true;
  const bill = run(advance(rework), { roadTest: true, repairCheck: true });
  expect(bill.stage).toBe("bill");
  expect(summary(bill).total).toBe(240);
  const keys = run(advance(bill), { pickup: "4:30 PM" });
  expect(run(run(keys, { keys: true }), { collected: true }).stage).toBe("done");
});

it("keeps the chosen persona across handoffs and skips declined work", () => {
  const driver = rehearse(newVisit(), "driver");
  expect(driver.stage).toBe("consent");
  driver.lines.forEach((l) => (l.decision = "no"));
  const pay = rehearse(advance(driver), "driver");
  expect(pay.stage).toBe("pay");
  expect(summary(pay).total).toBe(0);
  const pickup = rehearse(run(pay, { pickup: "4:30 PM" }), "driver");
  expect(pickup.stage).toBe("pickup");
  const owner = rehearse(newVisit(), "owner");
  expect(owner.stage).toBe("dispatch");
  expect(rehearse(advance(owner), "owner")).toMatchObject({ role: "owner", stage: "done" });
});

it.each([
  ["advisor", "intake"],
  ["owner", "dispatch"],
  ["driver", "consent"],
  ["parts", "stock"],
  ["tech", "repair"],
  ["qc", "verify"],
] as const)("starts the %s rehearsal at its own first action", (role, stage) => {
  const v = rehearse(newVisit(), role);
  expect(v).toMatchObject({ role, stage });
  if (role === "tech" || role === "qc") {
    expect(v.log.find((e) => e.stage === "inspect")?.by).toBe("Mira Shah");
    expect(summary(v).approved.every((l) => l.issued)).toBe(true);
  }
  if (role === "qc") expect(v.log.find((e) => e.stage === "repair")?.by).toBe(v.tech);
});
