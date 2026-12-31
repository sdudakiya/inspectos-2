// Shared by the Node and managed Cloud endpoints. Tokens remain credentials;
// rate limits are fixed here rather than accepted from callers.
export type CustomerOperation = {
  action: "conversation" | "replacement" | "collection" | "billing";
  token: string;
  body?: string;
  rating?: number;
  phone?: string;
  start?: string;
};
export async function customerWorkflow(
  input: CustomerOperation,
  rpc: (
    name:
      "portal_conversation" | "request_replacement_link" | "portal_collection" | "portal_billing",
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string; details?: string | null } | null }>,
  limit: (token: string, read: boolean) => Promise<"allowed" | "limited" | "unavailable">,
) {
  if (
    !input ||
    !["conversation", "replacement", "collection", "billing"].includes(input.action) ||
    typeof input.token !== "string" ||
    !/^[A-Za-z0-9_-]{40,64}$/.test(input.token)
  )
    return { ok: false as const, message: "Invalid service link" };
  if (
    input.body !== undefined &&
    (typeof input.body !== "string" || !input.body.trim() || input.body.length > 2000)
  )
    return { ok: false as const, message: "Enter a message up to 2,000 characters" };
  if (
    input.rating !== undefined &&
    (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5 || !input.body)
  )
    return { ok: false as const, message: "Choose a rating from 1 to 5 and add a comment" };
  if (
    input.action === "replacement" &&
    (typeof input.phone !== "string" || !/^\+[1-9]\d{6,14}$/.test(input.phone))
  )
    return { ok: false as const, message: "Enter your phone with country code" };
  if (
    input.start !== undefined &&
    (typeof input.start !== "string" || !Number.isFinite(Date.parse(input.start)))
  )
    return { ok: false as const, message: "Choose an available collection time" };
  const allowed = await limit(
    input.token,
    input.action === "billing" ||
      (input.action === "conversation" && input.body === undefined) ||
      (input.action === "collection" && input.start === undefined),
  );
  if (allowed !== "allowed")
    return {
      ok: false as const,
      message:
        allowed === "limited"
          ? "Too many requests. Please try again later."
          : "This service is temporarily unavailable. Please retry.",
    };
  const { data, error } =
    input.action === "replacement"
      ? await rpc("request_replacement_link", { p_token: input.token, p_phone: input.phone })
      : input.action === "collection"
        ? await rpc("portal_collection", { p_token: input.token, p_start: input.start })
        : input.action === "billing"
          ? await rpc("portal_billing", { p_token: input.token })
          : await rpc("portal_conversation", {
              p_token: input.token,
              p_body: input.body?.trim(),
              p_rating: input.rating,
            });
  if (
    input.action === "collection" &&
    input.start &&
    !error &&
    Date.parse((data as { booking?: string })?.booking ?? "") !== Date.parse(input.start)
  )
    return { ok: false as const, message: "Pickup could not be confirmed. Refresh availability." };
  if (error?.message === "ALREADY_COLLECTED")
    return { ok: false as const, message: "This vehicle has already been collected." };
  if (error?.message === "PICKUP_EXISTS")
    return {
      ok: false as const,
      message: "Your arrival is recorded. Please see your service advisor.",
    };
  if (error?.message === "MODULE_DISABLED")
    return { ok: false as const, message: "Contact the shop to arrange pickup." };
  if (error?.message === "ORDER_NOT_READY")
    return { ok: false as const, message: "The shop reopened this order. Pickup is unavailable." };
  if (error)
    return {
      ok: false as const,
      message:
        error.message === "PORTAL_LINK_INVALID"
          ? "This link is not valid or has expired."
          : "Could not save or load this request. Please retry.",
    };
  return { ok: true as const, data };
}
