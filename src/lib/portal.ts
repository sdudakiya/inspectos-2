import { z } from "zod";

export const APPROVAL_CONSENT =
  "I authorize the shop to perform the work I approved above at the estimated prices, and I understand that additional work requires my further approval.";

const mediaSchema = z.object({
  id: z.string().uuid(),
  storageKey: z.string(),
  originalStorageKey: z.string().nullable(),
  type: z.enum(["image", "video"]),
});
const itemSchema = z.object({
  id: z.string().uuid(),
  category: z.string(),
  title: z.string(),
  condition: z.enum(["green", "yellow", "red"]),
  notes: z.string().nullable(),
  estimatedCostCents: z.number().nullable(),
  customerApproved: z.boolean().nullable(),
  media: z.array(mediaSchema),
});
const versionSchema = z.object({
  currency: z.string().nullable(),
  locale: z.string().nullable(),
  id: z.string().uuid(),
  version: z.number(),
  publishedAt: z.string(),
  authorizedAt: z.string().nullable(),
  acknowledgedAt: z.string().nullable(),
  revisionNote: z.string().nullable(),
  consent: z.string().nullable(),
  items: z.array(itemSchema),
});
export const portalPayloadSchema = z.object({
  shop: z.object({
    name: z.string(),
    phone: z.string().nullable(),
    currency: z.string().nullable(),
    locale: z.string().nullable(),
    timezone: z.string(),
    distanceUnit: z.string().nullable(),
  }),
  customerName: z.string(),
  vehicle: z.string(),
  roNumber: z.string(),
  inspectionId: z.string().uuid().nullable(),
  version: z.number().nullable(),
  publishedAt: z.string().nullable(),
  revisionNote: z.string().nullable(),
  authorizedAt: z.string().nullable(),
  acknowledgedAt: z.string().nullable(),
  consent: z.string().nullable(),
  items: z.array(itemSchema),
  versions: z.array(versionSchema),
  status: z.string(),
  statusCode: z.string(),
  eta: z.string().nullable(),
  isComplete: z.boolean(),
  isArchived: z.boolean().optional(),
  isCollected: z.boolean().optional(),
  advisor: z.string().nullable(),
  updatedAt: z.string(),
  checkedInAt: z.string(),
  revisionPending: z.boolean(),
  totals: z.object({
    performedCents: z.number().nullable(),
    invoicedCents: z.number().nullable(),
    currency: z.string().nullable(),
    updatedAt: z.string().nullable(),
  }),
  timeline: z.array(
    z.object({ id: z.string(), at: z.string(), kind: z.string(), message: z.string() }),
  ),
});
export type PortalMedia = {
  id: string;
  type: "image" | "video";
  url: string | null;
  originalUrl: string | null;
};
export type PortalItem = Omit<z.infer<typeof itemSchema>, "media"> & { media: PortalMedia[] };
export type PortalVersion = Omit<z.infer<typeof versionSchema>, "items"> & { items: PortalItem[] };
export const portalDocumentSchema = z.array(
  z.object({
    id: z.string().uuid(),
    title: z.string(),
    purpose: z.string(),
    version: z.number(),
    createdAt: z.string(),
    storageKey: z.string(),
    contentType: z.string(),
    byteSize: z.number(),
  }),
);
export type PortalDocument = Omit<z.infer<typeof portalDocumentSchema>[number], "storageKey"> & {
  url: string | null;
};
export type PortalPayload = Omit<z.infer<typeof portalPayloadSchema>, "items" | "versions"> & {
  items: PortalItem[];
  versions: PortalVersion[];
  documents: PortalDocument[];
};
export type PortalResult = ({ ok: true } & PortalPayload) | { ok: false; message: string };

export function hasCollectedVehicle(data: Pick<PortalPayload, "isCollected" | "status">): boolean {
  // Older managed portal serializers can omit the flag while preserving the database's label.
  return data.isCollected ?? data.status === "Vehicle collected";
}
