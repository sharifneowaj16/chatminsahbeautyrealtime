'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ReturnStatusMobileHeader } from './ReturnStatusMobileHeader';
import { ReturnStatusHeroCard } from './ReturnStatusHeroCard';
import { ReturnResolutionPayoutCard } from './ReturnResolutionPayoutCard';
import { ReturnLiveTelemetryStepper } from './ReturnLiveTelemetryStepper';
import { ReturnItemPickupCard } from './ReturnItemPickupCard';
import { ReturnBentoPickupInfo } from './ReturnBentoPickupInfo';
import { ReturnConciergeTrustCard } from './ReturnConciergeTrustCard';
import { ReturnRiderQrModal } from './ReturnRiderQrModal';
import { ReturnStickyActionBar } from './ReturnStickyActionBar';
import { ReturnStatusData } from './types';
import { buildWhatsAppUrl } from '@/lib/whatsapp';

interface ReturnStatusMobileViewProps {
  returnRecord: ReturnStatusData;
  onCancelReturn?: () => void;
  fullWidth?: boolean;
}

export function ReturnStatusMobileView({
  returnRecord,
  onCancelReturn,
  fullWidth = false,
}: ReturnStatusMobileViewProps) {
  const router = useRouter();
  const [isQrModalOpen, setIsQrModalOpen] = useState(false);

  const primaryItem = returnRecord.items[0] || {
    name: 'Returned Item',
    price: returnRecord.refundAmount,
    quantity: 1,
    image: null,
    issueDescription: 'Return request submitted',
  };

  const openWhatsAppSupport = (topic: string) => {
    const waUrl = buildWhatsAppUrl(
      `Assalamu Alaikum Minsah Beauty, ${topic} for Return ${returnRecord.returnNumber} (Order #${returnRecord.orderNumber}).`
    );
    if (waUrl) {
      window.open(waUrl, '_blank', 'noopener,noreferrer');
    } else {
      router.push('/contact');
    }
  };

  return (
    <div className={`${fullWidth ? '' : 'lg:hidden '}min-h-screen bg-[#faf9f6] text-[#1a1c1a] flex flex-col pb-32 rounded-2xl overflow-hidden`}>
      <ReturnStatusMobileHeader
        returnNumber={returnRecord.returnNumber}
        onOpenSupport={() => openWhatsAppSupport('I need support')}
      />

      <main className="flex flex-col space-y-4 px-4 pt-3">
        <ReturnStatusHeroCard
          returnNumber={returnRecord.returnNumber}
          orderNumber={returnRecord.orderNumber}
          pickupWindow={returnRecord.pickupWindow}
          riderName={returnRecord.riderName}
          riderPhone={returnRecord.riderPhone}
          onReschedule={() => openWhatsAppSupport('I want to reschedule pickup')}
        />

        <ReturnResolutionPayoutCard
          refundAmount={returnRecord.refundAmount}
          paymentMethod={returnRecord.paymentMethod}
          accountNumber={returnRecord.accountNumber}
        />

        <ReturnLiveTelemetryStepper steps={returnRecord.timeline} />

        <ReturnItemPickupCard
          name={primaryItem.name}
          price={primaryItem.price}
          quantity={primaryItem.quantity}
          image={primaryItem.image}
          issueDescription={primaryItem.issueDescription}
        />

        {returnRecord.pickupAddress && (
          <ReturnBentoPickupInfo
            address={returnRecord.pickupAddress}
            onChangeAddress={() => router.push('/account/addresses')}
          />
        )}

        {onCancelReturn && (
          <button
            type="button"
            onClick={onCancelReturn}
            className="w-full h-11 rounded-xl border border-rose-300 bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100 transition-colors cursor-pointer"
          >
            Cancel Pending Return Request
          </button>
        )}

        <ReturnConciergeTrustCard />
      </main>

      <ReturnStickyActionBar
        onShowQr={() => setIsQrModalOpen(true)}
        onOpenHelp={() => openWhatsAppSupport('I need help')}
      />

      <ReturnRiderQrModal
        isOpen={isQrModalOpen}
        onClose={() => setIsQrModalOpen(false)}
        returnNumber={returnRecord.returnNumber}
        riderName={returnRecord.riderName}
      />
    </div>
  );
}
