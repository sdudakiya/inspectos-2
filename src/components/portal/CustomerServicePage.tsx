import { useEffect, useState } from "react";
import { formatMoney, formatShopDate } from "@/lib/locale";
import { estimateChanges } from "@/lib/estimate-changes";
import { printServiceReport } from "@/lib/print-service-report";
import { Check, Phone, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { APPROVAL_CONSENT, type PortalItem, type PortalPayload } from "@/lib/portal";

const CONDITION = {
  red: "Needs attention now",
  yellow: "Recommended soon",
  green: "Checked and looking good",
};

export function CustomerServicePage({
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
  const authorized = !!data.authorizedAt;
  const previousVersion = data.versions.find((version) => version.version < (data.version ?? 0));
  const changes = previousVersion ? estimateChanges(previousVersion.items, data.items) : [];
  async function submit() {
    if (!data.inspectionId || undecided || !agree || name.trim().length < 3) return;
    setBusy(true);
    setError(null);
    try {
      const result = await onAuthorize({
        inspectionId: data.inspectionId,
        decisions: recommended.map((i) => ({ itemId: i.id, approved: decisions[i.id]! })),
        signatureDataUrl: `typed:${name.trim()}`,
        consentText: APPROVAL_CONSENT,
      });
      if (!result.ok)
        setError(result.message ?? "Could not record your decisions. Please try again.");
      else {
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
    <div className="min-h-screen bg-background pb-16">
      <header className="border-b bg-surface px-5 py-6">
        <div className="mx-auto max-w-3xl">
          <p className="label-caps text-primary">{data.shop.name}</p>
          <h1 className="mt-2 text-3xl font-bold">Your {data.vehicle}</h1>
          <p className="mt-1 text-muted-foreground">
            Hi {data.customerName} · Service record #{data.roNumber}
          </p>
          {data.shop.phone && (
            <a
              href={`tel:${data.shop.phone}`}
              className="mt-3 inline-flex items-center gap-2 text-primary"
            >
              <Phone size={16} /> Call {data.advisor || "the shop"}
            </a>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 px-5 pt-6">
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              try {
                printServiceReport(data);
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            Print / Save report as PDF
          </Button>
        </div>
        {data.documents.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-xl font-bold">Documents from your shop</h2>
            {data.documents.map((document) => (
              <div key={document.id} className="rounded-lg border p-4">
                <p className="font-medium">
                  {document.title} · version {document.version}
                </p>
                <p className="mb-2 text-xs text-muted-foreground">
                  {document.purpose} · {date(document.createdAt)} ·{" "}
                  {Math.ceil(document.byteSize / 1024)} KB
                </p>
                {document.url ? (
                  <a
                    className="text-primary underline"
                    href={document.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open / download {document.title}
                  </a>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Download unavailable. Refresh or contact the shop.
                  </p>
                )}
              </div>
            ))}
          </section>
        )}
        <section className="rounded-lg border bg-card p-5" aria-label="Service progress">
          <p className="label-caps">Where your car is now</p>
          <h2 className="mt-1 text-2xl font-bold">{data.status}</h2>
          <p className="mt-2">
            {data.eta
              ? `Estimated ready: ${date(data.eta)}`
              : "The shop has not confirmed a collection time yet."}
          </p>
          {data.isComplete && (
            <p className="mt-2">Work is complete. Contact the shop to arrange collection.</p>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>Last updated {date(data.updatedAt)}</span>
            <Button size="sm" variant="ghost" onClick={onRefresh} disabled={refreshing}>
              <RefreshCw size={14} /> Refresh
            </Button>
          </div>
          {refreshError && (
            <p role="alert" className="text-sm text-destructive">
              Could not refresh. Showing the last loaded record.
            </p>
          )}
        </section>
        {(data.totals.performedCents !== null || data.totals.invoicedCents !== null) && (
          <section className="rounded-lg border p-4">
            <h2 className="text-xl font-bold">Work and invoice totals</h2>
            {data.totals.performedCents !== null && (
              <p className="mt-2">
                Completed work recorded by the shop:{" "}
                {formatMoney(data.totals.performedCents, data.totals.currency, data.shop.locale)}
              </p>
            )}
            {data.totals.invoicedCents !== null && (
              <p>
                Invoice total recorded by the shop:{" "}
                {formatMoney(data.totals.invoicedCents, data.totals.currency, data.shop.locale)}
              </p>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              Refer to the attached invoice for the breakdown. Your estimate decisions remain
              recorded separately below.
            </p>
          </section>
        )}
        {data.timeline.length > 0 && (
          <section>
            <h2 className="mb-3 text-xl font-bold">Service updates</h2>
            <ol className="space-y-3">
              {data.timeline.map((event) => (
                <li key={event.id} className="border-l-2 border-primary pl-3">
                  <p className="text-xs text-muted-foreground">
                    {date(event.at)} · {event.kind}
                  </p>
                  <p className="whitespace-pre-wrap">{event.message}</p>
                </li>
              ))}
            </ol>
          </section>
        )}
        {data.revisionPending && (
          <p role="status" className="rounded-lg border border-warning/50 bg-warning/10 p-4">
            The shop is preparing an estimate. Any previous version below remains on record. You can
            review the updated work when it is published.
          </p>
        )}
        {data.inspectionId ? (
          <section className="space-y-4">
            <div>
              <h2 className="text-2xl font-bold">Inspection & estimate · version {data.version}</h2>
              <p className="text-sm text-muted-foreground">
                Published {date(data.publishedAt!)}. This version is locked against changes.
              </p>
              {data.revisionNote && (
                <p className="mt-2 rounded border p-3">What changed: {data.revisionNote}</p>
              )}
            </div>
            {(authorized || submitted) && (
              <div className="rounded-lg border border-success/40 bg-success/10 p-4" role="status">
                <Check className="mb-2 text-success" />
                <h3 className="font-bold">Your decisions are recorded</h3>
                {authorized ? (
                  <>
                    <p>
                      Version {data.version} · {date(data.authorizedAt!)} · approved estimate{" "}
                      {money(approvedTotal)}
                    </p>
                    <p className="mt-1 text-sm">
                      {data.acknowledgedAt
                        ? `The shop acknowledged your decisions on ${date(data.acknowledgedAt)}.`
                        : "Waiting for the shop to acknowledge your decisions."}
                    </p>
                  </>
                ) : (
                  <p>Refreshing your receipt…</p>
                )}
              </div>
            )}
            {previousVersion && (
              <div className="rounded border p-4 text-sm">
                <h3 className="font-semibold">Changes since version {previousVersion.version}</h3>
                {changes.length ? (
                  <ul className="mt-2 list-disc space-y-1 pl-5">
                    {changes.map((change) => (
                      <li key={change}>{change}</li>
                    ))}
                  </ul>
                ) : (
                  <p>No finding details or prices changed.</p>
                )}
                <p className="mt-2 text-muted-foreground">
                  This is a revised estimate of the complete scope. Earlier approvals stay on
                  record; your decisions below apply to this version.
                </p>
              </div>
            )}
            {data.items.map((item) => (
              <Finding
                key={item.id}
                item={item}
                currency={data.shop.currency}
                locale={data.shop.locale}
                decision={authorized ? (item.customerApproved ?? undefined) : decisions[item.id]}
                receipt={authorized}
                onDecide={
                  !authorized && !submitted && !data.revisionPending && item.condition !== "green"
                    ? (value) => setDecisions((old) => ({ ...old, [item.id]: value }))
                    : undefined
                }
              />
            ))}
            {!authorized && !submitted && !data.revisionPending && recommended.length > 0 && (
              <section
                className="space-y-4 rounded-lg border bg-surface p-5"
                aria-label="Review and authorize"
              >
                <h3 className="text-xl font-bold">Review your choices</h3>
                <p>
                  {undecided
                    ? `${undecided} recommendation${undecided === 1 ? " needs" : "s need"} your decision.`
                    : "Every recommendation has a decision."}
                </p>
                <ul className="space-y-1 text-sm">
                  {recommended.map((i) => (
                    <li key={i.id}>
                      {i.title}:{" "}
                      {decisions[i.id] === true
                        ? "Approve"
                        : decisions[i.id] === false
                          ? "Decline"
                          : "Choose above"}
                    </li>
                  ))}
                </ul>
                <p className="text-lg font-bold">Selected estimate: {money(total)}</p>
                <p className="text-sm text-muted-foreground">
                  An estimate is not an invoice. Additional work needs your further approval.
                </p>
                <div className="space-y-2">
                  <label htmlFor="approval-name" className="text-sm font-medium">
                    Type your full name to sign
                  </label>
                  <Input
                    id="approval-name"
                    aria-describedby="approval-name-help"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={100}
                    autoComplete="name"
                  />
                  <span id="approval-name-help" className="block text-xs text-muted-foreground">
                    Your typed name will be saved as your signature for this version.
                  </span>
                </div>
                <label className="flex items-start gap-3 text-sm">
                  <Checkbox
                    checked={agree}
                    onCheckedChange={(value) => setAgree(value === true)}
                    className="mt-0.5"
                  />
                  <span>{APPROVAL_CONSENT}</span>
                </label>
                {error && (
                  <p role="alert" className="text-destructive">
                    {error}
                  </p>
                )}
                <Button
                  className="w-full"
                  size="lg"
                  onClick={submit}
                  disabled={busy || undecided > 0 || !agree || name.trim().length < 3}
                >
                  {busy ? "Recording…" : "Confirm my decisions"}
                </Button>
              </section>
            )}
          </section>
        ) : (
          <p className="rounded-lg border border-dashed p-5">
            Your inspection will appear here when the shop publishes it. You can keep this link for
            progress updates.
          </p>
        )}
        {data.versions.length > 1 && (
          <section className="space-y-3">
            <h2 className="text-xl font-bold">Previous estimate versions</h2>
            {data.versions
              .filter((v) => v.id !== data.inspectionId)
              .map((version) => (
                <details key={version.id} className="rounded-lg border p-4">
                  <summary className="cursor-pointer font-medium">
                    Version {version.version} ·{" "}
                    {version.authorizedAt
                      ? `Decisions recorded ${date(version.authorizedAt)}`
                      : "Superseded without authorization"}
                  </summary>
                  <p className="mt-3 text-sm">{version.revisionNote}</p>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => printServiceReport(data, version)}
                  >
                    Print / Save this version as PDF
                  </Button>
                  <div className="mt-3 space-y-3">
                    {version.items.map((item) => (
                      <Finding
                        key={item.id}
                        item={item}
                        currency={version.currency}
                        locale={version.locale}
                        receipt={!!version.authorizedAt}
                        decision={item.customerApproved ?? undefined}
                      />
                    ))}
                  </div>
                </details>
              ))}
          </section>
        )}
      </main>
    </div>
  );
}

function Finding({
  item,
  decision,
  onDecide,
  receipt,
  currency,
  locale,
}: {
  item: PortalItem;
  decision?: boolean;
  onDecide?: (value: boolean) => void;
  receipt: boolean;
  currency?: string | null;
  locale?: string | null;
}) {
  const money = (cents: number) => formatMoney(cents, currency, locale);
  const [photo, setPhoto] = useState<{ url: string; original: string | null } | null>(null);
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  return (
    <article className="rounded-lg border bg-card p-4">
      <p className="text-xs text-muted-foreground">
        {item.category} · {CONDITION[item.condition]}
      </p>
      <div className="mt-1 flex flex-wrap justify-between gap-2">
        <h3 className="text-lg font-bold">{item.title}</h3>
        {item.estimatedCostCents !== null && (
          <span className="font-mono">{money(item.estimatedCostCents)}</span>
        )}
      </div>
      {item.notes && <p className="mt-2 whitespace-pre-wrap text-sm">{item.notes}</p>}
      {item.media.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {item.media.map((media) =>
            media.url && !failed[media.url] ? (
              media.type === "image" ? (
                <button
                  key={media.id}
                  onClick={() => setPhoto({ url: media.url!, original: media.originalUrl })}
                  aria-label={`Enlarge photo of ${item.title}`}
                >
                  <img
                    src={media.url}
                    onError={() => setFailed((old) => ({ ...old, [media.url!]: true }))}
                    alt={item.title}
                    className="h-24 w-32 rounded object-cover"
                    loading="lazy"
                  />
                </button>
              ) : (
                <video key={media.id} controls src={media.url} className="max-w-full" />
              )
            ) : (
              <p key={media.id} className="text-sm text-muted-foreground">
                Photo unavailable. Refresh this page or contact the shop.
              </p>
            ),
          )}
        </div>
      )}
      {receipt && item.condition !== "green" && (
        <p className="mt-3 font-semibold">
          {decision === true
            ? "Approved"
            : decision === false
              ? "Declined"
              : "No decision recorded"}
        </p>
      )}
      {onDecide && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button
            aria-pressed={decision === true}
            variant={decision === true ? "default" : "secondary"}
            onClick={() => onDecide(true)}
          >
            Approve {item.title}
          </Button>
          <Button
            aria-pressed={decision === false}
            variant={decision === false ? "destructive" : "secondary"}
            onClick={() => onDecide(false)}
          >
            Decline {item.title}
          </Button>
          {decision === undefined && (
            <span className="text-xs text-muted-foreground">Your choice is needed</span>
          )}
        </div>
      )}
      <Dialog open={!!photo} onOpenChange={(open) => !open && setPhoto(null)}>
        <DialogContent className="max-w-4xl">
          <DialogTitle>{item.title}</DialogTitle>
          {photo && (
            <>
              <img
                src={photo.url}
                alt={item.title}
                className="max-h-[70vh] w-full object-contain"
              />
              {photo.original && (
                <a
                  href={photo.original}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm text-primary"
                >
                  View original photo
                </a>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </article>
  );
}
