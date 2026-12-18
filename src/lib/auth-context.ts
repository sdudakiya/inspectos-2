import { createContext, useContext } from "react";
import type { Session } from "@supabase/supabase-js";
import type { Permission, Role } from "./permissions";

export interface Me {
  userId: string;
  staff?: boolean;
  email: string;
  firstName: string;
  lastName: string;
  role: Role | null;
  permissions?: ReadonlySet<Permission>;
  shop: {
    id: string;
    name: string;
    phone_number: string | null;
    feature_flags: Record<string, unknown>;
    timezone: string;
    country_code: string | null;
    currency_code: string | null;
    locale: string | null;
    distance_unit: string | null;
    setup_completed_at: string | null;
  } | null;
}

export interface AuthState {
  session: Session | null;
  me: Me | null;
  loading: boolean;
  passwordLink: boolean;
  can: (permission: Permission) => boolean;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

export const AuthContext = createContext<AuthState | null>(null);

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
