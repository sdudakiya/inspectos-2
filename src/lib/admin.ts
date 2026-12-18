import { scope } from "./workspace";
import { useAuth } from "./auth-context";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import type { Role } from "./permissions";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
export type Row = Record<string, Json | undefined>;
export type Workspace = {
  id: string;
  name: string;
  organization: string;
  last: boolean;
  role: Role;
};
export async function workspaces() {
  const { data, error } = await supabase.rpc("my_workspaces");
  if (error) throw error;
  return data as unknown as { manager: boolean; shops: Workspace[] };
}
export async function read<T>(section: string, target?: string) {
  const { data, error } = await supabase.rpc("admin_read", { section, target });
  if (error) throw error;
  return data as unknown as T;
}
export async function change(action_name: string, payload: Row = {}) {
  const { data, error } = await supabase.rpc("admin_change", { action_name, payload });
  if (error) throw new Error(error.details || error.message);
  return data as Row;
}
export function useSection<T = Row[]>(section: string, target?: string, enabled = true) {
  return useQuery({
    queryKey: ["admin", section, target],
    queryFn: () => read<T>(section, target),
    enabled,
    retry: false,
  });
}
export function useChange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ([action, payload]: [string, Row]) => change(action, payload),
    onSuccess: async () => {
      await Promise.all(["admin", "runtime"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      toast.success("Changes saved");
    },
    onError: (e) => toast.error(e.message),
  });
}

export type Runtime = {
  assured: boolean;
  permissions?: string[];
  shop?: string | null;
  role?: Role | null;
  features: Record<string, boolean>;
  settings: Record<string, Row> | null;
};
export function useRuntime() {
  const { session } = useAuth();
  return useQuery({
    queryKey: ["runtime", scope?.shop, session?.user.id],
    queryFn: () => read<Runtime>("runtime"),
    enabled: !!session,
    refetchInterval: 30000,
  });
}

export function display(value: unknown) {
  if (value == null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") return JSON.stringify(value);
  if (typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value))
    return new Date(value).toLocaleString();
  return String(value);
}
