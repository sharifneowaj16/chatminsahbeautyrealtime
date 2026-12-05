'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useAuth } from '@/contexts/AuthContext';
import { getLoyaltyTierInfo, LOYALTY_REWARDS } from '@/lib/loyalty-rewards';
import { LOYALTY_CONFIG } from '@/types/user';
import {
  X,
  Layers,
  ShieldCheck,
  TrendingUp,
  Gift,
  Ticket,
  Truck,
  Info,
  Sparkles,
} from 'lucide-react';

interface TierVoucherBreakdownModalProps {
  isOpen?: boolean;
  onClose?: () => void;
  onOpenRedeem?: () => void;
}

export function TierVoucherBreakdownModal({
  isOpen: controlledIsOpen,
  onClose: controlledOnClose,
  onOpenRedeem,
}: TierVoucherBreakdownModalProps) {
  const { user } = useAuth();
  const [internalOpen, setInternalOpen] = useState(false);

  const isModalOpen = controlledIsOpen !== undefined ? controlledIsOpen : internalOpen;

  useEffect(() => {
    const handleOpen = () => setInternalOpen(true);
    const handleClose = () => setInternalOpen(false);
    window.addEventListener('minsah:open-tier-breakdown', handleOpen);
    window.addEventListener('minsah:close-tier-breakdown', handleClose);
    return () => {
      window.removeEventListener('minsah:open-tier-breakdown', handleOpen);
      window.removeEventListener('minsah:close-tier-breakdown', handleClose);
    };
  }, []);

  const handleCloseModal = () => {
    if (controlledOnClose) controlledOnClose();
    else setInternalOpen(false);
  };

  const handleSwitchToRedeem = () => {
    handleCloseModal();
    if (onOpenRedeem) onOpenRedeem();
    else window.dispatchEvent(new CustomEvent('minsah:open-loyalty-modal'));
  };

  if (!isModalOpen) return null;

  const points = user?.loyaltyPoints ?? 0;
  const tierInfo = getLoyaltyTierInfo(points);
  const cashValue = Math.floor(points / LOYALTY_CONFIG.redemption_rate);

  return (
    <div
      id="tier-voucher-breakdown-modal"
      className="fixed inset-0 z-[180] flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-x-hidden"
    >
      <div
        className="fixed inset-0 bg-[#000000]/80 backdrop-blur-md transition-opacity duration-300"
        onClick={handleCloseModal}
      />

      <div className="relative bg-[#0f1011] text-[#f7f8f8] rounded-t-[24px] sm:rounded-[24px] w-full sm:max-w-[520px] p-5 sm:p-6 shadow-2xl border border-[#23252a] z-10 space-y-3.5 max-h-[88dvh] sm:max-h-[85dvh] overflow-y-auto overflow-x-hidden no-scrollbar">
        <div className="w-12 h-1.5 bg-[#23252a] rounded-full mx-auto sm:hidden -mt-1 mb-2" />

        <div className="flex items-center justify-between pb-1 border-b border-[#23252a]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#141516] text-[#828fff] flex items-center justify-center shrink-0 border border-[#23252a]">
              <Layers className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[#f7f8f8] truncate">Tier &amp; Voucher Breakdown</h3>
              <p className="text-[11px] text-[#8a8f98] mt-0.5 truncate">Live membership balance &amp; checkout vouchers</p>
            </div>
          </div>
          <button
            aria-label="Close modal"
            className="w-10 h-10 rounded-xl bg-[#141516] hover:bg-[#18191a] flex items-center justify-center text-[#8a8f98] hover:text-[#f7f8f8] transition-colors border border-[#23252a] shrink-0 ml-2 cursor-pointer"
            onClick={handleCloseModal}
            type="button"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-xl p-4 bg-[#141516] text-white border border-[#5e6ad2]/30 shadow-md">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#828fff]" />
              <span className="text-[11px] font-semibold text-[#828fff] tracking-wide uppercase">Active Tier</span>
            </div>
            <span className="px-2 py-0.5 rounded-md bg-[#5e6ad2]/15 text-[#828fff] text-[10px] font-medium border border-[#5e6ad2]/30">
              {tierInfo.label} Member
            </span>
          </div>

          <div className="flex items-baseline justify-between mb-2">
            <h4 className="text-xs sm:text-sm font-semibold text-[#f7f8f8]">Current Glow Points</h4>
            <span className="text-sm font-bold text-[#828fff] font-mono">{points.toLocaleString()} Pts</span>
          </div>

          {tierInfo.nextTierLabel ? (
            <div className="p-2.5 rounded-xl bg-[#0f1011] border border-[#23252a] space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-[11px] font-mono text-[#8a8f98]">
                <span className="flex items-center gap-1 text-[#f7f8f8]">
                  <TrendingUp className="w-3.5 h-3.5 text-[#27a644]" />
                  Next: {tierInfo.nextTierLabel}
                </span>
                <span className="text-[#828fff]">
                  {points.toLocaleString()} / {tierInfo.nextTierMinPoints?.toLocaleString()} Pts
                </span>
              </div>
              <div className="w-full h-1.5 bg-[#18191a] rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#5e6ad2] to-[#27a644] rounded-full"
                  style={{ width: `${tierInfo.progressPct}%` }}
                />
              </div>
              <p className="text-[10px] text-[#8a8f98]">
                {tierInfo.pointsToNext.toLocaleString()} pts more to unlock {tierInfo.nextTierLabel} privileges
              </p>
            </div>
          ) : (
            <p className="text-[11px] text-[#27a644]">You have unlocked our highest Premium VIP tier!</p>
          )}
        </div>

        <div className="rounded-xl p-4 bg-[#141516] border border-[#23252a] shadow-md">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              <Gift className="w-4 h-4 text-[#27a644]" />
              <span className="text-[11px] font-semibold text-[#27a644] tracking-wide uppercase">Spendable Balance</span>
            </div>
            <span className="px-2 py-0.5 rounded-md bg-[#27a644]/15 text-[#27a644] text-[10px] font-semibold border border-[#27a644]/30 font-mono">
              ≈ ৳{cashValue.toLocaleString()} Value
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 mt-3">
            {LOYALTY_REWARDS.slice(0, 4).map((r) => (
              <div key={r.id} className="p-2.5 rounded-xl bg-[#0f1011] border border-[#23252a] text-center">
                {r.category === 'shipping' ? (
                  <Truck className="w-3.5 h-3.5 text-[#27a644] mx-auto mb-1" />
                ) : (
                  <Ticket className="w-3.5 h-3.5 text-[#828fff] mx-auto mb-1" />
                )}
                <span className="text-xs font-semibold text-[#f7f8f8] block truncate">{r.name}</span>
                <span className="text-[10px] text-[#8a8f98] font-mono">{r.points.toLocaleString()} Pts</span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl p-3 bg-[#141516] border border-[#23252a] flex items-start gap-2.5 text-xs">
          <Info className="w-4 h-4 text-[#828fff] shrink-0 mt-0.5" />
          <p className="text-[11px] text-[#8a8f98] leading-relaxed">
            Earn {LOYALTY_CONFIG.points_per_bdt} pt per ৳1 on delivered orders and +{LOYALTY_CONFIG.points_for_review} pts per verified review. Redeemed voucher codes apply directly at checkout.
          </p>
        </div>

        <div className="pt-2 space-y-2">
          <Link
            href="/account/loyalty"
            onClick={handleCloseModal}
            className="w-full h-11 rounded-xl bg-[#5e6ad2] hover:bg-[#828fff] text-white text-xs font-semibold shadow-md active:scale-95 transition-all flex items-center justify-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Open Loyalty &amp; Redeem Vouchers</span>
          </Link>
          <button
            type="button"
            onClick={handleSwitchToRedeem}
            className="w-full h-11 rounded-xl bg-[#141516] hover:bg-[#18191a] text-[#f7f8f8] text-xs font-medium border border-[#23252a] transition-colors cursor-pointer"
          >
            View Points Ledger
          </button>
        </div>
      </div>
    </div>
  );
}
