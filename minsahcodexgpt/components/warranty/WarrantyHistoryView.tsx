'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, Plus, ShieldCheck } from 'lucide-react';
import WarrantyActiveClaimCard from './WarrantyActiveClaimCard';
import WarrantyPastClaimCard from './WarrantyPastClaimCard';
import WarrantyProtectionGuaranteeBanner from './WarrantyProtectionGuaranteeBanner';
import WarrantyConciergeCard from './WarrantyConciergeCard';
import { WarrantyActiveClaim, WarrantyClaimHistoryItem } from './types';

export default function WarrantyHistoryView() {
  const [filter, setFilter] = useState<'all' | 'active' | 'resolved'>('all');
  const [activeClaims, setActiveClaims] = useState<WarrantyActiveClaim[]>([]);
  const [pastClaims, setPastClaims] = useState<WarrantyClaimHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function loadClaims() {
      try {
        const res = await fetch('/api/warranty', { credentials: 'include', cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (!active || !Array.isArray(data.claims)) return;

        const liveActive: WarrantyActiveClaim[] = [];
        const livePast: WarrantyClaimHistoryItem[] = [];

        for (const c of data.claims) {
          if (c.isActive) {
            liveActive.push({
              id: c.id,
              orderId: c.orderId,
              claimNumber: c.claimNumber,
              orderNumber: c.orderNumber,
              orderDate: c.orderDate,
              productName: c.productName,
              productImage: c.productImage || '',
              price: Number(c.price || 0),
              defectSummary: c.defectSummary,
              currentStep: c.currentStep || 1,
              totalSteps: 4,
              assignedHub: c.pickupHub,
            });
          } else {
            livePast.push({
              id: c.id,
              orderId: c.orderId,
              claimNumber: c.claimNumber,
              orderNumber: c.orderNumber,
              resolvedDate: c.resolvedDate,
              productName: c.productName,
              productImage: c.productImage || '',
              price: Number(c.price || 0),
              issue: c.defectSummary,
              resolutionText: c.resolutionText,
              resolutionType: c.resolutionType,
              hasSlipDownload: Boolean(c.orderId),
            });
          }
        }
        setActiveClaims(liveActive);
        setPastClaims(livePast);
      } catch {
        // Keep empty list
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadClaims();
    return () => { active = false; };
  }, []);

  const activeCount = activeClaims.length;
  const resolvedCount = pastClaims.length;
  const totalCount = activeCount + resolvedCount;

  return (
    <div className="w-full space-y-6 overflow-x-hidden text-[#f7f8f8]">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#5e6ad2]/15 text-[#828fff] text-[11px] font-semibold border border-[#5e6ad2]/30 mb-2">
            <ShieldCheck className="w-3 h-3 text-[#828fff]" />
            <span>14-DAY AUTHENTICITY PROTECTION</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#f7f8f8] tracking-tight">Warranty &amp; Claims</h1>
          <p className="text-xs sm:text-sm text-[#8a8f98] mt-0.5">
            Track live authenticity claims, replacement progress, and past resolutions
          </p>
        </div>

        <Link
          href="/account/warranty/claim"
          className="inline-flex items-center justify-center gap-1.5 h-11 px-4 rounded-xl bg-[#5e6ad2] hover:bg-[#828fff] text-white font-semibold text-xs tracking-wide shadow-sm active:scale-95 transition-all self-start sm:self-auto"
        >
          <Plus className="w-4 h-4 text-white" />
          <span>File Claim</span>
        </Link>
      </div>

      <div className="grid grid-cols-3 gap-1.5 p-1.5 bg-[#0f1011] border border-[#23252a] rounded-2xl shadow-sm">
        {([
          { id: 'all', label: 'All', count: totalCount },
          { id: 'active', label: 'Active', count: activeCount },
          { id: 'resolved', label: 'Resolved', count: resolvedCount },
        ] as const).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl text-xs sm:text-sm font-medium transition-all cursor-pointer ${
              filter === tab.id
                ? 'bg-[#5e6ad2] text-white shadow-sm font-semibold'
                : 'bg-transparent text-[#8a8f98] hover:text-[#f7f8f8] hover:bg-[#141516]'
            }`}
          >
            <span>{tab.label}</span>
            <span
              className={`px-2 py-0.5 text-[11px] font-mono rounded-full ${
                filter === tab.id ? 'bg-white/20 text-white' : 'bg-[#18191a] text-[#8a8f98] border border-[#23252a]'
              }`}
            >
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      <div className="space-y-4">
        {loading ? (
          <div className="bg-[#0f1011] border border-[#23252a] rounded-2xl p-10 flex items-center justify-center gap-2 text-xs text-[#8a8f98]">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading your warranty claims...</span>
          </div>
        ) : totalCount === 0 ? (
          <div className="bg-[#0f1011] border border-[#23252a] rounded-2xl p-10 sm:p-14 text-center shadow-xl space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-[#5e6ad2]/10 border border-[#5e6ad2]/20 text-[#828fff] flex items-center justify-center mx-auto">
              <ShieldCheck className="w-7 h-7" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-semibold text-[#f7f8f8]">No warranty claims found</h3>
              <p className="text-xs sm:text-sm text-[#8a8f98] max-w-sm mx-auto mt-1">
                All delivered orders carry 14-day authenticity and seal protection.
              </p>
            </div>
            <Link
              href="/account/warranty/claim"
              className="inline-flex items-center justify-center gap-1.5 h-11 px-5 rounded-xl bg-[#5e6ad2] hover:bg-[#828fff] text-white font-semibold text-xs transition-all shadow-sm"
            >
              <Plus className="w-4 h-4" />
              <span>File a New Claim</span>
            </Link>
          </div>
        ) : (
          <>
            {(filter === 'all' || filter === 'active') &&
              activeClaims.map((claim) => (
                <WarrantyActiveClaimCard key={claim.claimNumber} claim={claim} />
              ))}

            {(filter === 'all' || filter === 'resolved') && pastClaims.length > 0 && (
              <div className="space-y-3">
                <h2 className="text-base sm:text-lg font-semibold text-[#f7f8f8] pt-2">Claim History</h2>
                {pastClaims.map((item) => (
                  <WarrantyPastClaimCard key={item.id} claim={item} />
                ))}
              </div>
            )}
          </>
        )}

        <WarrantyProtectionGuaranteeBanner />
        <WarrantyConciergeCard />
      </div>
    </div>
  );
}
