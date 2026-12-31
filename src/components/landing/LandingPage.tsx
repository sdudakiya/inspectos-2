import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, ArrowUpRight, CarFront, Check, ChevronDown, Plus, Store } from "lucide-react";
import { RepairTour } from "./RepairTour";
import { Vehicle } from "./Vehicle";
import { useExplosion } from "./useExplosion";
import { Brand } from "@/components/Brand";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import "./landing.css";

const findings = [
  {
    part: "Engine",
    title: "Replace the drive belt",
    note: "The belt has cracks along the ribs. The estimate includes a new belt and installation.",
    price: 115,
    x: 18,
    y: 23,
  },
  {
    part: "Side mirror",
    title: "Replace the mirror glass",
    note: "The glass is chipped. The housing is intact, so only the glass needs replacing.",
    price: 85,
    x: 86,
    y: 37,
  },
  {
    part: "Front brakes",
    title: "Fit new front brake pads",
    note: "The front pads have worn down to 3 mm. The price covers both front wheels.",
    price: 240,
    x: 41,
    y: 76,
  },
];

type Finding = (typeof findings)[number];

function PartMarker({
  finding,
  selected,
  toggle,
}: {
  finding: Finding;
  selected: boolean;
  toggle: () => void;
}) {
  const [review, setReview] = useState(false);
  return (
    <Dialog>
      <DialogTrigger
        className="part-marker"
        style={{ left: finding.x + "%", top: finding.y + "%" }}
        aria-label={`Inspect ${finding.part.toLowerCase()}${selected ? ", added to estimate" : ""}`}
      >
        <span>{selected ? <Check /> : <Plus />}</span>
      </DialogTrigger>
      <DialogContent
        className="sample-finding gap-5 p-6 pb-[calc(24px+env(safe-area-inset-bottom))]"
        onCloseAutoFocus={(event) => {
          if (review) {
            event.preventDefault();
            document.getElementById("estimate-title")?.focus({ preventScroll: true });
            document.getElementById("how-it-works")?.scrollIntoView();
            setReview(false);
          }
        }}
      >
        <DialogHeader>
          <span className="label-caps">Sample inspection</span>
          <DialogTitle className="text-3xl font-bold">{finding.part}</DialogTitle>
          <DialogDescription className="text-base">{finding.note}</DialogDescription>
        </DialogHeader>
        <div className="flex justify-between gap-3 border-y py-4 font-bold">
          {finding.title} <span>${finding.price}</span>
        </div>
        <div className="grid gap-1">
          <Button onClick={toggle} variant={selected ? "secondary" : "default"}>
            {selected ? "Remove from estimate" : "Add to estimate"}
          </Button>
          <span className="sr-only" role="status">
            {selected ? "Added to estimate" : "Not in estimate"}
          </span>
          <DialogClose asChild>
            <Button variant="ghost" onClick={() => setReview(true)}>
              View sample estimate <ArrowRight />
            </Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function LandingPage({ onStart, onSignIn }: { onStart: () => void; onSignIn: () => void }) {
  const { track, hero, progress, seek } = useExplosion();
  const [selected, setSelected] = useState<Finding[]>([]);
  const total = selected.reduce((sum, finding) => sum + finding.price, 0);
  function toggle(finding: Finding) {
    setSelected((previous) =>
      previous.includes(finding)
        ? previous.filter((item) => item !== finding)
        : [...previous, finding],
    );
  }

  return (
    <main className="landing bg-card">
      <div className="explosion-track" id="overview" ref={track}>
        <section ref={hero} className="landing-hero" aria-labelledby="intro">
          <nav className="flex items-center justify-between">
            <Brand />
            <Button
              variant="outline"
              size="sm"
              className="rounded-full bg-white px-4 shadow-none"
              onClick={onSignIn}
            >
              Staff sign in
            </Button>
            <Link to="/demo" className="try-demo">
              Try Demo <ArrowRight size={16} />
            </Link>
          </nav>
          <div className="hero-layout">
            <div className="hero-copy">
              <h1 id="intro">
                Every repair,
                <br />
                <span className="hero-line">in plain view</span>
              </h1>
              <p>Workshops share photos and estimates. Drivers choose which repairs to approve.</p>
            </div>
            <figure className="explorer">
              <div className="explorer-scene">
                <Vehicle progress={progress} />
                {progress === 1 && (
                  <div className="part-markers">
                    {findings.map((finding) => (
                      <PartMarker
                        key={finding.part}
                        finding={finding}
                        selected={selected.includes(finding)}
                        toggle={() => toggle(finding)}
                      />
                    ))}
                  </div>
                )}
              </div>
              <div role="group" aria-label="Vehicle view" className="view-switch">
                <button aria-pressed={progress === 0} onClick={() => seek(0, true)}>
                  Assembled
                </button>
                <input
                  aria-label="Vehicle separation"
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(progress * 100)}
                  onChange={(event) => seek(event.target.valueAsNumber / 100)}
                />
                <button aria-pressed={progress === 1} onClick={() => seek(1, true)}>
                  Exploded
                </button>
              </div>
            </figure>
            <div className="hero-actions">
              <Link to="/customer">
                <CarFront size={22} />
                <span>My vehicles</span>
                <ArrowUpRight size={16} />
              </Link>
              <button onClick={onStart}>
                <Store size={22} />
                <span>Set up shop</span>
                <ArrowUpRight size={16} />
              </button>
            </div>
          </div>
          {progress === 0 ? (
            <button className="estimate-link scroll-hint" onClick={() => seek(1, true)}>
              <span className="motion-reduce:hidden">Scroll to explore</span>
              <span className="hidden motion-reduce:inline">Explore parts</span>{" "}
              <ChevronDown size={16} />
            </button>
          ) : (
            <a href="#how-it-works" className="estimate-link">
              {selected.length ? `Sample estimate · $${total}` : "Try a sample estimate"}{" "}
              <ChevronDown size={16} />
            </a>
          )}
        </section>
      </div>
      <section id="how-it-works" className="estimate-demo" aria-labelledby="estimate-title">
        <div>
          <p className="label-caps text-primary">Sample estimate</p>
          <h2
            id="estimate-title"
            tabIndex={-1}
            className="mt-3 text-4xl font-bold tracking-[-.055em]"
          >
            What would you approve?
          </h2>
          <p className="mt-4 text-muted-foreground">
            Drivers can review each finding and choose the work they want. Try selecting repairs to
            see the total change.
          </p>
        </div>
        <div className="rounded-2xl bg-card px-5 shadow-raised">
          {findings.map((finding) => (
            <label
              key={finding.part}
              className="flex cursor-pointer items-center gap-3 border-b py-5"
            >
              <input
                type="checkbox"
                checked={selected.includes(finding)}
                onChange={() => toggle(finding)}
              />
              <span className="flex-1">
                <strong className="block">{finding.part}</strong>
                <span className="text-sm text-muted-foreground">{finding.title}</span>
              </span>
              <span className="font-semibold tabular-nums">${finding.price}</span>
            </label>
          ))}
          <div className="flex items-center justify-between py-5 font-bold" aria-live="polite">
            Total (USD){" "}
            <span key={total} className="amount-change text-2xl tabular-nums text-primary">
              ${total}
            </span>
          </div>
        </div>
        <a
          href="#overview"
          className="inline-flex min-h-11 items-center justify-self-start gap-1 font-semibold text-primary"
        >
          <ChevronDown size={16} className="rotate-180" /> Back to the car
        </a>
      </section>
      <RepairTour />
      <div className="px-6 pb-12 text-center">
        <Link
          className="action-button inline-flex items-center gap-3 rounded-2xl px-6 py-4"
          to="/demo"
        >
          Try the workshop demo <ArrowRight size={18} />
        </Link>
      </div>
      <footer className="flex flex-wrap justify-center gap-5 px-6 pb-8 text-sm underline">
        <a href="/legal/license.txt">Software licence</a>
        <a href="/legal/notice.txt">Notices</a>
        <a href="/legal/third-party-notices.txt">Third-party licences</a>
      </footer>
    </main>
  );
}
