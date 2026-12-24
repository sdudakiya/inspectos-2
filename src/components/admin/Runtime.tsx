import { Verification } from "./Verification";
import { useEffect, useRef, type ReactNode } from "react";
import { useAuth } from "@/lib/auth-context";
import { useRuntime } from "@/lib/admin";
export function RuntimeGate({ children }: { children: ReactNode }) {
  const q = useRuntime();
  const { me, signOut } = useAuth();
  const logout = useRef(signOut);
  useEffect(() => {
    logout.current = signOut;
  }, [signOut]);
  const settings = q.data?.settings;
  // Revalidate authorization on focus and polling. Drop the document, including its
  // query cache, if permissions change or a suspension takes effect in another tab.
  useEffect(() => {
    if (!me?.staff || !q.data?.permissions || !q.data.assured) return;
    if (
      q.data.shop !== (me.shop?.id ?? null) ||
      q.data.role !== me.role ||
      [...(me.permissions ?? [])].sort().join() !== [...q.data.permissions].sort().join()
    ) {
      location.reload();
    }
  }, [me, q.data]);
  const idle = Number(settings?.Security?.idleMinutes);
  const maintenance = settings?.Maintenance;
  const brand = String(settings?.General?.brand || "ShopOS");
  useEffect(() => {
    if (!Number.isFinite(idle) || idle < 1) return;
    let timer: ReturnType<typeof setTimeout>;
    let expires = Date.now() + idle * 60000;
    let leaving = false;
    function check() {
      clearTimeout(timer);
      if (leaving) return;
      const remaining = expires - Date.now();
      if (remaining <= 0) {
        leaving = true;
        void logout.current().finally(() => location.assign("/"));
      } else timer = setTimeout(check, remaining);
    }
    function reset() {
      if (Date.now() < expires) expires = Date.now() + idle * 60000;
      check();
    }
    check();
    window.addEventListener("pageshow", check);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pointerdown", reset);
    window.addEventListener("keydown", reset);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pageshow", check);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pointerdown", reset);
      window.removeEventListener("keydown", reset);
    };
  }, [idle, me?.userId]);
  useEffect(() => {
    if (settings?.General?.language)
      document.documentElement.lang = String(settings.General.language);
  }, [settings]);
  if (q.data?.assured === false) return <Verification />;
  if (maintenance?.enabled && me?.role !== "app_manager")
    return (
      <main className="mx-auto max-w-xl p-10">
        <h1 className="text-xl">{brand} · Maintenance</h1>
        <p>{String(maintenance.announcement || maintenance.status)}</p>
        <a href="/workspaces">Workspaces</a>
      </main>
    );
  return (
    <>
      {settings?.Communication?.notifications !== false && !!maintenance?.announcement && (
        <div role="status" className="bg-amber-100 px-4 py-2 text-amber-950">
          {brand} · {String(maintenance.announcement)}
        </div>
      )}
      {children}
    </>
  );
}
