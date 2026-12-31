import { useEffect, useState, useRef } from "react";
import { formatMoney, formatShopDate } from "@/lib/locale";
import { estimateChanges } from "@/lib/estimate-changes";
import { printServiceReport } from "@/lib/print-service-report";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  Maximize2,
  Phone,
  Printer,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  APPROVAL_CONSENT,
  hasCollectedVehicle,
  type PortalItem,
  type PortalPayload,
} from "@/lib/portal";
import { cn } from "@/lib/utils";

const CONDITION_CONFIG = {
  red: {
    label: "Needs Attention Now",
    icon: ShieldAlert,
    badgeClass: "bg-destructive/15 text-destructive border-destructive/30",
    borderClass: "border-destructive/40",
  },
  yellow: {
    label: "Recommended Soon",
    icon: AlertTriangle,
    badgeClass: "bg-warning/15 text-warning border-warning/30",
    borderClass: "border-warning/40",
  },
  green: {
    label: "Checked & Passed",
    icon: ShieldCheck,
    badgeClass: "bg-success/15 text-success border-success/30",
    borderClass: "border-success/40",
  },
};

export function CustomerServicePage(props: Parameters<typeof InspectionReview>[0]) {
  return <InspectionReview key={props.data.inspectionId} {...props} />;
}
function revealReviewStep(target: HTMLElement | null | undefined) {
  target?.focus({ preventScroll: true });
  target?.scrollIntoView?.({
    block: "center",
    behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      ? "instant"
      : "smooth",
  });
}

function InspectionReview({
  data,
  refreshing,
  refreshError,
  onRefresh,
  onAuthorize,
}: {
  data: PortalPayload;
  refreshing: boolean;
  refreshError: boolean;
  onRefresh: () => void;
  onAuthorize: (input: {
    inspectionId: string;
    decisions: { itemId: string; approved: boolean }[];
    signatureDataUrl: string;
    consentText: typeof APPROVAL_CONSENT;
  }) => Promise<{ ok: boolean; message?: string }>;
}) {
  const money = (cents: number) => formatMoney(cents, data.shop.currency, data.shop.locale);
  const date = (value: string) => formatShopDate(value, data.shop.timezone, data.shop.locale);
  const [decisions, setDecisions] = useState<Record<string, boolean>>({});
  const [name, setName] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    setDecisions({});
    setAgree(false);
    setName("");
    setSubmitted(false);
    setError(null);
  }, [data.inspectionId]);

  const recommended = data.items.filter((i) => i.condition !== "green");
  const undecided = recommended.filter((i) => decisions[i.id] === undefined).length;
  const total = recommended.reduce(
    (sum, i) => sum + (decisions[i.id] ? (i.estimatedCostCents ?? 0) : 0),
    0,
  );
  const approvedTotal = data.items.reduce(
    (sum, i) => sum + (i.customerApproved ? (i.estimatedCostCents ?? 0) : 0),
    0,
  );
  const receipt = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (submitted) revealReviewStep(receipt.current);
  }, [submitted]);
  const results = useRef<HTMLElement>(null);
  const collected = hasCollectedVehicle(data);
  const closed = data.isComplete || data.isArchived || collected;
  const authorized = !!data.authorizedAt;
  const previousVersion = data.versions.find((version) => version.version < (data.version ?? 0));
  const changes = previousVersion ? estimateChanges(previousVersion.items, data.items) : [];

  async function submit() {
    if (busy || closed || !data.inspectionId || undecided || !agree || name.trim().length < 3)
      return;
    setBusy(true);
    setError(null);
    try {
      const result = await onAuthorize({
        inspectionId: data.inspectionId,
        decisions: recommended.map((i) => ({ itemId: i.id, approved: decisions[i.id]! })),
        signatureDataUrl: `typed:${name.trim()}`,
        consentText: APPROVAL_CONSENT,
      });
      if (!result.ok) {
        setError(result.message ?? "Could not record your decisions. Please try again.");
        onRefresh();
      } else {
        setSubmitted(true);
        onRefresh();
      }
    } catch {
      setError("Could not record your decisions. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6 pb-20 animate-fade-in">
      {/* ── Vehicle hero summary ── */}
      <section className="portal-cover relative overflow-hidden rounded-2xl p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="rounded-md bg-primary/10 border border-primary/20 px-2 py-0.5 font-mono text-xs font-semibold text-primary">
                RO #{data.roNumber}
              </span>
              <span className="text-xs font-medium text-muted-foreground">
                Hi, {data.customerName}
              </span>
            </div>
            <h1 className="mt-2 font-display text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
              {data.vehicle}
            </h1>
            <p className="mt-1 text-xs text-muted-foreground">
              {data.shop.name} {data.advisor ? `· Advisor: ${data.advisor}` : ""}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {data.shop.phone && (
              <a
                href={`tel:${data.shop.phone}`}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border/50 bg-secondary/15 px-3.5 text-xs font-semibold text-foreground transition-colors hover:bg-secondary/25"
              >
                <Phone className="h-3.5 w-3.5" />
                Call shop
              </a>
            )}
            <Button
              variant="secondary"
              size="sm"
              className="min-h-11 rounded-xl border border-input text-sm font-semibold"
              onClick={() => {
                try {
                  printServiceReport(data);
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              <Printer className="mr-1.5 h-3.5 w-3.5 text-muted-foreground" />
              PDF Report
            </Button>
          </div>
        </div>
      </section>

      {/* ── Vehicle current status card ── */}
      <section
        className="rounded-2xl border border-border/60 glass p-5 shadow-glass"
        aria-label="Service progress"
      >
        <div className="flex items-center justify-between">
          <p className="label-caps text-primary">Service status</p>
          <Button
            size="sm"
            variant="ghost"
            onClick={onRefresh}
            disabled={refreshing}
            className="h-8 gap-1 rounded-lg text-xs text-muted-foreground hover:text-foreground"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
            Sync
          </Button>
        </div>

        <h2 className="mt-1.5 font-display text-xl sm:text-2xl font-bold text-foreground">
          {data.status}
        </h2>

        {!collected && (
          <p className="mt-2 text-xs text-muted-foreground">
            {data.eta ? (
              <span className="font-medium text-foreground">Promised pickup: {date(data.eta)}</span>
            ) : (
              "The shop has not set a collection time yet."
            )}
          </p>
        )}

        {(data.isComplete || collected) && (
          <div className="mt-3 rounded-xl border border-success/40 bg-success/10 p-3 text-xs font-medium text-success">
            {collected
              ? "Your handover is complete. Thank you for visiting."
              : "All work is completed. You can schedule collection or contact the shop."}
          </div>
        )}

        {refreshError && (
          <p role="alert" className="mt-2 text-xs text-destructive">
            Could not sync floor update. Showing last loaded details.
          </p>
        )}
      </section>

      {/* ── Attached documents ── */}
      {data.documents.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-display text-lg font-bold">Shop Documents</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {data.documents.map((document) => (
              <div
                key={document.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-border/50 glass p-3.5"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-xs text-foreground">{document.title}</p>
                  <p className="text-[11px] text-muted-foreground">
                    v{document.version} · {Math.ceil(document.byteSize / 1024)} KB
                  </p>
                </div>
                {document.url && (
                  <a
                    href={document.url}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 rounded-lg bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary transition-colors hover:bg-primary/20"
                  >
                    Open
                  </a>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── Inspection & Estimate list ── */}
      {data.inspectionId ? (
        <section ref={results} className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 border-b border-border/50 pb-3">
            <div>
              <h2 className="font-display text-xl font-bold">
                Digital Inspection · v{data.version}
              </h2>
              <p className="text-xs text-muted-foreground">
                Published {date(data.publishedAt!)} · Scope locked
              </p>
            </div>
            {data.revisionNote && (
              <div className="rounded-lg bg-muted/60 px-2.5 py-1 text-xs text-muted-foreground">
                Revision: {data.revisionNote}
              </div>
            )}
          </div>

          {/* Decision receipt alert */}
          {(authorized || submitted) && (
            <div
              ref={receipt}
              tabIndex={-1}
              className="rounded-2xl border border-success/40 bg-success/10 p-4 shadow-glass animate-slide-up"
              role="status"
            >
              <div className="flex items-center gap-2 text-success font-semibold">
                <CheckCircle2 className="h-5 w-5" />
                <span>Your decisions are recorded</span>
              </div>
              {authorized ? (
                <div className="mt-2 text-xs text-foreground/90 space-y-1">
                  <p>
                    Version {data.version} · Signed {date(data.authorizedAt!)} · Total Authorized:{" "}
                    <strong className="text-success font-mono">{money(approvedTotal)}</strong>
                  </p>
                  <p className="text-muted-foreground">
                    {data.acknowledgedAt
                      ? `Shop acknowledged on ${date(data.acknowledgedAt)}.`
                      : "Awaiting advisor acknowledgment on the shop floor."}
                  </p>
                </div>
              ) : (
                <p className="mt-1 text-xs text-muted-foreground">Refreshing receipt details...</p>
              )}
            </div>
          )}

          {/* Change log since previous version */}
          {previousVersion && (
            <div className="rounded-xl border border-border/50 glass p-3.5 text-xs">
              <h3 className="font-semibold text-foreground">
                Changes since version {previousVersion.version}
              </h3>
              {changes.length ? (
                <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-muted-foreground">
                  {changes.map((change) => (
                    <li key={change}>{change}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-muted-foreground">No item or price modifications.</p>
              )}
            </div>
          )}

          {data.revisionPending && (
            <p role="status" className="rounded-lg border border-warning/40 p-3 text-sm">
              The shop is preparing an estimate. Previous decisions remain on record.
            </p>
          )}

          {closed && !authorized && recommended.length > 0 && (
            <p>Contact the shop to reopen this order before approving work.</p>
          )}
          {/* Inspection items list */}
          <div className="space-y-3">
            {!data.items.length && (
              <p className="text-sm text-muted-foreground">
                No inspection findings yet. Ask your service advisor when the report will be ready.
              </p>
            )}
            {data.items.map((item) => (
              <FindingCard
                key={item.id}
                item={item}
                currency={data.shop.currency}
                locale={data.shop.locale}
                decision={authorized ? (item.customerApproved ?? undefined) : decisions[item.id]}
                busy={busy}
                receipt={authorized}
                onDecide={
                  !closed &&
                  !authorized &&
                  !submitted &&
                  !data.revisionPending &&
                  item.condition !== "green"
                    ? (value) => setDecisions((old) => ({ ...old, [item.id]: value }))
                    : undefined
                }
              />
            ))}
            {!closed &&
              !authorized &&
              !submitted &&
              !data.revisionPending &&
              recommended.length > 0 && (
                <div className="decision-summary">
                  <div role="status" aria-atomic="true">
                    <strong className="amount-change block" key={total}>
                      {money(total)} selected
                    </strong>
                    <span>
                      {recommended.length - undecided} of {recommended.length} reviewed
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const target = results.current?.querySelector<HTMLElement>(
                        undecided ? '[data-undecided="true"]' : "[data-review]",
                      );
                      revealReviewStep(target);
                    }}
                  >
                    {undecided ? "Next choice" : "Review"} <ChevronDown size={16} />
                  </button>
                  <div aria-hidden="true" className="progress-track">
                    <span style={{ transform: `scaleX(${1 - undecided / recommended.length})` }} />
                  </div>
                </div>
              )}
          </div>

          {/* ── Authorization Card (when not yet authorized) ── */}
          {!closed &&
            !authorized &&
            !submitted &&
            !data.revisionPending &&
            recommended.length > 0 && (
              <section
                className="mt-6 space-y-4 rounded-2xl border border-primary/30 glass p-5 shadow-glass animate-slide-up"
                tabIndex={-1}
                data-review
                aria-label="Review and authorize"
              >
                <div className="flex flex-wrap gap-2 items-center justify-between">
                  <h3 className="font-display text-lg font-bold text-foreground">
                    Review your choices
                  </h3>
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-0.5 text-xs font-semibold",
                      undecided > 0
                        ? "bg-warning/15 text-warning border border-warning/30"
                        : "bg-success/15 text-success border border-success/30",
                    )}
                  >
                    {undecided > 0
                      ? `${undecided} pending choice${undecided === 1 ? "" : "s"}`
                      : "All items reviewed"}
                  </span>
                </div>

                <div className="rounded-xl border border-border/40 bg-card/60 p-3">
                  <div className="flex flex-wrap gap-1 items-center justify-between text-sm">
                    <span className="text-muted-foreground">Selected total</span>
                    <span className="font-mono text-base font-bold text-primary">
                      {money(total)}
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="approval-name" className="text-xs font-medium text-foreground">
                    Type your full name to sign electronically
                  </label>
                  <Input
                    disabled={busy}
                    id="approval-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Full name"
                    maxLength={100}
                    className="h-10 rounded-xl bg-card/60 text-sm"
                    autoComplete="name"
                  />
                </div>

                <label className="flex items-start gap-2.5 text-xs text-muted-foreground cursor-pointer">
                  <Checkbox
                    disabled={busy}
                    checked={agree}
                    onCheckedChange={(value) => setAgree(value === true)}
                    className="mt-0.5 rounded-md"
                  />
                  <span className="leading-relaxed">{APPROVAL_CONSENT}</span>
                </label>

                {error && (
                  <p role="alert" className="text-xs font-medium text-destructive">
                    {error}
                  </p>
                )}

                <Button
                  className="min-h-12 w-full rounded-xl max-[380px]:px-2 max-[380px]:text-xs"
                  onClick={submit}
                  disabled={busy || undecided > 0 || !agree || name.trim().length < 3}
                >
                  {busy ? "Submitting approval..." : "Confirm & Authorize Selected Work"}
                </Button>
              </section>
            )}
        </section>
      ) : (
        <div className="rounded-2xl border border-dashed border-border/60 glass p-8 text-center text-sm text-muted-foreground">
          Inspection findings will appear here once published by your shop.
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════
   FindingCard Component (Inspection item card)
   ═══════════════════════════════════════════════════════ */

function FindingCard({
  item,
  decision,
  onDecide,
  busy,
  receipt,
  currency,
  locale,
}: {
  item: PortalItem;
  decision?: boolean;
  onDecide?: (value: boolean) => void;
  busy: boolean;
  receipt: boolean;
  currency?: string | null;
  locale?: string | null;
}) {
  const money = (cents: number) => formatMoney(cents, currency, locale);
  const [photo, setPhoto] = useState<{ url: string; original: string | null } | null>(null);
  const [failed, setFailed] = useState<Record<string, boolean>>({});

  const config = CONDITION_CONFIG[item.condition] ?? CONDITION_CONFIG.green;
  const Icon = config.icon;

  return (
    <article
      tabIndex={-1}
      aria-label={item.title}
      data-undecided={!!onDecide && decision === undefined}
      className={cn(
        "rounded-2xl border glass p-4 shadow-glass transition-all duration-200",
        config.borderClass,
      )}
    >
      {/* Header: Title + Condition + Cost */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold",
                config.badgeClass,
              )}
            >
              <Icon className="h-3 w-3" />
              {config.label}
            </span>
            <span className="text-xs text-muted-foreground">{item.category}</span>
          </div>
          <h3 className="font-display text-base font-bold text-foreground">{item.title}</h3>
        </div>

        {item.condition !== "green" && item.estimatedCostCents !== null && (
          <div className="text-right">
            <span className="font-mono text-base font-bold text-primary">
              {money(item.estimatedCostCents)}
            </span>
          </div>
        )}
      </div>

      {/* Finding notes */}
      {item.notes && (
        <p className="mt-2.5 text-xs leading-relaxed text-muted-foreground/90 whitespace-pre-wrap">
          {item.notes}
        </p>
      )}

      {/* Media strip */}
      {item.media.length > 0 && (
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1 scrollbar-none">
          {item.media.map((media) =>
            media.url && !failed[media.url] ? (
              media.type === "image" ? (
                <button
                  key={media.id}
                  onClick={() => setPhoto({ url: media.url!, original: media.originalUrl })}
                  aria-label={`Enlarge photo of ${item.title}`}
                  className="group relative h-20 w-28 shrink-0 overflow-hidden rounded-xl border border-border/40 focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <img
                    src={media.url}
                    onError={() => setFailed((old) => ({ ...old, [media.url!]: true }))}
                    alt={item.title}
                    className="h-full w-full object-cover transition-transform group-hover:scale-105"
                    loading="lazy"
                  />
                  <div className="absolute inset-0 bg-black/20 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                    <Maximize2 className="h-4 w-4 text-white" />
                  </div>
                </button>
              ) : (
                <video
                  key={media.id}
                  controls
                  src={media.url}
                  className="h-20 w-32 shrink-0 rounded-xl object-cover"
                />
              )
            ) : (
              <span
                key={media.id}
                className={cn(
                  "grid h-20 shrink-0 place-items-center rounded-xl bg-muted text-xs text-muted-foreground",
                  media.type === "image" ? "w-28" : "w-32",
                )}
              >
                {media.type === "image" ? "Photo unavailable" : "Video unavailable"}
              </span>
            ),
          )}
        </div>
      )}

      {/* Decision receipt state */}
      {receipt && item.condition !== "green" && (
        <div className="mt-3 flex items-center gap-1.5 pt-2 border-t border-border/30 text-xs font-semibold">
          {decision === true ? (
            <span className="inline-flex items-center gap-1 text-success">
              <Check className="h-3.5 w-3.5" /> Approved for repair
            </span>
          ) : decision === false ? (
            <span className="inline-flex items-center gap-1 text-muted-foreground">
              <X className="h-3.5 w-3.5" /> Declined by customer
            </span>
          ) : (
            <span className="text-muted-foreground">No decision recorded</span>
          )}
        </div>
      )}

      {/* Action buttons (Approve / Decline touch targets) */}
      {onDecide && (
        <div className="mt-3.5 flex flex-wrap items-center gap-2 pt-2 border-t border-border/30">
          <button
            type="button"
            aria-label={`Approve ${item.title}`}
            disabled={busy}
            aria-pressed={decision === true}
            onClick={() => onDecide(true)}
            className={cn(
              "flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition-all active:scale-95",
              decision === true
                ? "border-success bg-success/20 text-success shadow-sm"
                : "border-border/60 bg-card/60 text-muted-foreground hover:bg-card hover:text-foreground",
            )}
          >
            <Check className="h-4 w-4" />
            Approve
          </button>

          <button
            type="button"
            aria-label={`Decline ${item.title}`}
            disabled={busy}
            aria-pressed={decision === false}
            onClick={() => onDecide(false)}
            className={cn(
              "flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition-all active:scale-95",
              decision === false
                ? "border-destructive bg-destructive/20 text-destructive shadow-sm"
                : "border-border/60 bg-card/60 text-muted-foreground hover:bg-card hover:text-foreground",
            )}
          >
            <X className="h-4 w-4" />
            Decline
          </button>
        </div>
      )}

      {/* Photo lightbox modal */}
      <Dialog open={!!photo} onOpenChange={(open) => !open && setPhoto(null)}>
        <DialogContent className="max-w-3xl glass-raised border-border/80">
          <DialogTitle className="text-base font-bold">{item.title}</DialogTitle>
          {photo && (
            <div className="space-y-2">
              <img
                src={photo.url}
                alt={item.title}
                className="h-[min(70dvh,36rem)] w-full rounded-xl object-contain bg-black/30"
              />
              {photo.original && (
                <div className="text-right">
                  <a
                    href={photo.original}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-primary underline"
                  >
                    View high-resolution original
                  </a>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </article>
  );
}
