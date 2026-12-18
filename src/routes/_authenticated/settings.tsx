import { ActionButton } from "@/components/operations/ActionForm";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Building2,
  Check,
  ClipboardCheck,
  GitBranch,
  Loader2,
  Moon,
  Palette,
  ShieldCheck,
  Store,
  Sun,
  Trash2,
  User,
  Users,
  Warehouse,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAuth } from "@/lib/auth-context";
import { parseAppError } from "@/lib/errors";
import { getCountries, type CountryCode } from "libphonenumber-js";
import { toE164 } from "@/lib/phone";
import {
  CONFIGURABLE_ROLES,
  PERMISSION_CATALOG,
  ROLE_LABELS,
  ROLE_PERMISSIONS,
  type Permission,
  type Role,
} from "@/lib/permissions";
import {
  baysQuery,
  dviTemplatesQuery,
  normalizeDviCategories,
  staffQuery,
  statusesQuery,
  vendorsQuery,
  type Status,
} from "@/lib/shop-data";
import { THEMES, useTheme } from "@/lib/theme-context";
import { cn } from "@/lib/utils";
import { inviteStaff, updateProfile } from "@/api/shop.functions";

export const Route = createFileRoute("/_authenticated/settings")({
  validateSearch: (search: Record<string, unknown>) => ({
    section:
      search.section === "shop"
        ? ("shop" as const)
        : search.section === "access"
          ? ("access" as const)
          : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Shop settings — ClaritAuto" },
      {
        name: "description",
        content: "Configure your shop, status pipeline, bays, parts vendors and staff.",
      },
      { property: "og:title", content: "Shop settings — ClaritAuto" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      {
        property: "og:description",
        content: "Configure your shop, status pipeline, bays, parts vendors and staff.",
      },
    ],
  }),
  component: Settings,
});

const err = (e: unknown) => toast.error(parseAppError(e).message);

function Settings() {
  const { can } = useAuth();
  const { section } = Route.useSearch();
  const defaultTab =
    section === "access" && can("roles.manage")
      ? "access"
      : section === "shop" && can("settings.shop")
        ? "shop"
        : can("settings.shop")
          ? "shop"
          : "profile";
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6 pb-20 animate-fade-in">
      <div>
        <p className="label-caps text-primary">System Configuration</p>
        <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
          Shop Settings
        </h1>
        <p className="mt-1.5 text-xs text-muted-foreground leading-relaxed">
          Configure workshop identity, pipeline statuses, inspection checklists, stalls, and staff
          access.
        </p>
      </div>

      <Tabs key={`${section ?? ""}:${defaultTab}`} defaultValue={defaultTab} className="space-y-6">
        <div className="overflow-x-auto pb-1 scrollbar-none">
          <TabsList className="h-auto gap-1 rounded-2xl border border-border/60 bg-card/40 p-1.5 w-max min-w-full sm:min-w-0">
            <TabsTrigger
              value="profile"
              className="h-9 gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
            >
              <User className="h-3.5 w-3.5" />
              <span>My Profile</span>
            </TabsTrigger>
            {can("settings.shop") && (
              <TabsTrigger
                value="shop"
                className="h-9 gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
              >
                <Store className="h-3.5 w-3.5" />
                <span>Shop Profile</span>
              </TabsTrigger>
            )}
            {can("staff.manage") && (
              <TabsTrigger
                value="staff"
                className="h-9 gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
              >
                <Users className="h-3.5 w-3.5" />
                <span>Staff & Roles</span>
              </TabsTrigger>
            )}
            {can("settings.shop") && (
              <TabsTrigger
                value="bays"
                className="h-9 gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
              >
                <Warehouse className="h-3.5 w-3.5" />
                <span>Bays & Vendors</span>
              </TabsTrigger>
            )}
            {can("settings.pipeline") && (
              <TabsTrigger
                value="pipeline"
                className="h-9 gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
              >
                <GitBranch className="h-3.5 w-3.5" />
                <span>Pipeline</span>
              </TabsTrigger>
            )}
            {can("settings.shop") && (
              <TabsTrigger
                value="dvi"
                className="h-9 gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
              >
                <ClipboardCheck className="h-3.5 w-3.5" />
                <span>DVI Templates</span>
              </TabsTrigger>
            )}
            {can("roles.manage") && (
              <TabsTrigger
                value="access"
                className="h-9 gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Access Management</span>
              </TabsTrigger>
            )}
            <TabsTrigger
              value="appearance"
              className="h-9 gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
            >
              <Palette className="h-3.5 w-3.5" />
              <span>Appearance</span>
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="profile" className="space-y-4">
          <ProfileTab />
        </TabsContent>
        {can("settings.shop") && (
          <TabsContent value="shop" className="space-y-4">
            <ShopTab />
          </TabsContent>
        )}
        {can("staff.manage") && (
          <TabsContent value="staff" className="space-y-4">
            <StaffTab />
          </TabsContent>
        )}
        {can("settings.shop") && (
          <TabsContent value="bays" className="space-y-4">
            <BaysTab />
          </TabsContent>
        )}
        {can("settings.pipeline") && (
          <TabsContent value="pipeline" className="space-y-4">
            <PipelineTab />
          </TabsContent>
        )}
        {can("settings.shop") && (
          <TabsContent value="dvi" className="space-y-4">
            <DviTemplatesTab />
          </TabsContent>
        )}
        {can("roles.manage") && (
          <TabsContent value="access" className="space-y-4">
            <AccessManagementTab />
          </TabsContent>
        )}
        <TabsContent value="appearance" className="space-y-4">
          <AppearanceTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function ProfileTab() {
  const { me, refresh } = useAuth();
  const qc = useQueryClient();
  const [firstName, setFirstName] = useState(me?.firstName ?? "");
  const [lastName, setLastName] = useState(me?.lastName ?? "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setFirstName(me?.firstName ?? "");
    setLastName(me?.lastName ?? "");
  }, [me?.firstName, me?.lastName]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firstName.trim()) return toast.error("First name is required");
    setBusy(true);
    try {
      // 1. Update Supabase Auth user metadata directly
      await supabase.auth.updateUser({
        data: {
          first_name: firstName.trim(),
          last_name: lastName.trim(),
          full_name: `${firstName.trim()} ${lastName.trim()}`.trim(),
        },
      });

      // 2. Update profiles table via RPC update_profile_name
      const { error: rpcError } = await supabase.rpc(
        "update_profile_name" as never,
        {
          p_first_name: firstName.trim(),
          p_last_name: lastName.trim(),
        } as never,
      );

      if (rpcError) {
        // Fallback to updateProfile server function
        const res = await updateProfile({
          data: {
            firstName: firstName.trim(),
            lastName: lastName.trim(),
          },
        });
        if (!res.ok) {
          console.warn("Profiles table update pending SQL migration:", res.error);
        }
      }

      await refresh();
      await qc.invalidateQueries({ queryKey: ["staff"] });
      toast.success("Profile name updated successfully");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-border/60 glass p-5 shadow-glass space-y-4">
        <div>
          <h2 className="font-display text-lg font-bold text-foreground">My Profile</h2>
          <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
            Your name and contact identity displayed on repair orders, digital inspections, and
            customer portal communications.
          </p>
        </div>

        <form onSubmit={handleSave} className="space-y-4 max-w-xl">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">First Name</Label>
              <Input
                className="h-9 rounded-xl border-border/60 bg-card/60 text-xs"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="First name"
                required
                maxLength={100}
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Last Name</Label>
              <Input
                className="h-9 rounded-xl border-border/60 bg-card/60 text-xs"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="Last name"
                maxLength={100}
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 pt-1">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Email Address</Label>
              <div className="flex h-9 items-center rounded-xl border border-border/40 bg-card/30 px-3 text-xs text-muted-foreground font-mono">
                {me?.email}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Current Role</Label>
              <div className="flex h-9 items-center gap-1.5 rounded-xl border border-border/40 bg-card/30 px-3 text-xs font-semibold text-primary">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>{me?.role ? ROLE_LABELS[me.role as Role] : "Member"}</span>
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <Button
              type="submit"
              size="sm"
              disabled={busy || !firstName.trim()}
              className="gap-1.5 rounded-xl bg-primary text-xs font-semibold text-primary-foreground shadow-glow-primary active:scale-95"
            >
              {busy ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Saving…</span>
                </>
              ) : (
                <span>Save Profile Name</span>
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AppearanceTab() {
  const { theme, setTheme } = useTheme();

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-border/60 glass p-5 shadow-glass space-y-4">
        <div>
          <h2 className="font-display text-lg font-bold text-foreground">
            Workshop Themes & Display
          </h2>
          <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
            Choose your preferred color theme. Changes take effect across all workshop boards,
            service queues, and management screens on this device.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 pt-2">
          {THEMES.map((t) => {
            const isSelected = t.id === theme;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTheme(t.id)}
                className={cn(
                  "flex flex-col justify-between gap-3 rounded-2xl border p-4 text-left transition-all active:scale-[0.98]",
                  isSelected
                    ? "border-primary bg-primary/10 shadow-glow-primary/20 ring-1 ring-primary/40"
                    : "border-border/40 bg-card/40 hover:border-border/80 hover:bg-card/70",
                )}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-display text-base font-bold text-foreground">
                      {t.name}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {t.mode === "light" ? (
                        <>
                          <Sun className="h-2.5 w-2.5" /> Light
                        </>
                      ) : (
                        <>
                          <Moon className="h-2.5 w-2.5" /> Dark
                        </>
                      )}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">{t.tagline}</p>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-border/30">
                  <div className="flex -space-x-1.5 overflow-hidden p-0.5 rounded-full border border-border/50 bg-background/50">
                    <span
                      className="inline-block h-4 w-4 rounded-full shadow-xs"
                      style={{ backgroundColor: t.primaryColor }}
                      title="Primary"
                    />
                    <span
                      className="inline-block h-4 w-4 rounded-full shadow-xs"
                      style={{ backgroundColor: t.accentColor }}
                      title="Accent"
                    />
                    <span
                      className="inline-block h-4 w-4 rounded-full border border-border/50 shadow-xs"
                      style={{ backgroundColor: t.bgColor }}
                      title="Background"
                    />
                  </div>

                  {isSelected ? (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary">
                      <Check className="h-3.5 w-3.5" /> Active
                    </span>
                  ) : (
                    <span className="text-xs font-medium text-muted-foreground group-hover:text-foreground">
                      Activate
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

const regionalDefaults: Record<string, { currency: string; locale: string; timezone?: string }> = {
  IN: { currency: "INR", locale: "en-IN", timezone: "Asia/Kolkata" },
  US: { currency: "USD", locale: "en-US" },
  GB: { currency: "GBP", locale: "en-GB", timezone: "Europe/London" },
  CA: { currency: "CAD", locale: "en-CA" },
  AU: { currency: "AUD", locale: "en-AU" },
};

function ShopTab() {
  const { me, refresh } = useAuth();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [tz, setTz] = useState("");
  const [country, setCountry] = useState("");
  const [currency, setCurrency] = useState("");
  const [locale, setLocale] = useState("");
  const [distance, setDistance] = useState("");
  const currencies = Intl.supportedValuesOf("currency");
  const [attempted, setAttempted] = useState(false);
  const missing = (value: string, label: string) =>
    attempted && !value.trim() ? (
      <span role="alert" className="text-xs text-destructive">
        {label} is required.
      </span>
    ) : null;
  const countryNames = new Intl.DisplayNames(undefined, { type: "region" });
  const [flags, setFlags] = useState<Record<string, unknown>>({});
  useEffect(() => {
    if (!me?.shop) return;
    setName(me.shop.name);
    setPhone(me.shop.phone_number ?? "");
    setTz(me.shop.country_code ? me.shop.timezone : "");
    setCountry(me.shop.country_code ?? "");
    setCurrency(me.shop.currency_code ?? "");
    setLocale(me.shop.locale ?? "");
    setDistance(me.shop.distance_unit ?? "");
    setFlags(me.shop.feature_flags);
  }, [me?.shop]);

  async function save() {
    setAttempted(true);
    if (!name.trim() || name.trim() === "My Repair Shop")
      return toast.error("Enter your shop's name");
    if (
      !getCountries().includes(country as CountryCode) ||
      !currencies.includes(currency) ||
      !["km", "mi"].includes(distance) ||
      !locale.trim() ||
      !tz.trim()
    )
      return toast.error("Choose your country, currency, locale, time zone and distance unit");
    try {
      new Intl.DateTimeFormat(locale, { timeZone: tz }).format();
    } catch {
      return toast.error("Enter a valid locale and time zone");
    }
    if (
      me?.shop?.currency_code &&
      currency !== me.shop.currency_code &&
      !confirm(
        "Changing currency applies to draft and future estimates without converting their prices. Published versions keep their original currency. Continue?",
      )
    )
      return;
    if (
      !Number.isInteger(Number(flags.appointment_capacity ?? 4)) ||
      Number(flags.appointment_capacity ?? 4) < 1 ||
      Number(flags.appointment_capacity ?? 4) > 100 ||
      Number(flags.opening_hour ?? 9) < 0 ||
      Number(flags.closing_hour ?? 18) > 24 ||
      Number(flags.opening_hour ?? 9) >= Number(flags.closing_hour ?? 18)
    )
      return toast.error(
        "Use capacity 1–100 and opening hours between 0 and 24, with closing after opening",
      );
    const e164 = phone ? toE164(phone, country as CountryCode) : null;
    if (phone && !e164) return toast.error("Enter a valid shop phone number");
    const { error } = await supabase
      .from("shops")
      .update({
        name: name.trim(),
        phone_number: e164,
        timezone: tz,
        feature_flags: flags as never,
        country_code: country,
        currency_code: currency,
        locale,
        distance_unit: distance,
        setup_completed_at: new Date().toISOString(),
      })
      .eq("id", me!.shop!.id);
    if (error) return err(error);
    toast.success("Shop saved");
    refresh();
  }

  return (
    <div className="max-w-lg space-y-4">
      {!me?.shop?.setup_completed_at && (
        <div className="space-y-2 rounded-lg border bg-primary/5 p-4">
          <h2 className="font-bold">Set up your shop</h2>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li>Choose your shop name, contact details and regional settings below.</li>
            <li>Review your inspection checklist in DVI templates.</li>
            <li>Invite your team from Staff, if you work with others.</li>
            <li>
              Share a service link from an order. WhatsApp opens a draft; review it and press Send.
            </li>
          </ol>
        </div>
      )}
      <label className="block space-y-1 text-sm">
        <span>Country</span>
        <select
          aria-label="Shop country"
          className="block w-full rounded border bg-background p-2"
          value={country}
          onChange={(e) => {
            const nextCountry = e.target.value;
            const previous = regionalDefaults[country];
            const next = regionalDefaults[nextCountry];
            const suggestedDistance = (code: string) =>
              code === "US" || code === "GB" ? "mi" : "km";
            setCountry(nextCountry);
            if (!me?.shop?.setup_completed_at && nextCountry) {
              if (!currency || currency === previous?.currency) setCurrency(next?.currency ?? "");
              if (!locale || locale === previous?.locale)
                setLocale(
                  next?.locale ??
                    new Intl.Locale(navigator.language, { region: nextCountry }).baseName,
                );
              if (!distance || (country && distance === suggestedDistance(country)))
                setDistance(suggestedDistance(nextCountry));
              if (!tz || tz === previous?.timezone)
                setTz(next?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
            }
          }}
        >
          <option value="">Choose your country</option>
          {getCountries().map((code) => (
            <option key={code} value={code}>
              {countryNames.of(code)}
            </option>
          ))}
        </select>
        {missing(country, "Country")}
      </label>
      <label className="block space-y-1 text-sm">
        <span>Currency</span>
        <select
          aria-label="Shop currency"
          className="block w-full rounded border bg-background p-2"
          value={currency}
          onChange={(e) => setCurrency(e.target.value)}
        >
          <option value="">Choose your currency</option>
          {currencies.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
        {missing(currency, "Currency")}
      </label>
      <label className="block space-y-1 text-sm">
        <span>Number and date locale</span>
        <Input
          value={locale}
          onChange={(e) => setLocale(e.target.value)}
          placeholder="For example, en-IN or en-GB"
        />
        {missing(locale, "Number and date locale")}
      </label>
      <label className="block space-y-1 text-sm">
        <span>Distance unit</span>
        <select
          aria-label="Shop distance unit"
          className="block w-full rounded border bg-background p-2"
          value={distance}
          onChange={(e) => setDistance(e.target.value)}
        >
          <option value="">Choose distance unit</option>
          <option value="km">Kilometres</option>
          <option value="mi">Miles</option>
        </select>
        {missing(distance, "Distance unit")}
      </label>
      <div>
        <Label htmlFor="sn">Shop name</Label>
        <Input id="sn" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div>
        <Label htmlFor="sp">Shop phone (shown in customer messages)</Label>
        <Input id="sp" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </div>
      <div>
        <Label htmlFor="tz">Time zone</Label>
        <Input
          id="tz"
          value={tz}
          onChange={(e) => setTz(e.target.value)}
          list="shop-timezones"
          placeholder="For example, Asia/Kolkata"
        />
        <datalist id="shop-timezones">
          {Intl.supportedValuesOf("timeZone").map((zone) => (
            <option key={zone} value={zone} />
          ))}
        </datalist>
        {missing(tz, "Time zone")}
      </div>
      <label className="flex items-center justify-between rounded-md border p-3 text-sm">
        <span>Require approved inspection before entering inspection-gated statuses</span>
        <Switch
          checked={!!flags.require_dvi}
          onCheckedChange={(v) => setFlags({ ...flags, require_dvi: v })}
        />
      </label>
      <p className="rounded-md border p-3 text-sm text-muted-foreground">
        WhatsApp updates open from an order’s Messages tab. Staff review and send each message using
        their active WhatsApp account. Delivery and read receipts are not tracked.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1 text-sm">
          Concurrent appointments
          <input
            className="rounded border bg-background p-2"
            type="number"
            min={1}
            max={100}
            value={Number(flags.appointment_capacity ?? 4)}
            onChange={(e) => setFlags({ ...flags, appointment_capacity: Number(e.target.value) })}
          />
        </label>
        <label className="grid gap-1 text-sm">
          Collection opening hour (shop time)
          <input
            className="rounded border bg-background p-2"
            type="number"
            min={0}
            max={23}
            value={Number(flags.opening_hour ?? 9)}
            onChange={(e) => setFlags({ ...flags, opening_hour: Number(e.target.value) })}
          />
        </label>
        <label className="grid gap-1 text-sm">
          Collection closing hour (shop time)
          <input
            className="rounded border bg-background p-2"
            type="number"
            min={1}
            max={24}
            value={Number(flags.closing_hour ?? 18)}
            onChange={(e) => setFlags({ ...flags, closing_hour: Number(e.target.value) })}
          />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        Collection slots are offered daily during these hours for the next seven days. Starting
        repair labor always requires customer approval and advisor acknowledgment.
      </p>
      <Button onClick={save}>Save</Button>
    </div>
  );
}

function PipelineTab() {
  const statusesResult = useQuery(statusesQuery);
  const { data: statuses = [] } = statusesResult;
  const qc = useQueryClient();
  const [pending, setPending] = useState(0);
  if (statusesResult.isError) {
    return (
      <div
        role="alert"
        className="flex items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm"
      >
        <span>Could not load pipeline settings.</span>
        <Button size="sm" variant="secondary" onClick={() => void statusesResult.refetch()}>
          Retry
        </Button>
      </div>
    );
  }
  async function update(s: Status, patch: Partial<Status>) {
    setPending((count) => count + 1);
    try {
      const { error } = await supabase.from("status_pipelines").update(patch).eq("id", s.id);
      if (error) return err(error);
      await qc.invalidateQueries({ queryKey: ["statuses"] });
      toast.success(`${patch.label ?? s.label} settings saved`);
    } finally {
      setPending((count) => count - 1);
    }
  }
  return (
    <div className="space-y-2">
      <p className="mb-3 text-sm text-muted-foreground">
        Rules apply when an order moves <i>into</i> the status. Changes save when you leave the
        field.
      </p>
      {pending > 0 && (
        <p role="status" className="text-sm">
          Saving pipeline changes…
        </p>
      )}
      {statuses.map((s) => (
        <div
          key={s.id}
          className="grid grid-cols-[2rem_1fr_6rem_6rem] items-center gap-3 rounded-md border bg-card p-3 text-sm"
        >
          <input
            type="color"
            aria-label="Color"
            value={s.color_hex}
            onChange={(e) => update(s, { color_hex: e.target.value })}
            className="h-7 w-7 cursor-pointer rounded bg-transparent"
          />
          <div>
            <Input
              defaultValue={s.label}
              onBlur={(e) => e.target.value !== s.label && update(s, { label: e.target.value })}
            />
            <div className="mt-2 flex flex-wrap gap-4 text-xs text-muted-foreground">
              <Toggle
                label="Needs vendor"
                on={s.requires_parts_vendor}
                set={(v) => update(s, { requires_parts_vendor: v })}
              />
              <Toggle
                label="Needs QC"
                on={s.requires_qc_signoff}
                set={(v) => update(s, { requires_qc_signoff: v })}
              />
              <Toggle
                label="Needs approved DVI"
                on={s.requires_dvi_complete}
                set={(v) => update(s, { requires_dvi_complete: v })}
              />
              <Toggle
                label="Final step"
                on={s.is_terminal}
                set={(v) => update(s, { is_terminal: v })}
              />
            </div>
          </div>
          <div>
            <Label className="text-xs">Cooldown s</Label>
            <Input
              type="number"
              min={0}
              defaultValue={s.cooldown_seconds}
              onBlur={(e) =>
                Number(e.target.value) !== s.cooldown_seconds &&
                update(s, { cooldown_seconds: Number(e.target.value) })
              }
            />
          </div>
          <div>
            <Label className="text-xs">Default min</Label>
            <Input
              type="number"
              min={0}
              defaultValue={s.default_duration_minutes}
              onBlur={(e) =>
                Number(e.target.value) !== s.default_duration_minutes &&
                update(s, { default_duration_minutes: Number(e.target.value) })
              }
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function Toggle({ label, on, set }: { label: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-1.5">
      <Switch checked={on} onCheckedChange={set} className="scale-75" /> {label}
    </label>
  );
}

type EditableCategory = { name: string; items: string[] };

function DviTemplatesTab() {
  const { me } = useAuth();
  const templatesResult = useQuery(dviTemplatesQuery);
  const { data: templates = [] } = templatesResult;
  const qc = useQueryClient();
  const shopId = me?.shop?.id ?? "";
  const [selectedId, setSelectedId] = useState("");
  const [title, setTitle] = useState("");
  const [categories, setCategories] = useState<EditableCategory[]>([]);
  const [isDefault, setIsDefault] = useState(false);
  const [draft, setDraft] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (draft || saving) return;
    if (!templates.length) {
      setSelectedId("");
      return;
    }
    if (!selectedId || !templates.some((tpl) => tpl.id === selectedId)) {
      const preferred = templates.find((tpl) => tpl.is_default) ?? templates[0];
      setSelectedId(preferred!.id);
    }
  }, [draft, saving, selectedId, templates]);

  const selected = templates.find((tpl) => tpl.id === selectedId) ?? null;

  useEffect(() => {
    if (draft || saving) return;
    if (!selected) {
      setTitle("");
      setCategories([]);
      setIsDefault(false);
      return;
    }
    setTitle(selected.title);
    setCategories(normalizeDviCategories(selected.categories, { mergeByName: false }));
    setIsDefault(selected.is_default);
  }, [draft, saving, selected]);

  function createTemplate() {
    setDraft(true);
    setTitle("");
    setCategories([{ name: "", items: [""] }]);
    setIsDefault(!templates.some((template) => template.is_default));
  }

  async function saveTemplate() {
    if ((!draft && !selected) || !shopId || saving) return;
    const nextCategories = categories
      .map((cat) => ({
        name: cat.name.trim(),
        items: cat.items.map((item) => item.trim()).filter(Boolean),
      }))
      .filter((cat) => cat.name && cat.items.length);
    if (!title.trim()) return toast.error("Template title is required");
    if (!nextCategories.length) {
      return toast.error("Add at least one category with at least one item");
    }
    setSaving(true);
    try {
      const { data: id, error } = await supabase.rpc("save_inspection_template", {
        p_template: draft ? undefined : selected!.id,
        p_title: title.trim(),
        p_categories: nextCategories,
        p_default: isDefault,
      });
      if (error) return err(error);
      await qc.invalidateQueries({ queryKey: ["dvi-templates"] });
      setSelectedId(id);
      setDraft(false);
      toast.success("Template saved");
    } finally {
      setSaving(false);
    }
  }

  async function removeTemplate() {
    if (!selected) return;
    const { error } = await supabase.from("dvi_templates").delete().eq("id", selected.id);
    if (error) return err(error);
    await qc.invalidateQueries({ queryKey: ["dvi-templates"] });
    toast.success("Template deleted");
  }

  function updateCategoryName(index: number, name: string) {
    setCategories((prev) => prev.map((cat, i) => (i === index ? { ...cat, name } : cat)));
  }

  function updateItem(index: number, itemIndex: number, value: string) {
    setCategories((prev) =>
      prev.map((cat, i) =>
        i === index
          ? {
              ...cat,
              items: cat.items.map((item, j) => (j === itemIndex ? value : item)),
            }
          : cat,
      ),
    );
  }

  if (templatesResult.isError) {
    return (
      <div
        role="alert"
        className="flex items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm"
      >
        <span>Could not load DVI templates.</span>
        <Button size="sm" variant="secondary" onClick={() => void templatesResult.refetch()}>
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Templates are shop-specific and define the items technicians see in each inspection.
      </p>
      <div className="grid gap-4 md:grid-cols-[16rem_1fr]">
        <div className="space-y-2">
          <Button
            onClick={createTemplate}
            disabled={!templatesResult.isSuccess || saving}
            className="w-full"
            variant="secondary"
          >
            New template
          </Button>
          {templates.map((tpl) => (
            <button
              key={tpl.id}
              disabled={saving}
              onClick={() => {
                setSelectedId(tpl.id);
                setDraft(false);
              }}
              className={`w-full rounded-md border px-3 py-2 text-left text-sm ${!draft && selectedId === tpl.id ? "border-primary bg-primary/10" : "bg-card"}`}
            >
              <div className="font-medium">{tpl.title}</div>
              {tpl.is_default && <div className="label-caps mt-1">default</div>}
            </button>
          ))}
        </div>

        {selected || draft ? (
          <fieldset disabled={saving} className="min-w-0 space-y-4 rounded-lg border p-4">
            <div>
              <Label htmlFor="dvi-title">Template name</Label>
              <Input
                id="dvi-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Template name"
              />
            </div>
            <label className="flex items-center justify-between rounded-md border p-3 text-sm">
              <span>Use as default for new inspections</span>
              <Switch checked={isDefault} onCheckedChange={setIsDefault} />
            </label>

            <div className="space-y-3">
              {categories.map((cat, index) => (
                <div key={`${index}-${cat.name}`} className="rounded-md border bg-card p-3">
                  <div className="mb-1 label-caps text-primary">Category {index + 1}</div>
                  <div className="mb-3 flex items-start gap-2 rounded-md border bg-primary/5 p-2">
                    <Input
                      className="font-semibold"
                      value={cat.name}
                      onChange={(e) => updateCategoryName(index, e.target.value)}
                      placeholder="Category name"
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setCategories((prev) => prev.filter((_, i) => i !== index))}
                    >
                      <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                    </Button>
                  </div>
                  <div className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Items
                  </div>
                  <div className="space-y-2 border-l-2 border-muted pl-3">
                    {cat.items.map((item, itemIndex) => (
                      <div key={`${itemIndex}-${item}`} className="flex gap-2">
                        <Input
                          value={item}
                          onChange={(e) => updateItem(index, itemIndex, e.target.value)}
                          placeholder="Inspection item"
                        />
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() =>
                            setCategories((prev) =>
                              prev.map((entry, i) =>
                                i === index
                                  ? {
                                      ...entry,
                                      items: entry.items.filter((_, j) => j !== itemIndex),
                                    }
                                  : entry,
                              ),
                            )
                          }
                        >
                          <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                        </Button>
                      </div>
                    ))}
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="mt-2"
                    onClick={() =>
                      setCategories((prev) =>
                        prev.map((entry, i) =>
                          i === index ? { ...entry, items: [...entry.items, ""] } : entry,
                        ),
                      )
                    }
                  >
                    Add item
                  </Button>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => setCategories((prev) => [...prev, { name: "", items: [""] }])}
              >
                Add category
              </Button>
              <Button onClick={saveTemplate}>{saving ? "Saving…" : "Save template"}</Button>
              {draft ? (
                <Button variant="ghost" onClick={() => setDraft(false)}>
                  Cancel draft
                </Button>
              ) : (
                <Button variant="destructive" onClick={removeTemplate}>
                  Delete template
                </Button>
              )}
            </div>
          </fieldset>
        ) : (
          <div className="rounded-md border border-dashed p-6 text-sm text-muted-foreground">
            Create a template to configure shop DVI items.
          </div>
        )}
      </div>
    </div>
  );
}

function BaysTab() {
  const { me } = useAuth();
  const baysResult = useQuery(baysQuery);
  const vendorsResult = useQuery(vendorsQuery);
  const { data: bays = [] } = baysResult;
  const { data: vendors = [] } = vendorsResult;
  const qc = useQueryClient();
  const [bayName, setBayName] = useState("");
  const [bayType, setBayType] = useState("general");
  const [vendorName, setVendorName] = useState("");
  const shopId = me?.shop?.id ?? "";

  return (
    <div className="grid gap-8 md:grid-cols-2">
      {(baysResult.isError || vendorsResult.isError) && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm md:col-span-2"
        >
          <span>Could not load bay or vendor settings.</span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void Promise.all([baysResult.refetch(), vendorsResult.refetch()])}
          >
            Retry
          </Button>
        </div>
      )}
      <section>
        <h2 className="mb-3 text-xl font-bold">Bays</h2>
        <div className="space-y-1.5">
          {bays.map((b) => (
            <div
              key={b.id}
              className="flex items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm"
            >
              <span className="flex-1">{b.name}</span>
              <span className="label-caps">{b.bay_type}</span>
              <button
                aria-label={`Delete ${b.name}`}
                onClick={async () => {
                  const { error } = await supabase.from("bays").delete().eq("id", b.id);
                  if (error) return err(error);
                  qc.invalidateQueries({ queryKey: ["bays"] });
                }}
              >
                <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
              </button>
            </div>
          ))}
        </div>
        <form
          className="mt-3 flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const { error } = await supabase.from("bays").insert({
              shop_id: shopId,
              name: bayName.trim(),
              bay_type: bayType,
              display_order: bays.length + 1,
            });
            if (error) return err(error);
            setBayName("");
            qc.invalidateQueries({ queryKey: ["bays"] });
          }}
        >
          <Input
            required
            placeholder="New bay name"
            value={bayName}
            onChange={(e) => setBayName(e.target.value)}
          />
          <Select value={bayType} onValueChange={setBayType}>
            <SelectTrigger className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {["general", "lift", "alignment", "wash"].map((t) => (
                <SelectItem key={t} value={t}>
                  {t}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="submit">Add</Button>
        </form>
      </section>
      <section>
        <h2 className="mb-3 text-xl font-bold">Parts vendors</h2>
        <div className="space-y-1.5">
          {vendors.map((v) => (
            <div
              key={v.id}
              className="flex items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm"
            >
              <span className="flex-1">{v.name}</span>
              <Switch
                checked={v.is_active}
                onCheckedChange={async (on) => {
                  const { error } = await supabase
                    .from("parts_vendors")
                    .update({ is_active: on })
                    .eq("id", v.id);
                  if (error) return err(error);
                  qc.invalidateQueries({ queryKey: ["vendors"] });
                }}
                aria-label="Active"
              />
            </div>
          ))}
        </div>
        <form
          className="mt-3 flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const { error } = await supabase
              .from("parts_vendors")
              .insert({ shop_id: shopId, name: vendorName.trim() });
            if (error) return err(error);
            setVendorName("");
            qc.invalidateQueries({ queryKey: ["vendors"] });
          }}
        >
          <Input
            required
            placeholder="Vendor name"
            value={vendorName}
            onChange={(e) => setVendorName(e.target.value)}
          />
          <Button type="submit">Add</Button>
        </form>
      </section>
    </div>
  );
}

function StaffTab() {
  const { can, me } = useAuth();
  const staffResult = useQuery(staffQuery);
  const { data: staff = [] } = staffResult;
  const invitesResult = useQuery({
    queryKey: ["invites", me?.shop?.id],
    enabled: can("staff.manage") && !!me?.shop?.id,
    queryFn: async () =>
      (
        await supabase
          .from("staff_invites")
          .select("*")
          .eq("shop_id", me!.shop!.id)
          .order("created_at")
      ).data ?? [],
  });
  const { data: invites = [], refetch } = invitesResult;
  const qc = useQueryClient();
  type InviteRole = "advisor" | "technician" | "parts_specialist" | "owner";
  const [f, setF] = useState({
    email: "",
    firstName: "",
    lastName: "",
    role: "advisor" as InviteRole,
  });
  const [inviteBusy, setInviteBusy] = useState(false);

  return (
    <div className="space-y-6">
      {(staffResult.isError || invitesResult.isError) && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm"
        >
          <span>Could not load staff or invite data.</span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void Promise.all([staffResult.refetch(), invitesResult.refetch()])}
          >
            Retry
          </Button>
        </div>
      )}
      <div className="space-y-1.5">
        {staff.map((s) => (
          <div
            key={s.id}
            className="flex items-center gap-3 rounded-md border bg-card px-3 py-2 text-sm"
          >
            <span className="flex-1">
              {s.first_name} {s.last_name}{" "}
              <span className="text-muted-foreground">· {s.email}</span>
            </span>
            {can("staff.manage") && s.id !== me?.userId && s.role !== "app_manager" ? (
              <StaffRole userId={s.id} current={s.role as Role} />
            ) : (
              <span className="label-caps">{s.role ? ROLE_LABELS[s.role as Role] : ""}</span>
            )}
            {can("staff.manage") && s.id !== me?.userId && s.role !== "app_manager" && (
              <Switch
                checked={s.is_active}
                aria-label="Active"
                onCheckedChange={async (on) => {
                  const { error } = await supabase.rpc("set_staff_active", {
                    p_user_id: s.id,
                    p_active: on,
                  });
                  if (error) return err(error);
                  qc.invalidateQueries({ queryKey: ["staff"] });
                }}
              />
            )}
          </div>
        ))}
        {invites.map((i) => (
          <div
            key={i.id}
            className="flex items-center gap-3 rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground"
          >
            <span className="flex-1">
              {i.first_name} {i.last_name} · {i.email}
            </span>
            <span className="label-caps">invited · {ROLE_LABELS[i.role as Role]}</span>
            <ActionButton action="invite_cancel" data={{ id: i.id }}>
              Cancel invitation
            </ActionButton>
            <Button
              size="sm"
              variant="secondary"
              disabled={inviteBusy}
              onClick={async () => {
                setInviteBusy(true);
                try {
                  const result = await inviteStaff({
                    data: {
                      email: i.email,
                      firstName: i.first_name,
                      lastName: i.last_name,
                      role: i.role as InviteRole,
                      resend: true,
                    },
                  });
                  if (!result.ok) err(result.error);
                  else
                    toast.success(
                      result.data.emailed
                        ? "Invitation resent"
                        : "Email could not be sent — ask the team member to sign up with this email",
                    );
                } catch (error) {
                  err(error);
                } finally {
                  setInviteBusy(false);
                }
              }}
            >
              Resend
            </Button>
          </div>
        ))}
      </div>
      {can("staff.manage") && (
        <form
          className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            setInviteBusy(true);
            try {
              const res = await inviteStaff({ data: f });
              if (!res.ok) return err(res.error);
              toast.success(
                res.data.emailed
                  ? "Invitation emailed"
                  : "Invite saved — ask them to sign up with this email",
              );
              setF({ email: "", firstName: "", lastName: "", role: "advisor" });
              refetch();
              qc.invalidateQueries({ queryKey: ["staff"] });
            } catch (error) {
              err(error);
            } finally {
              setInviteBusy(false);
            }
          }}
        >
          <div className="label-caps sm:col-span-2">Invite a team member</div>
          <Input
            required
            placeholder="First name"
            value={f.firstName}
            onChange={(e) => setF({ ...f, firstName: e.target.value })}
          />
          <Input
            required
            placeholder="Last name"
            value={f.lastName}
            onChange={(e) => setF({ ...f, lastName: e.target.value })}
          />
          <Input
            required
            type="email"
            placeholder="Email"
            value={f.email}
            onChange={(e) => setF({ ...f, email: e.target.value })}
          />
          <Select value={f.role} onValueChange={(v) => setF({ ...f, role: v as InviteRole })}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(["advisor", "technician", "parts_specialist", "owner"] as Role[]).map((r) => (
                <SelectItem key={r} value={r}>
                  {ROLE_LABELS[r]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="submit" className="sm:col-span-2" disabled={inviteBusy}>
            {inviteBusy ? "Sending…" : "Send invite"}
          </Button>
        </form>
      )}
    </div>
  );
}

function StaffRole({ userId, current }: { userId: string; current: Role }) {
  const [role, setRole] = useState(current);
  return (
    <div className="flex gap-2">
      <select
        aria-label="Staff role"
        className="rounded border bg-background p-1 text-sm"
        value={role}
        onChange={(e) => setRole(e.target.value as Role)}
      >
        {(["advisor", "technician", "parts_specialist", "owner", "mso_admin"] as Role[]).map(
          (r) => (
            <option key={r} value={r} disabled={r === "mso_admin"}>
              {ROLE_LABELS[r]}
            </option>
          ),
        )}
      </select>
      <ActionButton action="staff_role" data={{ userId, role }} disabled={role === current}>
        Save role
      </ActionButton>
    </div>
  );
}

type RolePermRow = {
  role: Role;
  permission: Permission;
  enabled: boolean;
};

function AccessManagementTab() {
  const { refresh } = useAuth();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Partial<Record<Role, Set<Permission>>>>({});
  const [savingRole, setSavingRole] = useState<Role | null>(null);

  const query = useQuery({
    queryKey: ["app-role-permissions"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("app_role_permissions")
        .select("role,permission,enabled");
      if (error) throw error;
      return (data ?? []) as unknown as RolePermRow[];
    },
  });

  const savedByRole = new Map<Role, Set<Permission>>();
  for (const r of CONFIGURABLE_ROLES) {
    savedByRole.set(r, new Set<Permission>());
  }
  for (const row of query.data ?? []) {
    if (row.enabled && savedByRole.has(row.role)) {
      savedByRole.get(row.role)!.add(row.permission);
    }
  }

  const currentFor = (role: Role) => draft[role] ?? savedByRole.get(role) ?? new Set<Permission>();

  const isDirty = (role: Role) => {
    const cur = currentFor(role);
    const saved = savedByRole.get(role) ?? new Set<Permission>();
    if (cur.size !== saved.size) return true;
    for (const p of cur) if (!saved.has(p)) return true;
    return false;
  };

  function togglePermission(role: Role, perm: Permission) {
    const next = new Set(currentFor(role));
    if (next.has(perm)) next.delete(perm);
    else next.add(perm);
    setDraft((prev) => ({ ...prev, [role]: next }));
  }

  function resetRoleToDefaults(role: Role) {
    const defaults = new Set([...ROLE_PERMISSIONS[role]].filter((p) => p !== "roles.manage"));
    setDraft((prev) => ({ ...prev, [role]: defaults }));
  }

  async function saveRole(role: Role) {
    setSavingRole(role);
    try {
      const perms = [...currentFor(role)].filter((p) => p !== "roles.manage");
      const { error } = await supabase.rpc("set_role_permissions", {
        p_role: role,
        p_permissions: perms,
      });
      if (error) return err(error);
      setDraft((prev) => {
        const copy = { ...prev };
        delete copy[role];
        return copy;
      });
      await qc.invalidateQueries({ queryKey: ["app-role-permissions"] });
      await refresh();
      toast.success(`Updated permissions for ${ROLE_LABELS[role]}`);
    } finally {
      setSavingRole(null);
    }
  }

  const groups = [...new Set(PERMISSION_CATALOG.map((p) => p.group))];

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 text-xs leading-relaxed">
        <div className="flex items-center gap-2 font-semibold text-foreground">
          <ShieldCheck className="h-4 w-4 text-primary" />
          <span>Platform-wide Role Access Management</span>
        </div>
        <p className="mt-1 text-muted-foreground">
          Changes here apply globally across all shops. Only the{" "}
          <strong>Application manager</strong> role can access these settings, and{" "}
          <code>roles.manage</code> cannot be granted to other roles.
        </p>
      </div>

      {query.isError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive"
        >
          <span>Could not load role permissions.</span>
          <Button size="sm" variant="secondary" onClick={() => void query.refetch()}>
            Retry
          </Button>
        </div>
      ) : query.isPending ? (
        <p className="text-xs text-muted-foreground">Loading global role permissions…</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {CONFIGURABLE_ROLES.map((role) => {
              const dirty = isDirty(role);
              const busy = savingRole === role;
              return (
                <div
                  key={role}
                  className="flex items-center gap-2 rounded-xl border border-border/60 bg-card/60 px-3 py-2 text-xs"
                >
                  <span className="font-semibold">{ROLE_LABELS[role]}</span>
                  <span className="font-mono text-muted-foreground">{currentFor(role).size}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-[11px]"
                    disabled={busy}
                    onClick={() => resetRoleToDefaults(role)}
                  >
                    Defaults
                  </Button>
                  <Button
                    size="sm"
                    className="h-7 px-2.5 text-[11px]"
                    disabled={!dirty || busy}
                    onClick={() => void saveRole(role)}
                  >
                    {busy ? "Saving…" : "Save"}
                  </Button>
                </div>
              );
            })}
          </div>

          <div className="overflow-x-auto rounded-xl border border-border/60 bg-card/40">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border/60 bg-muted/40">
                  <th className="min-w-[260px] p-3 font-semibold">Permission</th>
                  {CONFIGURABLE_ROLES.map((role) => (
                    <th key={role} className="p-3 text-center font-semibold whitespace-nowrap">
                      {ROLE_LABELS[role]}
                    </th>
                  ))}
                  <th className="p-3 text-center font-semibold whitespace-nowrap text-primary">
                    {ROLE_LABELS.app_manager}
                  </th>
                </tr>
              </thead>
              <tbody>
                {groups.map((group) => (
                  <Fragment key={group}>
                    <tr className="border-b border-border/40 bg-muted/20">
                      <td
                        colSpan={CONFIGURABLE_ROLES.length + 2}
                        className="px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-primary"
                      >
                        {group}
                      </td>
                    </tr>
                    {PERMISSION_CATALOG.filter((p) => p.group === group).map((perm) => (
                      <tr
                        key={perm.key}
                        className="border-b border-border/30 last:border-b-0 hover:bg-muted/20"
                      >
                        <td className="p-3">
                          <div className="font-medium text-foreground">{perm.label}</div>
                          <div className="text-[11px] text-muted-foreground">
                            <code>{perm.key}</code> · {perm.description}
                          </div>
                        </td>
                        {CONFIGURABLE_ROLES.map((role) => {
                          const checked = currentFor(role).has(perm.key);
                          return (
                            <td key={role} className="p-3 text-center">
                              {perm.appManagerOnly ? (
                                <span
                                  className="text-[11px] text-muted-foreground"
                                  title="Locked to Application manager"
                                >
                                  —
                                </span>
                              ) : (
                                <input
                                  type="checkbox"
                                  aria-label={`${ROLE_LABELS[role]} — ${perm.label}`}
                                  checked={checked}
                                  disabled={savingRole === role}
                                  onChange={() => togglePermission(role, perm.key)}
                                  className="h-4 w-4 accent-primary cursor-pointer"
                                />
                              )}
                            </td>
                          );
                        })}
                        <td className="p-3 text-center">
                          <span
                            className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary/15 text-[11px] font-bold text-primary"
                            title="Always enabled for Application manager"
                          >
                            ✓
                          </span>
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
