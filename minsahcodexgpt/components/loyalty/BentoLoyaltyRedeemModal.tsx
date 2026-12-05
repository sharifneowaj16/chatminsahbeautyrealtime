'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useAuth } from '@/contexts/AuthContext';
import {
  X,
  History,
  Sparkles,
  ArrowRight,
  ShoppingBag,
  Ticket,
  Users,
  Download,
  Check,
  Loader2,
} from 'lucide-react';

interface BentoLoyaltyRedeemModalProps {
  isOpen?: boolean;
  onClose?: () => void;
  onOpenBreakdown?: () => void;
}

type FilterType = 'all' | 'earned' | 'spent' | 'vouchers';

interface LoyaltySummaryResponse {
  currentPoints: number;
  cashValueBdt: number;
  referralCode: string | null;
  tier: {
    label: string;
    nextTierLabel: string | null;
    nextTierMinPoints: number | null;
    pointsToNext: number;
    progressPct: number;
  };
  transactions: Array<{
    id: string;
    type: 'earned' | 'redeemed';
    category: 'earned' | 'spent' | 'vouchers';
    points: number;
    description: string;
    code?: string;
    createdAt: string;
  }>;
}

export function BentoLoyaltyRedeemModal({
  isOpen: controlledIsOpen,
  onClose: controlledOnClose,
  onOpenBreakdown,
}: BentoLoyaltyRedeemModalProps) {
  const { user } = useAuth();
  const [internalOpen, setInternalOpen] = useState(false);
  const [activeFilter, setActiveFilter] = useState<FilterType>('all');
  const [summary, setSummary] = useState<LoyaltySummaryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedRef, setCopiedRef] = useState(false);

  const isModalOpen = controlledIsOpen !== undefined ? controlledIsOpen : internalOpen;

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/loyalty/summary', { credentials: 'include', cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as LoyaltySummaryResponse;
        setSummary(data);
      }
    } catch {
      // Keep fallback balance from AuthContext
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isModalOpen) {
      void loadSummary();
    }
  }, [isModalOpen, loadSummary]);

  useEffect(() => {
    const handleOpen = () => setInternalOpen(true);
    const handleClose = () => setInternalOpen(false);
    window.addEventListener('minsah:open-loyalty-modal', handleOpen);
    window.addEventListener('minsah:close-loyalty-modal', handleClose);
    return () => {
      window.removeEventListener('minsah:open-loyalty-modal', handleOpen);
      window.removeEventListener('minsah:close-loyalty-modal', handleClose);
    };
  }, []);

  const handleCloseModal = () => {
    if (controlledOnClose) controlledOnClose();
    else setInternalOpen(false);
  };

  const handleSwitchToBreakdown = () => {
    handleCloseModal();
    if (onOpenBreakdown) onOpenBreakdown();
    else window.dispatchEvent(new CustomEvent('minsah:open-tier-breakdown'));
  };

  const handleDownloadStatement = () => {
    const rows = [
      ['Date', 'Type', 'Points', 'Description'],
      ...(summary?.transactions ?? []).map((tx) => [
        new Date(tx.createdAt).toISOString().slice(0, 10),
        tx.type,
        tx.type === 'earned' ? `+${tx.points}` : `-${tx.points}`,
        `"${tx.description.replace(/"/g, '""')}"`,
      ]),
    ];
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `minsah-glow-points-statement-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  if (!isModalOpen) return null;

  const points = summary?.currentPoints ?? user?.loyaltyPoints ?? 0;
  const cashValue = summary?.cashValueBdt ?? Math.floor(points / 100);
  const allTx = summary?.transactions ?? [];
  const filteredTx = allTx.filter((tx) => {
    if (activeFilter === 'all') return true;
    if (activeFilter === 'earned') return tx.type === 'earned';
    if (activeFilter === 'spent') return tx.type === 'redeemed';
    return tx.category === 'vouchers';
  });

  return (
    <div
      id="reward-claim-modal"
      className="fixed inset-0 z-[180] flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-x-hidden"
    >
      <div
        className="fixed inset-0 bg-[#000000]/80 backdrop-blur-md transition-opacity duration-300"
        onClick={handleCloseModal}
      />

      <div className="relative bg-[#0f1011] text-[#f7f8f8] rounded-t-[24px] sm:rounded-[24px] w-full sm:max-w-[520px] p-5 sm:p-6 shadow-2xl border border-[#23252a] z-10 space-y-4 max-h-[88dvh] sm:max-h-[85dvh] overflow-y-auto overflow-x-hidden no-scrollbar">
        <div className="w-12 h-1.5 bg-[#23252a] rounded-full mx-auto sm:hidden -mt-1 mb-2" />

        <div className="flex items-center justify-between p-3.5 rounded-xl bg-[#141516] border border-[#23252a]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#18191a] text-[#828fff] flex items-center justify-center shrink-0 border border-[#23252a]">
              <History className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-[#f7f8f8] truncate">Points Activity &amp; History</h3>
                <span className="px-2 py-0.5 rounded-md bg-[#5e6ad2]/15 text-[#828fff] text-[10px] font-semibold border border-[#5e6ad2]/30 shrink-0 font-mono">
                  {points.toLocaleString()} Pts
                </span>
              </div>
              <p className="text-[11px] text-[#8a8f98] mt-0.5 truncate">Live Minsah Glow Club ledger</p>
            </div>
          </div>
          <button
            aria-label="Close modal"
            className="w-10 h-10 rounded-xl bg-[#18191a] hover:bg-[#23252a] text-[#8a8f98] hover:text-[#f7f8f8] transition-colors border border-[#23252a] flex items-center justify-center shrink-0 ml-2 cursor-pointer"
            onClick={handleCloseModal}
            type="button"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div className="bg-gradient-to-br from-[#141516] via-[#0f1011] to-[#0a0a0c] text-white rounded-xl p-4 border border-[#5e6ad2]/30 shadow-lg relative overflow-hidden">
            <div className="relative z-10 flex items-center justify-between gap-2 mb-3">
              <div className="rounded-md bg-[#5e6ad2]/15 border border-[#5e6ad2]/30 text-[#828fff] px-2.5 py-0.5 text-[11px] font-semibold flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                <span>{summary?.tier.label || 'Member'} Tier</span>
              </div>
              <button
                type="button"
                onClick={handleSwitchToBreakdown}
                className="rounded-lg bg-[#18191a] hover:bg-[#23252a] text-[#828fff] text-[11px] min-h-9 px-3 font-medium transition-all border border-[#23252a] flex items-center gap-1 cursor-pointer"
              >
                <span>Tier Perks</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            <div className="relative z-10 space-y-2 mb-3">
              <div className="flex items-baseline gap-2 flex-wrap">
                <span className="text-3xl font-bold text-[#f7f8f8] font-mono leading-none">
                  {points.toLocaleString()}
                </span>
                <span className="text-[#828fff] text-sm font-semibold font-mono">Pts</span>
                <span className="rounded-md bg-[#18191a] px-2 py-0.5 text-[10px] text-[#27a644] font-semibold border border-[#27a644]/30 font-mono">
                  ≈ ৳{cashValue.toLocaleString()} Value
                </span>
              </div>
            </div>

            {summary?.tier.nextTierLabel && (
              <div className="relative z-10 space-y-1.5 pt-2.5 border-t border-[#23252a]">
                <div className="flex items-center justify-between text-[11px] text-[#8a8f98] font-mono">
                  <span>{summary.tier.pointsToNext.toLocaleString()} pts to {summary.tier.nextTierLabel}</span>
                  <span className="text-[#828fff]">
                    {points.toLocaleString()} / {summary.tier.nextTierMinPoints?.toLocaleString()} Pts
                  </span>
                </div>
                <div className="w-full h-1.5 bg-[#18191a] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-[#5e6ad2] to-[#27a644] rounded-full transition-all duration-500"
                    style={{ width: `${summary.tier.progressPct}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {([
              { id: 'all', label: 'All' },
              { id: 'earned', label: 'Earned (+)' },
              { id: 'spent', label: 'Spent (-)' },
              { id: 'vouchers', label: 'Vouchers' },
            ] as const).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setActiveFilter(f.id)}
                className={`h-10 px-3.5 rounded-xl text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
                  activeFilter === f.id
                    ? 'bg-[#18191a] text-white border border-[#5e6ad2]/50 shadow-sm'
                    : 'bg-[#141516] text-[#8a8f98] border border-[#23252a] hover:text-[#f7f8f8]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="space-y-2 text-xs max-h-56 overflow-y-auto pr-0.5">
            {loading ? (
              <div className="py-8 flex items-center justify-center text-[#8a8f98] gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Loading your real points ledger...</span>
              </div>
            ) : filteredTx.length === 0 ? (
              <div className="rounded-xl p-5 bg-[#141516] border border-[#23252a] text-center text-[#8a8f98]">
                No points activity in this category yet.
              </div>
            ) : (
              filteredTx.slice(0, 12).map((tx) => (
                <div key={tx.id} className="rounded-xl p-3 bg-[#141516] border border-[#23252a] flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-[#18191a] text-[#828fff] flex items-center justify-center shrink-0 border border-[#23252a]">
                      {tx.category === 'vouchers' ? <Ticket className="w-4 h-4" /> : <ShoppingBag className="w-4 h-4 text-[#27a644]" />}
                    </div>
                    <div className="min-w-0">
                      <h4 className="font-semibold text-xs text-[#f7f8f8] truncate">{tx.description}</h4>
                      <p className="text-[10px] text-[#8a8f98] font-mono">
                        {new Date(tx.createdAt).toLocaleDateString('en-BD', { day: 'numeric', month: 'short', year: 'numeric' })}
                      </p>
                    </div>
                  </div>
                  <span className={`font-bold font-mono shrink-0 ${tx.type === 'earned' ? 'text-[#27a644]' : 'text-rose-400'}`}>
                    {tx.type === 'earned' ? '+' : '-'}{tx.points.toLocaleString()} Pts
                  </span>
                </div>
              ))
            )}
          </div>

          <div className="rounded-xl p-3 bg-[#141516] border border-[#5e6ad2]/30 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#18191a] text-[#828fff] flex items-center justify-center shrink-0 border border-[#23252a]">
                <Users className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h4 className="font-semibold text-xs text-[#f7f8f8] truncate">Invite Friends &amp; Earn</h4>
                <p className="text-[10px] text-[#8a8f98] truncate">Share your personal referral link</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                const code = summary?.referralCode || user?.referralCode;
                const refParam = code ? `/register?ref=${encodeURIComponent(code)}` : '/account/referrals';
                void navigator.clipboard?.writeText(window.location.origin + refParam);
                setCopiedRef(true);
                setTimeout(() => setCopiedRef(false), 2000);
              }}
              className="h-10 px-3.5 rounded-xl bg-[#5e6ad2] hover:bg-[#828fff] text-white text-xs font-semibold cursor-pointer active:scale-95 transition-all inline-flex items-center gap-1 shrink-0"
            >
              {copiedRef && <Check className="w-3.5 h-3.5" />}
              <span>{copiedRef ? 'Copied!' : 'Copy Link'}</span>
            </button>
          </div>
        </div>

        <div className="pt-2 space-y-2">
          <Link
            href="/account/loyalty"
            onClick={handleCloseModal}
            className="w-full h-11 rounded-xl bg-[#5e6ad2] hover:bg-[#828fff] text-white text-xs font-semibold shadow-md active:scale-95 transition-all flex items-center justify-center gap-1.5"
          >
            <Ticket className="w-4 h-4" />
            <span>Redeem Vouchers in Loyalty Hub</span>
          </Link>
          <button
            type="button"
            onClick={handleDownloadStatement}
            disabled={allTx.length === 0}
            className="w-full h-11 rounded-xl bg-[#141516] hover:bg-[#18191a] text-[#f7f8f8] text-xs font-medium border border-[#23252a] transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Download className="w-4 h-4" />
            <span>Export Statement (CSV)</span>
          </button>
        </div>
      </div>
    </div>
  );
}
