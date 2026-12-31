import { LoadingRows } from "@/components/ui/skeleton";
import { scope } from "@/lib/workspace";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { uploadServiceDocument } from "@/api/documents.functions";
import { DOCUMENT_TYPES, MAX_DOCUMENT_BYTES } from "@/lib/document-file";
import { useAuth } from "@/lib/auth-context";
import { parseAppError } from "@/lib/errors";
import type { BoardOrder } from "@/lib/shop-data";

type Purpose = "inspection" | "estimate" | "invoice" | "completion" | "other";
export function DocumentsPanel({ order }: { order: BoardOrder }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [id, setId] = useState("");
  const [title, setTitle] = useState("");
  const [purpose, setPurpose] = useState<Purpose>("other");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["documents", order.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("service_documents")
        .select("*")
        .eq("shop_id", order.shop_id!)
        .eq("repair_order_id", order.id!)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  async function upload() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]!);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const result = await uploadServiceDocument({
        data: {
          id,
          orderId: order.id!,
          title,
          purpose,
          contentType: file.type as (typeof DOCUMENT_TYPES)[number],
          base64,
        },
      });
      if (!result.ok) setError(result.message);
      else {
        setFile(null);
        setTitle("");
        qc.invalidateQueries({ queryKey: ["documents", order.id] });
        toast.success("Document shared on the customer page");
      }
    } catch {
      setError("Upload could not be confirmed. Keep this file selected and retry.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold">Customer documents</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Share estimates, invoices, inspection reports and completion photos. Uploading the same
          title creates a new version; earlier versions stay on record.
        </p>
      </div>
      {can("dvi.edit") && (
        <section className="space-y-3 rounded-lg border p-4">
          <label className="block text-sm">
            PDF or image (up to 10 MB)
            <input
              aria-label="Document file"
              type="file"
              accept={DOCUMENT_TYPES.join(",")}
              disabled={busy}
              className="mt-2 block w-full text-sm"
              onChange={(e) => {
                const selected = e.target.files?.[0];
                setFile(null);
                setId("");
                setTitle("");
                setError(null);
                if (!selected) return;
                if (
                  !DOCUMENT_TYPES.includes(selected.type as (typeof DOCUMENT_TYPES)[number]) ||
                  selected.size > MAX_DOCUMENT_BYTES
                ) {
                  e.currentTarget.value = "";
                  setError("Choose a PDF, JPEG, PNG or WebP up to 10 MB.");
                  return;
                }
                setFile(selected);
                setTitle(selected.name.replace(/\.[^.]+$/, "").slice(0, 150));
                setId(crypto.randomUUID());
                setError(null);
              }}
            />
          </label>
          <label className="block space-y-1 text-sm">
            <span>Document title</span>
            <Input
              value={title}
              disabled={busy || !!error}
              maxLength={150}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label className="block text-sm">
            Purpose
            <select
              value={purpose}
              disabled={busy || !!error}
              className="ml-2 rounded border bg-background p-2"
              onChange={(e) => setPurpose(e.target.value as Purpose)}
            >
              {["inspection", "estimate", "invoice", "completion", "other"].map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <Button disabled={busy || !file || !title.trim()} onClick={upload}>
            {busy ? "Uploading and sharing…" : error && file ? "Retry upload" : "Share document"}
          </Button>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </section>
      )}
      {query.isError && (
        <p role="alert">
          Could not load documents.{" "}
          <button className="text-primary" onClick={() => query.refetch()}>
            Retry
          </button>
        </p>
      )}
      {query.isLoading && <LoadingRows label="Loading documents" count={2} variant="row" />}
      {query.isSuccess && !query.data?.length && (
        <p className="text-sm text-muted-foreground">
          No documents shared yet. Ask the service advisor to share a file.
        </p>
      )}
      <ul className="space-y-3">
        {query.data?.map((document) => (
          <li key={document.id} className="flex flex-wrap items-center gap-3 rounded-lg border p-4">
            <div className="min-w-0 flex-1">
              <p className="break-words font-medium">
                {document.title} · v{document.version}
              </p>
              <p className="text-xs text-muted-foreground">
                {document.purpose} · {new Date(document.created_at).toLocaleString()} ·{" "}
                {Math.ceil(document.byte_size / 1024)} KB
                {document.revoked_at ? " · Customer access revoked" : " · Shared"}
              </p>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                const { data, error } = await supabase.storage
                  .from("service-documents")
                  .createSignedUrl(document.storage_key, scope?.visit ? 30 : 900);
                if (error || !data?.signedUrl) toast.error("Could not open the document");
                else window.location.assign(data.signedUrl);
              }}
            >
              Open
            </Button>
            {can("dvi.edit") && !document.revoked_at && (
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  if (
                    !confirm(
                      "Revoke customer access? Existing download links can remain valid for up to 15 minutes. The document stays in the shop's record.",
                    )
                  )
                    return;
                  const { error } = await supabase.rpc("revoke_service_document", {
                    p_document: document.id,
                  });
                  if (error) toast.error(parseAppError(error).message);
                  else qc.invalidateQueries({ queryKey: ["documents", order.id] });
                }}
              >
                Revoke access
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
