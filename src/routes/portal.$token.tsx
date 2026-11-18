import {
  CustomerConversation,
  ReplacementLink,
  CustomerBillingAndCollection,
} from "@/components/portal/CustomerConversation";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { isPortalTokenValid } from "@/lib/portal-token";
import { authorizePortal, getPortal } from "@/api/portal.functions";
import { CustomerServicePage } from "@/components/portal/CustomerServicePage";

export const Route = createFileRoute("/portal/$token")({
  loader: ({ params }) =>
    isPortalTokenValid(params.token)
      ? getPortal({ data: { token: params.token } })
      : { ok: false as const, message: "This link is not valid or has expired." },
  head: () => ({
    meta: [
      { title: "Your vehicle service record — ClaritAuto" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
      {
        name: "description",
        content: "Review your inspection, authorize work, and follow your vehicle's progress.",
      },
    ],
  }),
  component: Portal,
});
function Portal() {
  const initialData = Route.useLoaderData();
  const { token } = Route.useParams();
  const query = useQuery({
    queryKey: ["portal", token],
    queryFn: async () => {
      const result = await getPortal({ data: { token } });
      if (!result.ok && /temporarily|Too many/.test(result.message))
        throw new Error(result.message);
      return result;
    },
    initialData,
    enabled: isPortalTokenValid(token),
    refetchInterval: 60_000,
    staleTime: 30_000,
    retry: false,
  });
  const data = query.data;
  if (!data?.ok)
    return (
      <div className="flex min-h-screen items-center justify-center p-6 text-center">
        <div>
          <h1 className="text-3xl font-bold">Link unavailable</h1>
          <p className="mt-2 text-muted-foreground">
            {data?.message ?? "Could not load this service record."}
          </p>
          <ReplacementLink token={token} />
        </div>
      </div>
    );
  return (
    <>
      <CustomerServicePage
        data={data}
        refreshing={query.isFetching}
        refreshError={query.isError}
        onRefresh={() => void query.refetch()}
        onAuthorize={(input) => authorizePortal({ data: { token, ...input } })}
      />
      <CustomerBillingAndCollection
        token={token}
        complete={data.isComplete}
        currency={data.shop.currency}
        locale={data.shop.locale}
        timezone={data.shop.timezone}
      />
      <CustomerConversation token={token} complete={data.isComplete} />
    </>
  );
}
