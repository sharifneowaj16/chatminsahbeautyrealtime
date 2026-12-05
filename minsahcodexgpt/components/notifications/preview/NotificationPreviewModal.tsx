'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { MailCheck, Send } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/ToastProvider';
import NotificationChannelSwitch from './NotificationChannelSwitch';
import WhatsAppMessageBubble from './WhatsAppMessageBubble';
import SMSMessageBubble from './SMSMessageBubble';
import { NotificationChannelType, NotificationPreviewProduct } from './types';

const defaultProduct: NotificationPreviewProduct = {
  id: 'boj-dynasty',
  name: 'Beauty of Joseon Dynasty Cream',
  brand: 'BEAUTY OF JOSEON',
  price: 1850,
  batchNumber: 'KR-BOJ-88',
  hub: 'Fast Home Delivery',
  image: '/images/categories/Skincare.png',
  stockCount: 42,
};

export default function NotificationPreviewModal() {
  const router = useRouter();
  const { user } = useAuth();
  const { pushToast } = useToast();
  const [isOpen, setIsOpen] = useState(false);
  const [channel, setChannel] = useState<NotificationChannelType>('whatsapp');
  const phone = user?.phone || '+880 17XX-XXXXXX';
  const [product, setProduct] = useState<NotificationPreviewProduct>(defaultProduct);

  const handleOpen = useCallback((e: Event) => {
    const customEvent = e as CustomEvent<{
      channel?: NotificationChannelType;
      product?: NotificationPreviewProduct;
    }>;
    if (customEvent.detail?.channel) setChannel(customEvent.detail.channel);
    if (customEvent.detail?.product) setProduct(customEvent.detail.product);
    setIsOpen(true);
  }, []);

  const handleClose = useCallback(() => setIsOpen(false), []);

  useEffect(() => {
    window.addEventListener('minsah:open-notification-preview', handleOpen);
    return () => window.removeEventListener('minsah:open-notification-preview', handleOpen);
  }, [handleOpen]);

  const handleSendTest = () => {
    const channelName = channel === 'whatsapp' ? 'WhatsApp' : 'SMS';
    pushToast({
      title: `${channelName} Preview Ready`,
      description: `Restock alerts are automatically dispatched via ${channelName} when stock returns.`,
      tone: 'success',
    });
    handleClose();
  };

  return (
    <Modal
      open={isOpen}
      onClose={handleClose}
      badge={
        <>
          <MailCheck className="h-3.5 w-3.5 text-[#4b6723]" />
          <span>Live Sample Dispatch</span>
        </>
      }
      title="Restock Notification Preview"
      description={`Preview alert format for ${phone}`}
      closeLabel="Close notification preview"
      footer={
        <div className="flex flex-col gap-2 w-full">
          <button
            type="button"
            onClick={handleSendTest}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#062402] px-5 font-bold text-white shadow-sm transition hover:bg-[#1c3a13] active:scale-[0.98] cursor-pointer"
          >
            <Send className="h-4 w-4 text-[#D4F6A2]" />
            <span>Got It — Enable Alerts</span>
          </button>
          <button
            type="button"
            onClick={handleClose}
            className="flex h-10 w-full items-center justify-center rounded-full border border-[#E2DED8] bg-[#F4F3EF] font-semibold text-[#5A615D] hover:text-[#181C1A] cursor-pointer"
          >
            Close Preview
          </button>
        </div>
      }
    >
      <NotificationChannelSwitch activeChannel={channel} onChange={setChannel} />
      {channel === 'whatsapp' ? (
        <WhatsAppMessageBubble
          product={product}
          onQuickCheckout={() => {
            handleClose();
            router.push('/checkout');
          }}
          onViewWishlist={() => {
            handleClose();
            router.push('/account/wishlist');
          }}
        />
      ) : (
        <SMSMessageBubble product={product} />
      )}
    </Modal>
  );
}
