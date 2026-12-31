import { publicPageHead } from "@/lib/page-head";
import { createFileRoute } from "@tanstack/react-router";
import { WorkshopDemo } from "@/components/demo/WorkshopDemo";

export const Route = createFileRoute("/demo")({
  ssr: false,
  head: () =>
    publicPageHead(
      "/demo",
      "Interactive workshop demo · ClaritAuto",
      "Try a sample workshop visit, from vehicle check-in and inspection to customer approval and pickup.",
    ),
  component: WorkshopDemo,
});
