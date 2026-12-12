'use client';

import { useEffect, useState } from 'react';
import { Send } from 'lucide-react';
import { WhatsappLineIcon } from '@/components/ui/icons/RemixIcons';
import { usePathname } from 'next/navigation';
import { getSiteConfig } from '@/lib/site-config';
import {
  buildWhatsAppUrl,
  getWhatsAppNumber,
  resolveClientWhatsAppNumber,
} from '@/lib/whatsapp';

const HIDDEN_ROUTE_PREFIXES = [
  '/admin',
  '/checkout',
  '/cart',
  '/gift',
  '/login',
  '/register',
];

export default function SocialFloatingButtons() {
  const pathname = usePathname();
  const { business, identity } = getSiteConfig();
  const [waNumber, setWaNumber] = useState<string | null>(() => getWhatsAppNumber());

  useEffect(() => {
    if (waNumber) return;
    let active = true;
    void resolveClientWhatsAppNumber().then((num) => {
      if (active && num) setWaNumber(num);
    });
    return () => {
      active = false;
    };
  }, [waNumber]);

  if (HIDDEN_ROUTE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix))) {
    return null;
  }

  const directWhatsAppUrl = buildWhatsAppUrl(
    `Assalamu Alaikum ${identity.name}, I need quick assistance with an order.`,
    waNumber
  );

  if (!business.telegramUrl && !directWhatsAppUrl) {
    return null;
  }

  return (
    <div className="minsah-fixed-action-above-navigation fixed right-4 z-40 mb-4 flex flex-col items-end gap-2 md:right-6 md:mb-6">
      {business.telegramUrl ? (
        <a
          href={business.telegramUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Contact ${identity.name} on Telegram`}
          className="minsah-control minsah-focus-inverse flex h-12 w-12 items-center justify-center rounded-full bg-[#1C3A13] text-white shadow-lg [@media(hover:hover)]:hover:bg-[#0F2409] active:scale-95 transition-[background-color,transform] duration-150 touch-manipulation"
        >
          <Send size={20} aria-hidden="true" />
        </a>
      ) : null}

      {directWhatsAppUrl ? (
        <a
          href={directWhatsAppUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Chat directly on WhatsApp with ${identity.name}`}
          className="minsah-control minsah-focus-inverse flex h-12 w-12 items-center justify-center rounded-full bg-[#25D366] text-white shadow-lg [@media(hover:hover)]:hover:brightness-105 active:scale-95 transition-[filter,transform] duration-150 touch-manipulation relative"
        >
          <WhatsappLineIcon size={24} aria-hidden="true" />
        </a>
      ) : null}
    </div>
  );
}
