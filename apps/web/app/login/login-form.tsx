"use client";
import { useEffect, useState } from "react";
import { Lock, LogIn, Send, Wallet } from "lucide-react";
import { Button, Card, Input, Label } from "@/components/ui";
import { api } from "@/lib/utils";

function goNext() {
  const next = new URLSearchParams(window.location.search).get("next");
  window.location.href = next?.startsWith("/") && !next.startsWith("//") ? next : "/";
}

export function LoginForm({ bot }: { bot?: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("t");
    if (t) {
      setToken(t);
      // Drop the token from the address bar and history.
      window.history.replaceState(null, "", "/login");
    }
  }, []);

  async function signIn(body: object) {
    setBusy(true);
    setError("");
    try {
      await api("/api/v1/auth/login", { method: "POST", body: JSON.stringify(body) });
      goNext();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center px-4">
      <Card className="w-full max-w-sm p-6">
        <div className="mb-6 flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent text-accent-fg"><Wallet className="h-4 w-4" /></div>
          <div>
            <div className="font-semibold">Taka Ledger</div>
            <div className="text-xs text-muted">Your personal finance dashboard</div>
          </div>
        </div>

        {token ? (
          <div className="space-y-4">
            <p className="text-sm text-fg-2">You opened a login link from the Telegram bot.</p>
            {error && <p className="text-sm text-bad">{error}</p>}
            <Button className="w-full" disabled={busy} onClick={() => signIn({ token })}>
              <LogIn className="h-4 w-4" /> {busy ? "Signing in…" : "Continue to my dashboard"}
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <ol className="space-y-2 text-sm text-fg-2">
              <li>1. Open the bot in Telegram{bot ? <> (<a className="font-medium text-accent underline-offset-2 hover:underline" href={`https://t.me/${bot}`}>@{bot}</a>)</> : ""}.</li>
              <li>2. Send <code className="rounded bg-surface-2 px-1">/login</code></li>
              <li>3. Tap the link it sends you.</li>
            </ol>
            {bot && (
              <a href={`https://t.me/${bot}?text=/login`} className="block">
                <Button className="w-full" type="button"><Send className="h-4 w-4" /> Open Telegram</Button>
              </a>
            )}
            {!showPassword ? (
              <button type="button" onClick={() => setShowPassword(true)} className="w-full text-center text-xs text-muted hover:text-fg-2">Owner sign-in with password</button>
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); signIn({ password }); }} className="space-y-3 border-t border-border pt-4">
                <div>
                  <Label htmlFor="pw">Owner password</Label>
                  <Input id="pw" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
                </div>
                {error && <p className="text-sm text-bad">{error}</p>}
                <Button className="w-full" variant="outline" disabled={busy || !password}><Lock className="h-4 w-4" /> {busy ? "Signing in…" : "Sign in"}</Button>
              </form>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
