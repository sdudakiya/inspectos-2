export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
/** Match declared content type to the file's byte signature before it reaches storage. */
export function validDocumentBytes(bytes: Uint8Array, type: string): boolean {
  if (!bytes.length || bytes.length > MAX_DOCUMENT_BYTES) return false;
  const starts = (values: number[]) => values.every((value, index) => bytes[index] === value);
  if (type === "application/pdf")
    return (
      starts([37, 80, 68, 70, 45]) && new TextDecoder().decode(bytes.slice(-1024)).includes("%%EOF")
    );
  if (type === "image/jpeg") return starts([255, 216, 255]);
  if (type === "image/png") return starts([137, 80, 78, 71, 13, 10, 26, 10]);
  return (
    type === "image/webp" &&
    starts([82, 73, 70, 70]) &&
    new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP"
  );
}
