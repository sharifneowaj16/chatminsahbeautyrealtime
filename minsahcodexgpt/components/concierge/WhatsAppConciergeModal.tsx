'use client';

import { useEffect } from 'react';
import { buildWhatsAppUrl, resolveClientWhatsAppNumber } from '@/lib/whatsapp';
import type { WhatsAppConciergeModalProps } from './types';

/**
 * Direct 1-click WhatsApp launcher (replaces multi-step concierge modal).
 * Preserves prop signature for backward compatibility across existing imports.
 */
export function WhatsAppConciergeModal({
  isOpen,
  onClose,
}: WhatsAppConciergeModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const msg = 'Assalamu Alaikum Minsah Beauty, I need quick assistance.';
    const immediateUrl = buildWhatsAppUrl(msg);
    if (immediateUrl) {
      window.open(immediateUrl, '_blank', 'noopener,noreferrer');
      onClose();
      return;
    }

    void resolveClientWhatsAppNumber().then((num) => {
      const url = buildWhatsAppUrl(msg, num);
      if (url) {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
      onClose();
    });
  }, [isOpen, onClose]);

  return null;
}
