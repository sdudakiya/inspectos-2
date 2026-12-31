"use client";

import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Wrench,
  ClipboardCheck,
  MessagesSquare,
  KeyRound,
  Gauge,
  Package,
} from "lucide-react";
import { VehiclePlaceholder } from "@/components/VehiclePlaceholder";

const stages = [
  {
    role: "Service advisor",
    icon: MessagesSquare,
    title: "A noise when braking",
    detail:
      "The service advisor inspects the brakes, photographs 3 mm pads and sends a $240 estimate.",
    x: 16,
    y: 45,
  },
  {
    role: "Car owner",
    icon: KeyRound,
    title: "A decision on the phone",
    detail: "The driver sees the photo and the $240 estimate, then approves the front pads.",
    x: 50,
    y: 53,
  },
  {
    role: "Parts specialist",
    icon: Package,
    title: "New pads arrive",
    detail: "The parts specialist marks the order received. The technician can now fit the pads.",
    x: 25,
    y: 17,
  },
  {
    role: "Technician",
    icon: Wrench,
    title: "New brake pads fitted",
    detail:
      "The technician replaces the approved pads, records labor and sends the car for quality checks.",
    x: 25,
    y: 83,
  },
  {
    role: "Quality control",
    icon: ClipboardCheck,
    title: "One last check",
    detail: "The quality reviewer checks the completed work and records the result before pickup.",
    x: 25,
    y: 83,
  },
  {
    role: "Workshop owner",
    icon: Gauge,
    title: "The full repair history",
    detail:
      "The owner can trace the repair from the first inspection through approval, quality checks and billing.",
    x: 79,
    y: 50,
  },
];

export function RepairTour() {
  const [index, setIndex] = useState(0);
  const stage = stages[index]!;
  return (
    <section className="repair-tour" aria-labelledby="tour-title">
      <h2 id="tour-title">Who handles your repair?</h2>
      <div className="tour-scene">
        <div className="guide-art" aria-hidden="true">
          <VehiclePlaceholder className="vehicle-placeholder" />
          <span className="tour-pin" style={{ transform: `translate(${stage.x}%, ${stage.y}%)` }}>
            <span key={index}>
              <stage.icon size={21} />
            </span>
          </span>
        </div>
        <div className="tour-copy">
          <div className="tour-track" role="group" aria-label="Sample brake repair">
            {stages.map((step, i) => (
              <button
                key={step.role}
                aria-label={step.role}
                aria-pressed={i === index}
                onClick={() => setIndex(i)}
              >
                <step.icon size={20} />
              </button>
            ))}
            <span style={{ transform: `translateX(${100 * index}%)` }} />
          </div>
          <div aria-live="polite" aria-atomic="true">
            <div key={stage.role} className="scene-in">
              <p className="font-bold text-primary text-sm">
                {index + 1} / {stages.length} · {stage.role}
              </p>
              <h3 className="text-2xl font-bold mt-2 tracking-tight">{stage.title}</h3>
              <p className="text-muted-foreground mt-2">{stage.detail}</p>
            </div>
          </div>
          <div className="flex justify-between items-center">
            <button
              aria-label="Previous role"
              disabled={!index}
              onClick={() => setIndex(index - 1)}
            >
              <ArrowLeft size={20} />
            </button>
            <button onClick={() => setIndex((index + 1) % stages.length)}>
              {stages[index + 1]?.role ?? "Start again"}
              <ArrowRight size={18} />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
