import { useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { type Permission, type Role } from "./permissions";
import { AuthContext, type AuthState, type Me } from "./auth-context";

async function loadMe(session: Session | null): Promise<Me | null> {
  if (!session) return null;
  const uid = session.user.id;
  const [profileResult, roleResult, shopResult, permissionsResult] = await Promise.all([
    supabase
      .from("profiles")
      .select("first_name,last_name,email,shop_id")
      .eq("id", uid)
      .maybeSingle(),
    supabase.rpc("workspace_role"),
    supabase.rpc("current_shop_id"),
    supabase.rpc("my_permissions"),
  ]);
  for (const result of [profileResult, roleResult, shopResult, permissionsResult])
    if (result.error) throw result.error;
  const profile = profileResult.data,
    role = roleResult.data;
  let shop: Me["shop"] = null;
  if (shopResult.data) {
    const { data, error } = await supabase
      .from("shops")
      .select(
        "id,name,phone_number,feature_flags,timezone,country_code,currency_code,locale,distance_unit,setup_completed_at",
      )
      .eq("id", shopResult.data)
      .maybeSingle();
    if (error || !data || !role) throw error ?? new Error("Shop membership unavailable");
    shop = { ...data, feature_flags: (data.feature_flags ?? {}) as Record<string, unknown> };
  }
  const permissions = new Set<Permission>((permissionsResult.data ?? []) as Permission[]);
  return {
    userId: uid,
    email: profile?.email ?? session.user.email ?? "",
    firstName: profile?.first_name || (session.user.user_metadata?.first_name ?? ""),
    lastName: profile?.last_name || (session.user.user_metadata?.last_name ?? ""),
    role: role ?? null,
    staff: !!profile,
    permissions,
    shop,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [session, setSession] = useState<Session | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [passwordLinkUserId, setPasswordLinkUserId] = useState<string | null>(null);

  useEffect(() => {
    const initialHash = new URLSearchParams(window.location.hash.slice(1));
    let inviteRedirect =
      window.location.pathname === "/reset-password" &&
      initialHash.get("type") === "invite" &&
      initialHash.has("access_token");
    let active = true;
    let generation = 0;
    let currentUserId: string | null = null;
    let currentSession: Session | null = null;
    const applySession = (nextSession: Session | null) => {
      if (!active) return;
      currentSession = nextSession;
      const nextUserId = nextSession?.user.id ?? null;
      if (nextUserId !== currentUserId) {
        currentUserId = nextUserId;
        setMe(null);
        setLoading(true);
        void queryClient.cancelQueries();
        queryClient.clear();
      }
      setSession(nextSession);
      const requestedUserId = nextUserId;
      const request = ++generation;
      // Defer reads out of the auth callback, as Supabase recommends.
      setTimeout(() => {
        loadMe(nextSession)
          .then((loaded) => {
            if (active && generation === request && currentUserId === requestedUserId) {
              setFailed(false);
              setMe(loaded);
              setLoading(false);
            }
          })
          .catch((error: unknown) => {
            if (active && generation === request && currentUserId === requestedUserId) {
              console.error("Could not load signed-in shop profile", error);
              setFailed(true);
              setMe(null);
              setLoading(false);
            }
          });
      }, 0);
    };
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "PASSWORD_RECOVERY" || (event === "SIGNED_IN" && inviteRedirect)) {
        setPasswordLinkUserId(s?.user.id ?? null);
        inviteRedirect = false;
      } else if (event === "SIGNED_OUT" || event === "USER_UPDATED") {
        setPasswordLinkUserId(null);
      }
      applySession(s);
    });
    const reconnect = () => {
      // Supabase can retain the session even when membership reads fail offline.
      if (currentSession) applySession(currentSession);
    };
    window.addEventListener("online", reconnect);
    supabase.auth
      .getSession()
      .then(({ data }) => {
        applySession(data.session);
      })
      .catch((error: unknown) => {
        if (active) {
          console.error("Could not restore the Supabase session", error);
          setLoading(false);
        }
      });
    return () => {
      active = false;
      window.removeEventListener("online", reconnect);
      sub.subscription.unsubscribe();
    };
  }, [queryClient, attempt]);

  const value: AuthState = {
    session,
    me,
    loading,
    passwordLink: !!session && session.user.id === passwordLinkUserId,
    can: (p) => {
      if (p === "roles.manage") return me?.role === "app_manager";
      return me?.permissions?.has(p) ?? false;
    },
    refresh: async () => setMe(await loadMe(session)),
    signOut: async () => {
      await supabase.auth.signOut();
      queryClient.clear();
      setMe(null);
      setSession(null);
    },
  };
  if (
    failed &&
    session &&
    window.location.pathname !== "/offline-recovery" &&
    !window.location.pathname.startsWith("/portal/") &&
    window.location.pathname !== "/reset-password"
  )
    return (
      <main className="p-6">
        <p role="alert">Could not verify your shop membership.</p>
        <button
          className="underline"
          onClick={() => {
            setLoading(true);
            setFailed(false);
            retry((n) => n + 1);
          }}
        >
          Retry
        </button>{" "}
        <button onClick={() => void value.signOut()}>Sign out</button>
      </main>
    );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
