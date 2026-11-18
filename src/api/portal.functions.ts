import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { isPortalTokenValid } from "@/lib/portal-token";
import {
  APPROVAL_CONSENT,
  portalPayloadSchema,
  portalDocumentSchema,
  type PortalResult,
  type PortalItem,
} from "@/lib/portal";

// Public (customer) endpoints. The unguessable token is the credential; it is
// hashed and checked in the database before any data is returned.
const tokenSchema = z.string().refine(isPortalTokenValid, "Invalid portal token");

export const getPortal = createServerFn({ method: "GET" })
  .validator((d: { token: string }) => z.object({ token: tokenSchema }).parse(d))
  .handler(async ({ data }): Promise<PortalResult> => {
    setResponseHeader("Cache-Control", "private, no-store");
    setResponseHeader("Referrer-Policy", "no-referrer");
    const request = getRequest();
    if (process.env.HOSTINGER_BACKEND_SECRET) {
      const { callCloudPortal } = await import("./cloud-backend.server");
      return callCloudPortal("read", data, request);
    }
    const { checkRequestRateLimit } = await import("./rate-limit.server");
    const rateLimit = await checkRequestRateLimit({
      request,
      bucket: "portal_read",
      subject: data.token,
      windowSeconds: 900,
      maxRequests: 120,
    });
    if (rateLimit === "limited")
      return { ok: false as const, message: "Too many requests. Please try again later." };
    if (rateLimit === "unavailable" && process.env.NODE_ENV === "production")
      return {
        ok: false as const,
        message: "The inspection is temporarily unavailable. Please try again shortly.",
      };

    const { supabaseAdmin: supabase } = await import("@/integrations/supabase/client.server");
    const { data: payload, error } = await supabase.rpc("portal_get", {
      p_token: data.token,
    });
    if (error) {
      console.error("[Portal] portal_get failed", { code: error.code, message: error.message });
      return {
        ok: false as const,
        message: "The inspection is temporarily unavailable. Please try again shortly.",
      };
    }
    if (!payload) return { ok: false as const, message: "This link is not valid or has expired." };
    const parsed = portalPayloadSchema.safeParse(payload);
    if (!parsed.success)
      return {
        ok: false,
        message: "The inspection is temporarily unavailable. Please try again shortly.",
      };
    // Only token-authorized paths from the database are signed. Never accept
    // arbitrary storage paths from the caller or return internal keys.
    const keys = [
      ...new Set(
        [...parsed.data.items, ...parsed.data.versions.flatMap((v) => v.items)].flatMap((item) =>
          item.media.flatMap((m) =>
            [m.storageKey, m.originalStorageKey].filter((key): key is string => !!key),
          ),
        ),
      ),
    ];
    const urls = new Map<string, string>();
    if (keys.length) {
      const { data: signed } = await supabase.storage.from("dvi-media").createSignedUrls(keys, 900);
      signed?.forEach((entry) => {
        if (entry.path && entry.signedUrl) urls.set(entry.path, entry.signedUrl);
      });
    }
    const { data: rawDocuments, error: documentError } = await supabase.rpc("portal_documents", {
      p_token: data.token,
    });
    const documentMetadata = portalDocumentSchema.safeParse(rawDocuments);
    if (documentError || !documentMetadata.success)
      return {
        ok: false,
        message: "The service record is temporarily unavailable. Please try again shortly.",
      };
    const { data: documentUrls } = documentMetadata.data.length
      ? await supabase.storage.from("service-documents").createSignedUrls(
          documentMetadata.data.map((d) => d.storageKey),
          900,
        )
      : { data: [] };
    const documents = documentMetadata.data.map(({ storageKey, ...document }, index) => ({
      ...document,
      url: documentUrls?.[index]?.signedUrl ?? null,
    }));
    const signItems = (items: typeof parsed.data.items): PortalItem[] =>
      items.map((item) => ({
        ...item,
        media: item.media.map((m) => ({
          id: m.id,
          type: m.type,
          url: urls.get(m.storageKey) ?? null,
          originalUrl: m.originalStorageKey ? (urls.get(m.originalStorageKey) ?? null) : null,
        })),
      }));
    return {
      ok: true,
      ...parsed.data,
      items: signItems(parsed.data.items),
      documents,
      versions: parsed.data.versions.map((version) => ({
        ...version,
        items: signItems(version.items),
      })),
    };
  });

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const authorizeInput = z.object({
  token: tokenSchema,
  inspectionId: z.string().uuid(),
  decisions: z
    .array(z.object({ itemId: z.string().uuid(), approved: z.boolean() }))
    .max(200)
    .superRefine((decisions, ctx) => {
      const seen = new Set<string>();
      decisions.forEach((decision, index) => {
        if (seen.has(decision.itemId)) {
          ctx.addIssue({
            code: "custom",
            path: [index, "itemId"],
            message: "Each finding can be decided only once",
          });
        }
        seen.add(decision.itemId);
      });
    }),
  signatureDataUrl: z.union([
    z.string().startsWith("data:image/png;base64,").max(300_000),
    z.string().regex(/^typed:.{3,100}$/u),
  ]),
  consentText: z.literal(APPROVAL_CONSENT),
});

export const authorizePortal = createServerFn({ method: "POST" })
  .validator((d: z.infer<typeof authorizeInput>) => authorizeInput.parse(d))
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    setResponseHeader("Referrer-Policy", "no-referrer");
    const request = getRequest();
    if (process.env.HOSTINGER_BACKEND_SECRET) {
      const { callCloudPortal } = await import("./cloud-backend.server");
      return callCloudPortal("approve", data, request);
    }
    const { checkRequestRateLimit } = await import("./rate-limit.server");
    const rateLimit = await checkRequestRateLimit({
      request,
      bucket: "portal_authorize",
      subject: data.token,
      windowSeconds: 3600,
      maxRequests: 5,
    });
    if (rateLimit === "limited")
      return { ok: false as const, message: "Too many approval attempts. Please try again later." };
    if (rateLimit === "unavailable" && process.env.NODE_ENV === "production")
      return {
        ok: false as const,
        message: "Approval is temporarily unavailable. Please try again shortly.",
      };

    if (!data.signatureDataUrl.startsWith("typed:")) {
      try {
        const b64 = data.signatureDataUrl.slice("data:image/png;base64,".length);
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        if (
          bytes.length < 100 ||
          bytes.length > 200_000 ||
          !PNG_MAGIC.every((b, i) => bytes[i] === b)
        ) {
          return {
            ok: false as const,
            message: "Signature image is not valid. Please sign again.",
          };
        }
      } catch {
        return { ok: false as const, message: "Signature image is not valid. Please sign again." };
      }
    }
    const { supabaseAdmin: supabase } = await import("@/integrations/supabase/client.server");
    const req = request;
    const ip =
      req.headers.get("cf-connecting-ip") ??
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      "unknown";
    const { data: res, error } = await supabase.rpc("authorize_estimate", {
      p_token: data.token,
      p_decisions: data.decisions,
      p_signature: data.signatureDataUrl,
      p_dvi: data.inspectionId,
      p_ip: ip,
      p_ua: req.headers.get("user-agent") ?? "",
      p_consent: data.consentText,
    });
    if (error) {
      const msg =
        error.message === "PORTAL_ALREADY_AUTHORIZED"
          ? "This inspection has already been authorized."
          : (error.details ?? "Could not record your approval.");
      return { ok: false as const, message: msg };
    }
    const r = res as { approvedTotalCents: number; declinedCount: number };
    return {
      ok: true as const,
      approvedTotalCents: r.approvedTotalCents,
      declinedCount: r.declinedCount,
    };
  });
