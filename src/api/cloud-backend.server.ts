/** Calls only the managed portal endpoint; no database admin key leaves Cloud. */
export async function callCloudPortal(
  action: "read" | "approve" | "document" | "opening" | "invite",
  data: unknown,
  request: Request,
) {
  const base = process.env.SUPABASE_URL;
  const secret = process.env.HOSTINGER_BACKEND_SECRET;
  if (!base || !secret || secret.length < 32)
    throw new Error(
      "Managed backend requires SUPABASE_URL and HOSTINGER_BACKEND_SECRET (at least 32 characters)",
    );
  const response = await fetch(`${base.replace(/\/$/, "")}/functions/v1/customer-portal`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(request.headers.get("authorization")
        ? { authorization: request.headers.get("authorization")! }
        : {}),
      "x-backend-secret": secret,
      "user-agent": request.headers.get("user-agent") ?? "",
    },
    body: JSON.stringify({ action, data }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`Managed portal returned ${response.status}`);
  return response.json();
}
