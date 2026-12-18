import { useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { can as canRole, type Permission, type Role } from "./permissions";
import { AuthContext, type AuthState, type Me } from "./auth-context";

async function loadMe(session: Session | null): Promise<Me | null> {
  if (!session) return null;
  const uid = session.user.id;
  const [{ data: profile, error: profileError }, { data: role, error: roleError }] =
    await Promise.all([
      supabase
        .from("profiles")
        .select("first_name,last_name,email,shop_id")
        .eq("id", uid)
        .maybeSingle(),
      supabase.from("user_roles").select("role").eq("user_id", uid).maybeSingle(),
    ]);
  if (profileError || roleError) throw profileError ?? roleError;
  let shop: Me["shop"] = null;
  if (profile?.shop_id) {
    const { data, error } = await supabase
      .from("shops")
      .select(
        "id,name,phone_number,feature_flags,timezone,country_code,currency_code,locale,distance_unit,setup_completed_at",
      )
      .eq("id", profile.shop_id)
      .maybeSingle();
    if (error || !data || !role) throw error ?? new Error("Shop membership unavailable");
    shop = { ...data, feature_flags: (data.feature_flags ?? {}) as Record<string, unknown> };
  }
  let permissions: ReadonlySet<Permission> | undefined;
  if (role?.role && typeof supabase.rpc === "function") {
    const res = await supabase.rpc("my_permissions");
    if (res?.error) throw res.error;
    if (Array.isArray(res?.data)) {
      permissions = new Set(res.data as Permission[]);
    }
  }
  return {
    userId: uid,
    email: profile?.email ?? session.user.email ?? "",
    firstName: profile?.first_name || (session.user.user_metadata?.first_name ?? ""),
    lastName: profile?.last_name || (session.user.user_metadata?.last_name ?? ""),
    role: (role?.role as Role) ?? null,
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
    const applySession = (nextSession: Session | null) => {
      if (!active) return;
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
    const branchChanged = (event: StorageEvent) => {
      if (
        event.key === "claritauto-active-branch" &&
        currentUserId &&
        event.newValue?.startsWith(`${currentUserId}:`)
      ) {
        void queryClient.cancelQueries();
        queryClient.clear();
        window.location.assign("/board");
      }
    };
    window.addEventListener("storage", branchChanged);
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "PASSWORD_RECOVERY" || (event === "SIGNED_IN" && inviteRedirect)) {
        setPasswordLinkUserId(s?.user.id ?? null);
        inviteRedirect = false;
      } else if (event === "SIGNED_OUT" || event === "USER_UPDATED") {
        setPasswordLinkUserId(null);
      }
      applySession(s);
    });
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
      window.removeEventListener("storage", branchChanged);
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
      return me?.permissions ? me.permissions.has(p) : canRole(me?.role, p);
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
