import { ExternalLink } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { recordWhatsAppOpening } from "@/api/shop.functions";
import { buildWhatsAppLink } from "@/lib/whatsapp-links";
import type { TemplateKey } from "@/lib/whatsapp-templates";
import type { BoardOrder } from "@/lib/shop-data";

export function WhatsAppLinkButton({
  order,
  template,
  vars,
  portalUrl,
  inspectionId,
  disabled = false,
}: {
  order: BoardOrder;
  template: TemplateKey;
  vars: Record<string, string>;
  portalUrl?: string;
  inspectionId?: string;
  disabled?: boolean;
}) {
  const qc = useQueryClient();
  const href = buildWhatsAppLink(order.customer_phone, template, vars, portalUrl);
  const enabled = !!href && !!order.whatsapp_opt_in && !disabled;

  async function recordOpening() {
    try {
      const result = await recordWhatsAppOpening({
        data: {
          customerId: order.customer_id!,
          repairOrderId: order.id!,
          template,
          inspectionId,
          update: vars.update,
        },
      });
      if (!result.ok) throw new Error("Could not record link opening");
      void qc.invalidateQueries({ queryKey: ["messages", order.customer_id] });
      void qc.invalidateQueries({ queryKey: ["dvi", order.id] });
      void qc.invalidateQueries({ queryKey: ["board"] });
    } catch {
      toast.error("WhatsApp link opened, but the action could not be saved to history.");
    }
  }

  return (
    <div className="space-y-2">
      {enabled ? (
        <Button asChild>
          <a
            href={href!}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => void recordOpening()}
            onAuxClick={(event) => {
              if (event.button === 1) void recordOpening();
            }}
          >
            <ExternalLink className="h-4 w-4" /> Open in WhatsApp
          </a>
        </Button>
      ) : (
        <Button disabled>
          <ExternalLink className="h-4 w-4" /> Open in WhatsApp
        </Button>
      )}
      <p className="text-xs text-muted-foreground">
        {!order.whatsapp_opt_in
          ? "Customer consent is required. "
          : !href
            ? "A valid phone number with country code is required. "
            : ""}
        Opens your active WhatsApp account. Review the message and press Send there.
      </p>
    </div>
  );
}
