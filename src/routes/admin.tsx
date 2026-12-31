import { privatePageHead } from "@/lib/page-head";
import { RuntimeGate } from "@/components/admin/Runtime";
import { createFileRoute } from "@tanstack/react-router";
import { Admin } from "@/components/admin/Admin";
export const Route = createFileRoute("/admin")({
  ssr: false,
  head: () =>
    privatePageHead(
      "Administration — ClaritAuto",
      "Manage ClaritAuto workspaces and platform settings.",
    ),
  component: () => (
    <RuntimeGate>
      <Admin />
    </RuntimeGate>
  ),
});
