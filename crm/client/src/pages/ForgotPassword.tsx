import { useState } from "react";
import { Link } from "wouter";
import { Users, ArrowRight, Mail, KeyRound } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { AuthShell, AuthError, authButtonClass, authInputClass, authLabelClass } from "@/components/auth/AuthShell";

async function post(path: string, body: unknown): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(path, {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, message: data?.message ?? (res.ok ? "" : "Something went wrong. Please try again.") };
  } catch {
    return { ok: false, message: "Could not reach the server. Check your connection and try again." };
  }
}

/**
 * Compass CRM password help (route: /forgot-password).
 * Everyone can reset their own password by email: we send a 6-digit code to their account address, then
 * they choose a new password. A manager or admin can still set a temporary password from Team Management.
 */
export default function ForgotPassword() {
  const [step, setStep] = useState<"help" | "email" | "code" | "done">("help");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  const sendCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true); setError(""); setInfo("");
    const r = await post("/api/crm/auth/forgot", { email });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setInfo(r.message);
    setStep("code");
  };

  const reset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (pw !== pw2) return setError("The two passwords don't match.");
    setBusy(true);
    const r = await post("/api/crm/auth/reset", { email, code, newPassword: pw });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setStep("done");
  };

  if (step === "email" || step === "code") {
    return (
      <AuthShell
        title="Reset your password"
        subtitle={step === "email" ? "Enter the email address you sign in with." : "Enter the 6-digit code we emailed you and choose a new password."}
      >
        {step === "email" ? (
          <form onSubmit={sendCode} className="space-y-4">
            <AuthError message={error} testId="text-reset-error" />
            <div className="space-y-2">
              <Label htmlFor="reset-email" className={authLabelClass}>Email</Label>
              <Input id="reset-email" type="email" autoComplete="email" required value={email}
                onChange={(e) => setEmail(e.target.value)} className={authInputClass} data-testid="input-reset-email" />
            </div>
            <Button type="submit" disabled={busy || !email} className={authButtonClass} data-testid="button-send-code">
              <Mail className="w-4 h-4 mr-2" />{busy ? "Sending…" : "Email me a code"}
            </Button>
          </form>
        ) : (
          <form onSubmit={reset} className="space-y-4">
            {info && <p className="text-sm text-white/60 bg-white/5 border border-white/10 rounded-xl px-4 py-3">{info}</p>}
            <AuthError message={error} testId="text-reset-error" />
            <div className="space-y-2">
              <Label htmlFor="reset-code" className={authLabelClass}>6-digit code</Label>
              <Input id="reset-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className={authInputClass} data-testid="input-reset-code" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="reset-pw" className={authLabelClass}>New password</Label>
              <Input id="reset-pw" type="password" autoComplete="new-password" required value={pw}
                onChange={(e) => setPw(e.target.value)} className={authInputClass} data-testid="input-reset-password" />
              <p className="text-xs text-white/40">At least 12 characters, with upper and lower case letters, a number and a special character.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="reset-pw2" className={authLabelClass}>Confirm new password</Label>
              <Input id="reset-pw2" type="password" autoComplete="new-password" required value={pw2}
                onChange={(e) => setPw2(e.target.value)} className={authInputClass} data-testid="input-reset-password-confirm" />
            </div>
            <Button type="submit" disabled={busy || code.length !== 6 || !pw} className={authButtonClass} data-testid="button-reset-password">
              <KeyRound className="w-4 h-4 mr-2" />{busy ? "Saving…" : "Set new password"}
            </Button>
            <button type="button" onClick={() => sendCode()} disabled={busy} className="w-full text-sm text-white/50 hover:text-white/80 underline">
              Send a new code
            </button>
          </form>
        )}
        <button type="button" onClick={() => { setStep("help"); setError(""); }} className="w-full text-sm text-white/50 hover:text-white/80">
          Back
        </button>
      </AuthShell>
    );
  }

  if (step === "done") {
    return (
      <AuthShell title="Password updated" subtitle="You can sign in with your new password now.">
        <Link href="/login" data-testid="button-reset-done-login" className={`${authButtonClass} flex items-center justify-center gap-2`}>
          <ArrowRight className="w-4 h-4" />
          Go to Sign In
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Forgot your password?" subtitle="No worries — here's how to get back in.">
      <div className="bg-[#7c3aed]/10 border border-[#7c3aed]/25 rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#7c3aed]/20 flex items-center justify-center flex-shrink-0">
            <KeyRound className="w-5 h-5 text-[#a78bfa]" />
          </div>
          <h3 className="font-display font-bold text-white">Reset it yourself</h3>
        </div>
        <p className="text-sm text-white/60 leading-relaxed">
          We'll email a one-time code to the address you sign in with, then you choose a new password.
        </p>
        <Button type="button" onClick={() => { setStep("email"); setError(""); }} className={authButtonClass} data-testid="button-reset-by-email">
          <Mail className="w-4 h-4 mr-2" />Reset by email
        </Button>
      </div>

      <div className="bg-white/5 border border-white/10 rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center flex-shrink-0">
            <Users className="w-5 h-5 text-white/70" />
          </div>
          <h3 className="font-display font-bold text-white">Can't get the email?</h3>
        </div>
        <p className="text-sm text-white/60 leading-relaxed">
          Your General Manager, Office Administrator or Sales Manager can set a temporary password for you from the Team Management page.
          You'll be asked to choose a new one when you log in.
        </p>
      </div>

      <Link
        href="/login"
        data-testid="button-back-to-login"
        className={`${authButtonClass} flex items-center justify-center gap-2`}
      >
        <ArrowRight className="w-4 h-4 rotate-180" />
        Back to Sign In
      </Link>
    </AuthShell>
  );
}
