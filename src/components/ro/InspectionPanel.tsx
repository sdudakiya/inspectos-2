import { subscribeOutbox } from "@/lib/outbox-events";
import { LoadingRows } from "@/components/ui/skeleton";
import { VehicleGuide } from "./VehicleGuide";
import { useRuntime } from "@/lib/admin";
import { pendingInspections, queueInspection, type OfflineJob } from "@/lib/offline-inspections";
import { ActionButton } from "@/components/operations/ActionForm";
import { useEffect, useState, useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Copy, Send } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAuth } from "@/lib/auth-context";
import { parseAppError } from "@/lib/errors";
import { formatMoney } from "@/lib/locale";
import { InspectionItem } from "./InspectionItem";
import {
  dviQuery,
  dviTemplatesQuery,
  normalizeDviCategories,
  vehicleLabel,
  type BoardOrder,
} from "@/lib/shop-data";
import { WhatsAppLinkButton } from "@/components/ro/WhatsAppLinkButton";
import { sendInspection } from "@/api/shop.functions";

export function InspectionPanel({
  order,
  initialInspectionId,
  onPendingChange,
}: {
  order: BoardOrder;
  initialInspectionId?: string;
  onPendingChange: (pending: boolean) => void;
}) {
  const { can, me } = useAuth();
  const [customRequest, setCustomRequest] = useState(() => crypto.randomUUID());
  const features = useRuntime().data?.features;
  const qc = useQueryClient();
  const [archivedId, setArchivedId] = useState<string>();
  const archived = !!order.is_archived || (!!order.id && archivedId === order.id);
  function markArchived() {
    setArchivedId(order.id!);
    void qc.invalidateQueries({ queryKey: ["order", order.id] });
    void qc.invalidateQueries({ queryKey: ["board"] });
  }
  function showError(error: unknown) {
    const info = parseAppError(error);
    if (info.code === "ORDER_ARCHIVED") markArchived();
    toast.error(info.message);
  }
  const [guideStep, setGuideStep] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState(initialInspectionId ?? "latest");
  const inspection = useQuery(
    dviQuery(order.id!, selectedId === "latest" ? undefined : selectedId),
  );
  const { data, isLoading } = inspection;
  const versions = useQuery({
    queryKey: ["dvi-versions", order.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("dvi_inspections")
        .select("id,version,customer_authorized_at")
        .eq("repair_order_id", order.id!)
        .eq("shop_id", order.shop_id!)
        .order("version", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const [queuedJobs, setQueuedJobs] = useState<OfflineJob[]>([]);
  useEffect(() => {
    let active = true;
    const check = () => {
      if (!me?.userId || !me.shop?.id) return;
      void pendingInspections(me.userId, me.shop.id)
        .then((jobs) => {
          if (active)
            setQueuedJobs(
              jobs.filter((job) =>
                job.kind === "finding"
                  ? job.args.p_dvi === data?.dvi?.id
                  : job.kind === "photo" && job.dviId === data?.dvi?.id,
              ),
            );
        })
        .catch(() => {});
    };
    check();
    const unsubscribe = subscribeOutbox(check);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [me?.userId, me?.shop?.id, data?.dvi?.id]);
  const [pendingRows, setPendingRows] = useState<Record<string, boolean>>({});
  const trackPending = useCallback(
    (key: string, pending: boolean) =>
      setPendingRows((rows) => (rows[key] === pending ? rows : { ...rows, [key]: pending })),
    [],
  );
  const [customTitle, setCustomTitle] = useState("");
  const unsaved = !!customTitle.trim() || Object.values(pendingRows).some(Boolean);
  const pending = queuedJobs.length > 0 || unsaved;
  useEffect(() => {
    onPendingChange(unsaved);
    return () => onPendingChange(false);
  }, [unsaved, onPendingChange]);
  const templateQuery = useQuery({ ...dviTemplatesQuery, enabled: !archived });
  const templates = useMemo(() => templateQuery.data ?? [], [templateQuery.data]);
  const [portalUrl, setPortalUrl] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState("");
  const [busy, setBusy] = useState(false);
  const [revisionNote, setRevisionNote] = useState("");
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["dvi-versions", order.id] });
    return qc.invalidateQueries({ queryKey: ["dvi", order.id] });
  };

  useEffect(() => {
    if (!templates.length) {
      setTemplateId("");
      return;
    }
    const defaultTemplate = templates.find((tpl) => tpl.is_default);
    setTemplateId(defaultTemplate?.id ?? templates[0]!.id);
  }, [templates]);

  if (isLoading) return <LoadingRows label="Loading inspection" count={3} variant="vehicle" />;

  if (inspection.isError)
    return (
      <p role="alert">
        Could not load the inspection.{" "}
        <Button onClick={() => void inspection.refetch()}>Retry</Button>
      </p>
    );
  if (!data && selectedId !== "latest")
    return (
      <p>
        Version unavailable.{" "}
        <Button onClick={() => setSelectedId("latest")}>Return to latest</Button>
      </p>
    );
  if (!data && archived)
    return <p role="status">This order is archived. No inspection was started.</p>;
  if (!data && features?.inspections === false)
    return <p>New inspections are disabled for this workshop.</p>;
  if (!data && can("dvi.edit") && templateQuery.isError)
    return (
      <p role="alert">
        Templates unavailable. <Button onClick={() => void templateQuery.refetch()}>Retry</Button>
      </p>
    );
  if (!data && can("dvi.edit") && templateQuery.isPending)
    return <LoadingRows label="Loading templates" count={2} variant="row" />;
  if (!data) {
    return (
      <div className="rounded-lg border border-dashed p-8 text-center">
        <p className="text-muted-foreground">No inspection started for this vehicle yet.</p>
        {can("dvi.edit") && (
          <div className="mx-auto mt-4 max-w-md space-y-2 text-left">
            <label className="text-xs font-medium text-muted-foreground">Template</label>
            <Select value={templateId} onValueChange={setTemplateId}>
              <SelectTrigger aria-label="Inspection template">
                <SelectValue placeholder="Select inspection template" />
              </SelectTrigger>
              <SelectContent>
                {templates.map((tpl) => (
                  <SelectItem key={tpl.id} value={tpl.id}>
                    {tpl.title}
                    {tpl.is_default ? " (default)" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              className="w-full"
              disabled={!templateId}
              onClick={async () => {
                const { error } = await supabase.rpc("dvi_start", {
                  p_order: order.id!,
                  p_template: templateId,
                });
                if (error) return showError(error);
                qc.invalidateQueries({ queryKey: ["order", order.id] });
                qc.invalidateQueries({ queryKey: ["history", order.id] });
                qc.invalidateQueries({ queryKey: ["board"] });
                refresh();
              }}
            >
              Start inspection
            </Button>
            {!templates.length && (
              <p className="text-xs text-muted-foreground">
                Add at least one DVI template in Settings before starting an inspection.
              </p>
            )}
          </div>
        )}
      </div>
    );
  }

  const { dvi, template, items } = data;
  const isLatest = !versions.data?.length || versions.data[0]?.id === dvi.id;
  const locked = archived || !!dvi.sent_at || !!dvi.customer_authorized_at;
  const queuedFor = (category: string, title: string, id?: string) =>
    queuedJobs.find(
      (job): job is Extract<OfflineJob, { kind: "finding" }> =>
        job.kind === "finding" &&
        job.args.p_dvi === dvi.id &&
        job.args.p_category === category &&
        job.args.p_title === title &&
        job.args.p_item === id &&
        !job.error,
    );
  const categories = normalizeDviCategories(template?.categories);
  const findItem = (cat: string, title: string) =>
    items.find((i) => i.category === cat && i.title === title);
  const steps = categories.flatMap((category) =>
    category.items.map((title) => ({
      title,
      category: category.name,
      checked: !!findItem(category.name, title),
    })),
  );
  const guided = guideStep !== null && guideStep < steps.length;
  const current = guided ? steps[guideStep] : undefined;
  const customItems = items.filter(
    (i) => !categories.some((c) => c.name === i.category && c.items.includes(i.title)),
  );
  const customItemsByCategory = customItems.reduce<Record<string, typeof customItems>>(
    (acc, item) => {
      const key = item.category?.trim() || "Other findings";
      if (!acc[key]) acc[key] = [];
      acc[key].push(item);
      return acc;
    },
    {},
  );
  const recommendations = items.filter((i) => i.condition !== "green");
  const totalCents = recommendations.reduce(
    (s, i) => s + Math.round(Number(i.estimated_cost ?? 0) * 100),
    0,
  );

  async function send() {
    setBusy(true);
    setPortalUrl(null);
    try {
      const res = await sendInspection({ data: { dviId: dvi.id } });
      if (!res.ok) return showError(res.error);
      setPortalUrl(res.data.portalUrl);
      toast.success("Inspection link ready", {
        description: "Open WhatsApp below or copy the link to share it with the customer.",
      });
      refresh();
      qc.invalidateQueries({ queryKey: ["board"] });
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {versions.isError && (
        <p role="alert" className="text-sm text-destructive">
          Could not load estimate versions. The current inspection is still available.{" "}
          <Button variant="link" className="h-auto p-0" onClick={() => void versions.refetch()}>
            Retry
          </Button>
        </p>
      )}
      {versions.data && versions.data.length > 1 && (
        <label className="block text-sm">
          Estimate version
          <select
            className="ml-2 rounded border bg-background p-2"
            value={selectedId}
            onChange={(e) => {
              if (unsaved && !confirm("Discard unsaved changes and switch estimate versions?"))
                return;
              setGuideStep(null);
              setCustomTitle("");
              setSelectedId(e.target.value);
              setPortalUrl(null);
            }}
          >
            <option value="latest">Latest version</option>
            {versions.data.map((version) => (
              <option key={version.id} value={version.id}>
                Version {version.version}
                {version.customer_authorized_at ? " · decisions recorded" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {archived && (
        <p role="status" className="rounded-md border p-3 text-sm">
          This order is archived. The inspection is read-only.
          {pending && " Unsaved changes cannot be synced to this order."}
        </p>
      )}
      {!archived && pending && (
        <p role="status" className="text-sm text-warning">
          Save changes, finish photo uploads and sync queued edits before publishing this estimate.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-surface p-4">
        <div className="basis-56 grow">
          <div className="label-caps">Inspection · version {dvi.version}</div>
          <div className="font-medium">{template?.title}</div>
          <div className="text-xs text-muted-foreground">
            {items.length} findings · estimate{" "}
            {formatMoney(
              totalCents,
              dvi.currency_code ?? me?.shop?.currency_code,
              dvi.display_locale ?? me?.shop?.locale,
            )}
            {dvi.sent_at && ` · published ${new Date(dvi.sent_at).toLocaleString()}`}
            {dvi.share_opened_at && ` · share action opened`}
            {dvi.customer_viewed_at && ` · viewed by customer`}
          </div>
        </div>
        {dvi.customer_authorized_at ? (
          <span className="inline-flex items-center gap-1.5 rounded bg-success/20 px-3 py-1.5 text-sm text-success">
            <Check className="h-4 w-4" /> Customer decisions recorded{" "}
            {new Date(dvi.customer_authorized_at!).toLocaleString()}
          </span>
        ) : (
          !archived &&
          can("dvi.send") &&
          isLatest &&
          (features?.portal === false ? (
            <p>New service links are disabled for this workshop.</p>
          ) : (
            <Button
              onClick={send}
              disabled={
                recommendations.length > 200 ||
                busy ||
                pending ||
                !items.length ||
                (!dvi.sent_at && !dvi.reviewed_at)
              }
            >
              <Send /> {dvi.sent_at ? "Get another service link" : "Publish estimate & create link"}
            </Button>
          ))
        )}
      </div>
      {!locked && isLatest && (
        <div className="flex flex-wrap items-center gap-3">
          {can("dvi.edit") && (
            <ActionButton
              action="submit_inspection"
              orderId={order.id}
              disabled={pending || !items.length}
            >
              Submit inspection
            </ActionButton>
          )}
          {dvi.submitted_at && (
            <span className="text-sm text-muted-foreground">
              Submitted {new Date(dvi.submitted_at).toLocaleString()}
            </span>
          )}
          {can("dvi.send") && dvi.submitted_at && (
            <ActionButton action="review_inspection" orderId={order.id} disabled={pending}>
              Confirm estimate review
            </ActionButton>
          )}
        </div>
      )}
      {!locked && (can("dvi.edit") || can("dvi.send")) && (
        <p className="text-sm text-muted-foreground">
          {dvi.reviewed_at
            ? `Advisor reviewed ${new Date(dvi.reviewed_at).toLocaleString()}. Ready to publish.`
            : "Submit your findings, then review the estimate before publishing. Changing findings or photos resets the review."}
        </p>
      )}
      {!archived && portalUrl && (
        <div className="space-y-3 rounded-md border border-primary/40 bg-primary/10 p-3 text-sm">
          <div className="flex items-center gap-2">
            <span className="flex-1 truncate font-mono">{portalUrl}</span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                navigator.clipboard
                  .writeText(portalUrl)
                  .then(async () => {
                    const { error } = await supabase.rpc("record_inspection_share", {
                      p_dvi: dvi.id,
                    });
                    if (error)
                      toast.error("Link copied, but the share action could not be recorded.");
                    else {
                      toast.success("Link copied. Paste it into your message to share.");
                      refresh();
                    }
                  })
                  .catch(() =>
                    toast.error("Could not copy. Select the link and copy it manually."),
                  );
              }}
            >
              <Copy /> Copy
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Service links stay valid for 90 days. Getting another link does not invalidate links
            already shared. WhatsApp delivery remains unknown.
          </p>
          {features?.messaging !== false && can("messages.send") && (
            <WhatsAppLinkButton
              order={order}
              template="dvi_ready"
              portalUrl={portalUrl}
              inspectionId={dvi.id}
              vars={{
                customer_name: order.customer_first_name ?? "",
                shop_name: me?.shop?.name ?? "",
                vehicle: vehicleLabel(order),
                shop_phone: me?.shop?.phone_number || "the shop",
              }}
            />
          )}
        </div>
      )}

      {!archived &&
        dvi.customer_authorized_at &&
        !dvi.advisor_acknowledged_at &&
        can("dvi.send") && (
          <div className="rounded-lg border border-primary p-4">
            <p className="mb-2">
              The customer has recorded their decisions. Confirm you have reviewed them before
              starting the approved work.
            </p>
            <Button
              onClick={async () => {
                const { error } = await supabase.rpc("acknowledge_approval", { p_dvi: dvi.id });
                if (error) showError(error);
                else refresh();
              }}
            >
              Acknowledge customer decisions
            </Button>
          </div>
        )}
      {!archived && locked && isLatest && features?.inspections !== false && can("dvi.edit") && (
        <div className="space-y-3 rounded-lg border p-4">
          <p className="text-sm">
            Published findings are locked. Changes need a new estimate version and renewed customer
            approval. Earlier decisions and photos remain on record.
          </p>
          <Input
            aria-label="Reason for estimate revision"
            placeholder="Describe the changed or additional work"
            value={revisionNote}
            onChange={(e) => setRevisionNote(e.target.value)}
            maxLength={1000}
          />
          <Button
            variant="secondary"
            disabled={busy || revisionNote.trim().length < 3}
            onClick={async () => {
              setBusy(true);
              const { error } = await supabase.rpc("dvi_revise", {
                p_dvi: dvi.id,
                p_note: revisionNote.trim(),
              });
              setBusy(false);
              if (error) showError(error);
              else {
                setPortalUrl(null);
                setRevisionNote("");
                setSelectedId("latest");
                refresh();
                qc.invalidateQueries({ queryKey: ["board"] });
              }
            }}
          >
            Create revised estimate
          </Button>
        </div>
      )}
      {!locked && can("dvi.edit") && (
        <div className="flex flex-wrap gap-2">
          <p className="text-xs">
            {recommendations.length}/200 recommendations.{" "}
            {recommendations.length >= 200 &&
              "Limit reached. Split further recommendations into a separate estimate."}
          </p>
          <Input
            aria-label="Additional finding title"
            placeholder="Add a finding or additional work"
            value={customTitle}
            disabled={busy}
            maxLength={200}
            onChange={(e) => {
              setCustomTitle(e.target.value);
              setCustomRequest(crypto.randomUUID());
            }}
            className="max-w-md"
          />
          <Button
            variant="secondary"
            disabled={busy || recommendations.length >= 200 || !customTitle.trim()}
            onClick={async () => {
              if (!me?.userId || !me.shop?.id) return;
              const args = {
                p_dvi: dvi.id,
                p_category: "Additional findings",
                p_title: customTitle.trim(),
                p_condition: "yellow",
                p_notes: "",
                p_cost: 0,
              };
              setBusy(true);
              try {
                if (navigator.onLine) {
                  const { error } = await supabase
                    .rpc("create_dvi_finding", {
                      ...args,
                      p_request_id: customRequest,
                    })
                    .then(
                      (result) => result,
                      () => ({ error: { message: "Connection lost", code: "" } }),
                    );
                  if (error && error.code) return showError(error);
                  if (!error) {
                    refresh();
                    setCustomTitle("");
                    setCustomRequest(crypto.randomUUID());
                    return;
                  }
                }
                await queueInspection({
                  kind: "finding",
                  args,
                  title: args.p_title,
                  requestId: customRequest,
                  createdAt: new Date().toISOString(),
                  shopId: me.shop.id,
                  userId: me.userId,
                  id:
                    "finding:" + me.userId + ":" + me.shop.id + ":" + dvi.id + ":" + customRequest,
                });
                setCustomTitle("");
                setCustomRequest(crypto.randomUUID());
                toast.success("Finding saved to the inspection outbox");
              } catch (error) {
                showError(error);
              } finally {
                setBusy(false);
              }
            }}
          >
            Add finding
          </Button>
        </div>
      )}

      {steps.length > 0 && (
        <section className={guided ? "guided-checks" : "all-checks"}>
          <div className="check-mode" role="group" aria-label="Inspection mode">
            <button aria-pressed={!guided} onClick={() => setGuideStep(null)}>
              Checklist
            </button>
            <button
              aria-pressed={guided}
              onClick={(e) => {
                e.currentTarget
                  .closest("section")
                  ?.querySelectorAll("details")
                  .forEach((row) => (row.open = true));
                setGuideStep(
                  Math.max(
                    0,
                    steps.findIndex((step) => !step.checked),
                  ),
                );
              }}
            >
              Guided inspection
            </button>
          </div>
          {guided && <VehicleGuide steps={steps} index={guideStep} onSelect={setGuideStep} />}
          {categories.map((cat) => (
            <details key={cat.name} hidden={guided && current?.category !== cat.name} open>
              <summary hidden={guided} className="mb-2 text-lg font-bold">
                {cat.name}{" "}
                <span className="ml-2 text-sm font-semibold text-primary">
                  {cat.items.filter((title) => findItem(cat.name, title)).length}/{cat.items.length}{" "}
                  checked
                </span>
              </summary>
              <div className="space-y-3">
                {cat.items.map((title) => (
                  <div key={`${dvi.id}:${title}`} hidden={guided && current?.title !== title}>
                    <InspectionItem
                      guided={guided}
                      dviId={dvi.id}
                      shopId={me?.shop?.id ?? ""}
                      category={cat.name}
                      title={title}
                      item={findItem(cat.name, title)}
                      queued={queuedFor(cat.name, title, findItem(cat.name, title)?.id)}
                      locked={locked || !can("dvi.edit")}
                      onArchived={markArchived}
                      onSaved={refresh}
                      onPendingChange={trackPending}
                    />
                  </div>
                ))}
              </div>
            </details>
          ))}
        </section>
      )}
      {Object.entries(customItemsByCategory).map(([categoryName, categoryItems]) => (
        <details key={categoryName} open>
          <summary className="mb-2 text-lg font-bold">{categoryName}</summary>
          <div className="space-y-3">
            {categoryItems.map((i) => (
              <InspectionItem
                key={i.id}
                dviId={dvi.id}
                shopId={me?.shop?.id ?? ""}
                category={i.category}
                title={i.title}
                item={i}
                queued={queuedFor(i.category, i.title, i.id)}
                locked={locked || !can("dvi.edit")}
                onArchived={markArchived}
                onSaved={refresh}
                onPendingChange={trackPending}
              />
            ))}
          </div>
        </details>
      ))}
    </div>
  );
}
