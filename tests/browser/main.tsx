// Synthetic UI fixture, served only by the separate test Vite config.
import samplePhoto from "../../src/assets/shop-floor.jpg";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { CustomerServicePage } from "../../src/components/portal/CustomerServicePage";
import { serviceRecord } from "../../src/test/fixtures/service-record";
import "../../src/styles.css";
export function Fixture() {
  const [record, setRecord] = useState(() => {
    const stored = sessionStorage.getItem("synthetic-service-record");
    return stored
      ? (JSON.parse(stored) as typeof serviceRecord)
      : {
          ...serviceRecord,
          items: serviceRecord.items.map((item, index) =>
            index === 0
              ? {
                  ...item,
                  media: item.media.map((media) => ({
                    ...media,
                    url: samplePhoto,
                    originalUrl: samplePhoto,
                  })),
                }
              : item,
          ),
        };
  });
  return (
    <CustomerServicePage
      data={record}
      refreshing={false}
      refreshError={false}
      onRefresh={() => {}}
      onAuthorize={async (input) => {
        const next = {
          ...record,
          authorizedAt: new Date().toISOString(),
          consent: input.consentText,
          items: record.items.map((item) => ({
            ...item,
            customerApproved: input.decisions.find((d) => d.itemId === item.id)?.approved ?? null,
          })),
        };
        setRecord(next);
        sessionStorage.setItem("synthetic-service-record", JSON.stringify(next));
        return { ok: true };
      }}
    />
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
