import * as React from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
export function Verification() {
  const { signOut } = useAuth();
  const [factor, set] = React.useState<{ id: string; qr?: string }>();
  const [error, fail] = React.useState("");
  const [busy, wait] = React.useState(false);
  async function verify(code?: string) {
    wait(true);
    fail("");
    try {
      const mfa = supabase.auth.mfa;
      if (factor && code) {
        const result = await mfa.challengeAndVerify({ factorId: factor.id, code });
        if (result.error) throw result.error;
        location.reload();
        return;
      }
      const current = await mfa.listFactors();
      if (current.error) throw current.error;
      if (current.data.totp[0]) {
        set({ id: current.data.totp[0].id });
        return;
      }
      const enroll = await mfa.enroll({
        factorType: "totp",
        friendlyName: "Workshop " + Date.now(),
      });
      if (enroll.error) throw enroll.error;
      set({ id: enroll.data.id, qr: enroll.data.totp.qr_code });
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="access-page mx-auto max-w-md p-6">
      <h2 className="font-semibold">Authenticator verification</h2>
      {factor ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void verify(String(new FormData(e.currentTarget).get("code")));
          }}
        >
          {factor.qr && (
            <>
              <p>Scan this code with your authenticator app.</p>
              <img
                width={200}
                height={200}
                className="aspect-square max-w-full"
                alt="Authenticator setup code"
                src={factor.qr}
              />
            </>
          )}
          <label>
            Six-digit code
            <input
              className="m-2 border p-2"
              name="code"
              autoComplete="one-time-code"
              inputMode="numeric"
              pattern="[0-9]{6}"
              required
            />
          </label>
          <button disabled={busy}>Verify</button>
        </form>
      ) : (
        <button disabled={busy} onClick={() => verify()}>
          Set up or verify authenticator
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="ml-3" onClick={() => signOut()}>
        Sign out
      </button>
    </section>
  );
}
