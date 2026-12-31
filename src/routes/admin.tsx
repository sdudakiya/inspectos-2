import { RuntimeGate } from "@/components/admin/Runtime";
import { createFileRoute } from "@tanstack/react-router";
import { Admin } from "@/components/admin/Admin";
export const Route = createFileRoute("/admin")({
  ssr: false,
  component: () => (
    <RuntimeGate>
      <Admin />
    </RuntimeGate>
  ),
});
