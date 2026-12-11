'use client';

import React, { useEffect, useState } from 'react';
import { ShieldCheck, ShieldAlert, KeyRound, Copy, Check, Loader2 } from 'lucide-react';

interface TwoFactorStatus {
  enabled: boolean;
  envEnforced: boolean;
  enrolledAt: string | null;
  backupCodesRemaining: number;
}

interface SetupData {
  qrDataUrl: string;
  manualSecret: string;
  otpAuthUri: string;
}

export default function AdminTwoFactorSettings() {
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [setupData, setSetupData] = useState<SetupData | null>(null);
  const [verifyCode, setVerifyCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [showDisableForm, setShowDisableForm] = useState(false);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedBackups, setCopiedBackups] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const loadStatus = async () => {
    try {
      const res = await fetch('/api/admin/auth/2fa', { credentials: 'include' });
      if (!res.ok) return;
      const data = await res.json();
      setStatus({
        enabled: Boolean(data.enabled),
        envEnforced: Boolean(data.envEnforced),
        enrolledAt: data.enrolledAt ?? null,
        backupCodesRemaining: Number(data.backupCodesRemaining) || 0,
      });
    } catch {
      // Non-fatal
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  const handleStartSetup = async () => {
    setError(null);
    setSuccessMessage(null);
    setBackupCodes(null);
    setBusy(true);
    try {
      const res = await fetch('/api/admin/auth/2fa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'setup' }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.qrDataUrl) {
        setError(data?.error || 'Could not initialize 2FA setup.');
        return;
      }
      setSetupData({
        qrDataUrl: data.qrDataUrl,
        manualSecret: data.manualSecret,
        otpAuthUri: data.otpAuthUri,
      });
      setVerifyCode('');
    } catch {
      setError('Network error while starting 2FA setup.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyCode.trim()) return;
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/admin/auth/2fa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'confirm', totpCode: verifyCode.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.enabled) {
        setError(data?.error || 'Invalid verification code.');
        return;
      }
      setSetupData(null);
      setVerifyCode('');
      setBackupCodes(Array.isArray(data.backupCodes) ? data.backupCodes : null);
      setSuccessMessage('Two-factor authentication is now enabled on your admin account.');
      await loadStatus();
    } catch {
      setError('Network error while confirming 2FA.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);
    setBusy(true);
    try {
      const res = await fetch('/api/admin/auth/2fa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          action: 'disable',
          password: disablePassword,
          totpCode: disableCode.trim(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error || 'Could not disable 2FA.');
        return;
      }
      setShowDisableForm(false);
      setDisablePassword('');
      setDisableCode('');
      setBackupCodes(null);
      setSuccessMessage('Two-factor authentication has been disabled.');
      await loadStatus();
    } catch {
      setError('Network error while disabling 2FA.');
    } finally {
      setBusy(false);
    }
  };

  const copyText = (text: string, which: 'secret' | 'backups') => {
    try {
      void navigator.clipboard.writeText(text);
      if (which === 'secret') {
        setCopiedSecret(true);
        setTimeout(() => setCopiedSecret(false), 2000);
      } else {
        setCopiedBackups(true);
        setTimeout(() => setCopiedBackups(false), 2000);
      }
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <section className="rounded-xl border border-[#232636] bg-[#161824] p-4 sm:p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_2px_4px_rgba(0,0,0,0.2)] space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
              status?.enabled
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                : 'bg-amber-500/15 border-amber-500/30 text-amber-400'
            }`}
          >
            {status?.enabled ? (
              <ShieldCheck className="w-5 h-5" />
            ) : (
              <ShieldAlert className="w-5 h-5" />
            )}
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-semibold text-[#f7f8f8]">
                Admin Two-Factor Authentication (TOTP / Google Authenticator)
              </h2>
              {!loading && status && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                    status.enabled
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                  }`}
                >
                  {status.enabled ? 'Enabled' : 'Not Enabled'}
                </span>
              )}
            </div>
            <p className="text-xs text-[#8a8f98] mt-1">
              {status?.enabled
                ? `Protected with TOTP authenticator.${status.backupCodesRemaining > 0 ? ` ${status.backupCodesRemaining} single-use backup codes remaining.` : ''}`
                : 'Require a 6-digit Google Authenticator code in addition to your password when signing into Admin.'}
            </p>
          </div>
        </div>

        {!loading && status && !setupData && (
          <div className="flex items-center gap-2 shrink-0">
            {!status.enabled ? (
              <button
                type="button"
                onClick={handleStartSetup}
                disabled={busy}
                className="h-9 px-4 rounded-lg bg-[#5e6ad2] hover:bg-[#6d78d5] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
                <span>Enable 2FA</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setShowDisableForm((prev) => !prev);
                  setError(null);
                }}
                disabled={busy || (status.envEnforced && !status.enrolledAt)}
                className="h-9 px-3.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-semibold cursor-pointer disabled:opacity-40 transition-colors"
              >
                {showDisableForm ? 'Cancel' : 'Disable 2FA'}
              </button>
            )}
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      {successMessage && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
          {successMessage}
        </div>
      )}

      {/* Setup QR & Confirm Step */}
      {setupData && (
        <div className="rounded-xl border border-[#232636] bg-[#10121b] p-4 grid gap-4 sm:grid-cols-[200px_1fr] items-start">
          <div className="bg-white p-2 rounded-lg w-fit mx-auto sm:mx-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={setupData.qrDataUrl} alt="Scan with Google Authenticator" className="w-44 h-44 block" />
          </div>

          <form onSubmit={handleConfirmSetup} className="space-y-3">
            <div>
              <p className="text-xs font-semibold text-[#f7f8f8]">
                1. Scan this QR code in Google Authenticator, Authy, or 1Password
              </p>
              <p className="text-[11px] text-[#8a8f98] mt-1">
                Or enter this secret key manually:
              </p>
              <div className="mt-1.5 flex items-center gap-2">
                <code className="rounded bg-[#161824] border border-[#232636] px-2.5 py-1 text-xs font-mono text-emerald-300 break-all">
                  {setupData.manualSecret}
                </code>
                <button
                  type="button"
                  onClick={() => copyText(setupData.manualSecret, 'secret')}
                  className="h-7 px-2 rounded bg-[#232636] text-[#f7f8f8] text-[11px] inline-flex items-center gap-1 cursor-pointer hover:bg-[#2d3147]"
                >
                  {copiedSecret ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedSecret ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#f7f8f8] mb-1.5">
                2. Enter the 6-digit code to activate 2FA
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="000000"
                  required
                  className="w-36 rounded-lg border border-[#232636] bg-[#161824] px-3 py-2 text-base sm:text-xs font-mono tracking-widest text-[#f7f8f8] outline-none focus:border-[#5e6ad2]"
                />
                <button
                  type="submit"
                  disabled={busy || verifyCode.length !== 6}
                  className="h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {busy ? 'Activating...' : 'Verify & Activate'}
                </button>
                <button
                  type="button"
                  onClick={() => setSetupData(null)}
                  className="h-9 px-3 rounded-lg text-xs text-[#8a8f98] hover:text-[#f7f8f8] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* One-Time Backup Recovery Codes (shown once after activation) */}
      {backupCodes && backupCodes.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-amber-300">
              Save these single-use backup recovery codes (shown only once)
            </p>
            <button
              type="button"
              onClick={() => copyText(backupCodes.join('\n'), 'backups')}
              className="h-7 px-2.5 rounded bg-amber-500/20 text-amber-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-amber-500/30"
            >
              {copiedBackups ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{copiedBackups ? 'Copied' : 'Copy All'}</span>
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {backupCodes.map((code) => (
              <code
                key={code}
                className="rounded bg-[#10121b] border border-amber-500/20 px-2.5 py-1.5 text-center text-xs font-mono text-[#f7f8f8]"
              >
                {code}
              </code>
            ))}
          </div>
        </div>
      )}

      {/* Disable 2FA Verification Form */}
      {showDisableForm && (
        <form
          onSubmit={handleDisable}
          className="rounded-xl border border-rose-500/20 bg-[#10121b] p-4 space-y-3"
        >
          <p className="text-xs text-[#8a8f98]">
            Confirm your current password and a valid authenticator/backup code to disable 2FA.
          </p>
          <div className="grid sm:grid-cols-2 gap-3">
            <input
              type="password"
              value={disablePassword}
              onChange={(e) => setDisablePassword(e.target.value)}
              placeholder="Current admin password"
              required
              className="rounded-lg border border-[#232636] bg-[#161824] px-3 py-2 text-base sm:text-xs text-[#f7f8f8] outline-none focus:border-rose-500"
            />
            <input
              type="text"
              value={disableCode}
              onChange={(e) => setDisableCode(e.target.value.toUpperCase())}
              placeholder="6-digit code or backup code"
              required
              className="rounded-lg border border-[#232636] bg-[#161824] px-3 py-2 text-base sm:text-xs font-mono text-[#f7f8f8] outline-none focus:border-rose-500"
            />
          </div>
          <button
            type="submit"
            disabled={busy || !disablePassword || !disableCode.trim()}
            className="h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {busy ? 'Disabling...' : 'Confirm Disable 2FA'}
          </button>
        </form>
      )}
    </section>
  );
}
