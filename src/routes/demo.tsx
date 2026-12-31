import { createFileRoute } from "@tanstack/react-router";
import { WorkshopDemo } from "@/components/demo/WorkshopDemo";

export const Route = createFileRoute("/demo")({
  ssr: false,
  head: () => ({ meta: [{ title: "Interactive workshop demo · ClaritAuto" }] }),
  component: WorkshopDemo,
});
