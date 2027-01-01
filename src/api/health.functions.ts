const headers = { "Cache-Control": "no-store" };

export async function healthResponse(probe: () => Promise<void>) {
  try {
    await probe();
    return Response.json({ status: "ok" }, { headers });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503, headers });
  }
}
