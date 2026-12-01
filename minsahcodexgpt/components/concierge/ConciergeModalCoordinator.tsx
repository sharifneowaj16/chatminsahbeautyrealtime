'use client';

import { useEffect } from 'react';
import { buildWhatsAppUrl, resolveClientWhatsAppNumber } from '@/lib/whatsapp';
import type { ConciergeTopicKey } from './types';

const TOPIC_MESSAGES: Record<ConciergeTopicKey, string> = {
  unlock: 'Assalamu Alaikum Minsah Beauty, I need help signing in to my account.',
  delivery: 'Assalamu Alaikum Minsah Beauty, I want an update on my delivery.',
  routine: 'Assalamu Alaikum Minsah Beauty, I need a quick product recommendation.',
  authenticity: 'Assalamu Alaikum Minsah Beauty, I want to verify my product authenticity.',
};

export function ConciergeModalCoordinator() {
  useEffect(() => {
    const handleOpen = (e: Event) => {
      const custom = e as CustomEvent<{ topic?: ConciergeTopicKey; message?: string }>;
      const msg =
        custom.detail?.message ||
        (custom.detail?.topic ? TOPIC_MESSAGES[custom.detail.topic] : null) ||
        'Assalamu Alaikum Minsah Beauty, I need assistance.';

      const immediateUrl = buildWhatsAppUrl(msg);
      if (immediateUrl) {
        window.open(immediateUrl, '_blank', 'noopener,noreferrer');
        return;
      }

      void resolveClientWhatsAppNumber().then((num) => {
        const url = buildWhatsAppUrl(msg, num);
        if (url) {
          window.open(url, '_blank', 'noopener,noreferrer');
        }
      });
    };

    const events = [
      'minsah:open-concierge',
      'minsah:open-concierge-modal',
      'minsah:open-concierge-mobile',
    ];
    events.forEach((evt) => window.addEventListener(evt, handleOpen));
    return () => events.forEach((evt) => window.removeEventListener(evt, handleOpen));
  }, []);

  return null;
}
