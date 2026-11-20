// Synthetic browser fixture; no production account or backend is contacted.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthContext } from "../../src/lib/auth-context";
import { can } from "../../src/lib/permissions";
import { RepairWorkPanel } from "../../src/components/operations/RepairWorkPanel";
import { PartsPanel } from "../../src/components/operations/PartsPanel";
import { CoordinationPanel } from "../../src/components/operations/CoordinationPanel";
import { BillingPanel } from "../../src/components/operations/BillingPanel";
import { OfflineInspectionQueue } from "../../src/components/operations/OfflineInspectionQueue";
import "../../src/styles.css";
const order = {
  id: "10000000-0000-4000-8000-000000000010",
  shop_id: "10000000-0000-4000-8000-000000000001",
  ro_number: "1001",
  assigned_technician_id: "10000000-0000-4000-8000-000000000002",
  is_archived: false,
  qc_status: "pending",
} as Parameters<typeof RepairWorkPanel>[0]["order"];
const me = {
  userId: "10000000-0000-4000-8000-000000000002",
  email: "fixture@example.invalid",
  firstName: "Test",
  lastName: "Owner",
  role: "owner" as const,
  shop: {
    id: order.shop_id!,
    name: "ClaritAuto Test Garage",
    phone_number: "+919876543210",
    feature_flags: {},
    timezone: "Asia/Kolkata",
    country_code: "IN",
    currency_code: "INR",
    locale: "en-IN",
    distance_unit: "km",
    setup_completed_at: new Date().toISOString(),
  },
};
export function Fixture() {
  const [tab, setTab] = useState("Repair work & QC");
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AuthContext.Provider
        value={{
          me,
          session: null,
          loading: false,
          passwordLink: false,
          can: (p) => can(me.role, p),
          refresh: async () => {},
          signOut: async () => {},
        }}
      >
        <OfflineInspectionQueue />
        <main className="mx-auto max-w-5xl space-y-6 p-5">
          <header>
            <p className="label-caps text-primary">RO #1001 · Synthetic fixture</p>
            <h1 className="mt-2 text-3xl font-bold">Asha Patel</h1>
            <p className="text-muted-foreground">2021 Toyota Camry · Front brake service</p>
          </header>
          <nav className="flex flex-wrap gap-2">
            {["Repair work & QC", "Parts", "Follow-ups & questions", "Billing"].map((t) => (
              <button
                key={t}
                className={`rounded border px-3 py-2 text-sm ${t === tab ? "bg-primary text-primary-foreground" : "bg-card"}`}
                onClick={() => setTab(t)}
              >
                {t}
              </button>
            ))}
          </nav>
          {tab === "Repair work & QC" ? (
            <RepairWorkPanel order={order} />
          ) : tab === "Parts" ? (
            <PartsPanel order={order} />
          ) : tab === "Billing" ? (
            <BillingPanel order={order} />
          ) : (
            <CoordinationPanel order={order} />
          )}
        </main>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
