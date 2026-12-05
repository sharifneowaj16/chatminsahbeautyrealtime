'use client';

import React from 'react';
import { Check, MessageCircle } from 'lucide-react';
import { buildWhatsAppUrl } from '@/lib/whatsapp';

interface WarrantyTelemetryStepperProps {
  currentStep?: number;
  hubName?: string;
}

export default function WarrantyTelemetryStepper({
  currentStep = 1,
  hubName = 'Doorstep Courier Pickup',
}: WarrantyTelemetryStepperProps) {
  const steps = [
    { num: 1, title: 'Claim Submitted', desc: 'Recorded in Minsah Beauty support queue' },
    { num: 2, title: 'Verification & Approval', desc: 'Order & proof inspection by our team' },
    { num: 3, title: 'Pickup / Resolution Processing', desc: `Coordinated via ${hubName}` },
    { num: 4, title: 'Completed', desc: 'Replacement delivered or refund issued' },
  ];
  const waUrl = buildWhatsAppUrl('Assalamu Alaikum Minsah Beauty, I want an update on my warranty claim.');

  return (
    <div className="mt-4 pt-1 space-y-4">
      <div className="text-xs text-[#8a8f98] font-semibold uppercase tracking-wider">Claim Progress</div>
      <div className="relative pl-10 space-y-4 before:content-[''] before:absolute before:left-[11px] before:top-2.5 before:bottom-2.5 before:w-[2px] before:bg-[#23252a]">
        {steps.map((step) => {
          const isCompleted = step.num < currentStep;
          const isActive = step.num === currentStep;
          return (
            <div key={step.num} className={`relative pl-1 ${!isCompleted && !isActive ? 'opacity-55' : ''}`}>
              <div
                className={`absolute -left-10 top-0.5 w-6 h-6 rounded-full flex items-center justify-center ring-4 ring-[#0f1011] ${
                  isCompleted
                    ? 'bg-[#27a644] text-white'
                    : isActive
                      ? 'bg-[#5e6ad2]/20 text-[#828fff]'
                      : 'bg-[#141516] border border-[#23252a] text-[#8a8f98]'
                }`}
              >
                {isCompleted ? (
                  <Check className="w-3.5 h-3.5" />
                ) : isActive ? (
                  <span className="w-2.5 h-2.5 rounded-full bg-[#5e6ad2] animate-pulse" />
                ) : (
                  <span className="w-2 h-2 rounded-full bg-[#35373e]" />
                )}
              </div>
              <div className="flex flex-col">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs sm:text-sm text-[#f7f8f8] font-semibold">{step.title}</span>
                  {isActive && (
                    <span className="px-1.5 py-0.5 rounded bg-[#5e6ad2]/20 text-[#828fff] border border-[#5e6ad2]/30 text-[9px] font-bold">
                      ACTIVE
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-[#8a8f98] mt-0.5">{step.desc}</span>
              </div>
            </div>
          );
        })}
      </div>

      {waUrl && (
        <a
          href={waUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full h-10 rounded-xl bg-[#141516] hover:bg-[#18191a] border border-[#23252a] text-[#828fff] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
        >
          <MessageCircle className="w-3.5 h-3.5 text-[#27a644]" />
          <span>Contact Support on WhatsApp</span>
        </a>
      )}
    </div>
  );
}
