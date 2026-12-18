/** Calls only the managed portal endpoint; no database admin key leaves Cloud. */
export async function callCloudPortal(
  action: "read" | "approve" | "document" | "opening" | "invite" | "customer_workflow",
  data: unknown,
  request: Request,
) {
  const base = process.env.SUPABASE_URL;
  const secret = process.env.HOSTINGER_BACKEND_SECRET;
  if (!base || !secret || secret.length < 32)
    throw new Error(
      "Managed backend requires SUPABASE_URL and HOSTINGER_BACKEND_SECRET (at least 32 characters)",
    );
  const endpoint =
    process.env.HOSTINGER_BACKEND_URL ?? `${base.replace(/\/$/, "")}/functions/v1/customer-portal`;
  if (new URL(endpoint).protocol !== "https:")
    throw new Error("Managed backend endpoint must use HTTPS");
  const response = await fetch(endpoint, {
    method: "POST",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      ...Object.fromEntries(
        ["x-shop-id", "x-support-id"].flatMap((key) => {
          const v = request.headers.get(key);
          return v ? [[key, v]] : [];
        }),
      ),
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
