import 'server-only';

import prisma from '@/lib/prisma';
import { withRedisLock } from '@/lib/cache/redis';
import {
  evaluateCustomerFraudRisk,
  type CustomerFraudRiskDetails,
} from '@/lib/courier/fraud-check';
import {
  formatCourierHistoryForTelegram,
  notifyNewOrder,
  sendTelegramHtmlMessage,
  type DetailedOrderNotification,
} from '@/lib/telegram-notify';
import {
  enrichExpressOrderPathaoAddress,
  type ExpressOrderPathaoEnrichment,
} from '@/lib/pathao-address-matcher';

export type OrderTelegramJobData =
  | {
      type: 'standard_order';
      sourceRoute: string;
      order: DetailedOrderNotification;
    }
  | {
      type: 'gift_order';
      orderId: string;
      orderNumber: string;
      customerPhone: string;
      baseHtmlMessage: string;
    };

export interface OrderTelegramProcessResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  messageId?: string | number;
}

const COURIER_VERIFY_TIMEOUT_MS = 4_500;

async function persistCourierSnapshot(
  orderId: string,
  score: number,
  level: 'LOW' | 'MEDIUM' | 'HIGH',
  details: CustomerFraudRiskDetails
) {
  await prisma.order
    .update({
      where: { id: orderId },
      data: {
        fraudRiskScore: score,
        fraudRiskLevel: level,
        fraudRiskDetails: details as any,
      },
    })
    .catch((err) => {
      console.error('[OrderTelegramProcessor] Failed to persist fraudRiskDetails:', err);
    });
}

async function markAdminNotified(orderId: string) {
  await prisma.order
    .update({
      where: { id: orderId },
      data: { adminNotifiedAt: new Date() },
    })
    .catch((err) => {
      console.error('[OrderTelegramProcessor] Failed to update adminNotifiedAt:', err);
    });
}

async function runLockedOrderNotification(
  data: OrderTelegramJobData
): Promise<OrderTelegramProcessResult> {
  const orderId = data.type === 'standard_order' ? data.order.orderId : data.orderId;
  const customerPhone =
    data.type === 'standard_order' ? data.order.customerPhone : data.customerPhone;

  // Idempotency check (load-balancer / retry safe: never double-send for the same order)
  const existing = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, adminNotifiedAt: true },
  });

  if (existing?.adminNotifiedAt) {
    return { ok: true, skipped: true, reason: 'ALREADY_NOTIFIED' };
  }

  // Run courier fraud check + Express Pathao Redis/Gemini auto-matcher concurrently within 4.5s budget
  const [courierDetails, pathaoMatch] = await Promise.all([
    (async (): Promise<CustomerFraudRiskDetails | null> => {
      if (!customerPhone || customerPhone === 'N/A') return null;
      try {
        const result = await evaluateCustomerFraudRisk(customerPhone, {
          excludeOrderId: orderId,
          timeoutMs: COURIER_VERIFY_TIMEOUT_MS,
        });
        await persistCourierSnapshot(
          orderId,
          result.fraudRiskScore,
          result.fraudRiskLevel,
          result.details
        );
        return result.details;
      } catch (err) {
        console.error('[OrderTelegramProcessor] Courier verification failed (continuing to Telegram):', err);
        return null;
      }
    })(),
    (async (): Promise<ExpressOrderPathaoEnrichment | null> => {
      if (data.type !== 'standard_order') return null;
      try {
        return await enrichExpressOrderPathaoAddress(orderId, {
          allowAiFallback: true,
          timeoutMs: 30_000,
        });
      } catch (err) {
        console.error('[OrderTelegramProcessor] Express Pathao matcher failed (continuing to Telegram):', err);
        return null;
      }
    })(),
  ]);

  if (data.type === 'standard_order') {
    let enrichedOrder = data.order;
    if (pathaoMatch && !pathaoMatch.skipped) {
      const nextCity =
        pathaoMatch.matched && pathaoMatch.cityName
          ? pathaoMatch.cityName
          : data.order.address.city;
      const zoneParts = [
        pathaoMatch.matched
          ? [pathaoMatch.zoneName, pathaoMatch.areaName].filter(Boolean).join(', ')
          : data.order.address.zone,
        pathaoMatch.matched
          ? `[Pathao Auto: ${pathaoMatch.source === 'gemini_fallback' ? 'AI' : 'Redis'}]`
          : '[Pathao Zone: Manual Check]',
        pathaoMatch.zoneMismatch && pathaoMatch.mismatchNote
          ? `⚠️ ${pathaoMatch.mismatchNote}`
          : null,
      ].filter(Boolean);

      enrichedOrder = {
        ...data.order,
        address: {
          ...data.order.address,
          city: nextCity,
          zone: zoneParts.join(' | '),
        },
      };
    }

    const notifyResult = await notifyNewOrder({
      ...enrichedOrder,
      courierVerification: courierDetails,
    });

    if (!notifyResult.ok) {
      if (notifyResult.error === 'TELEGRAM_NOT_CONFIGURED') {
        return { ok: false, skipped: true, reason: 'TELEGRAM_NOT_CONFIGURED' };
      }
      throw new Error(notifyResult.error || 'TELEGRAM_SEND_FAILED');
    }

    await markAdminNotified(orderId);
    return { ok: true, messageId: notifyResult.messageId };
  }

  // Gift order flow: preserve exact gift layout + append raw courier & store history
  const courierBlock = formatCourierHistoryForTelegram(courierDetails);
  const fullMessage = courierBlock
    ? `${data.baseHtmlMessage}\n\n${courierBlock}`
    : data.baseHtmlMessage;

  const giftResult = await sendTelegramHtmlMessage(fullMessage);
  if (!giftResult.ok) {
    if (giftResult.error === 'TELEGRAM_NOT_CONFIGURED') {
      return { ok: false, skipped: true, reason: 'TELEGRAM_NOT_CONFIGURED' };
    }
    throw new Error(giftResult.error || 'GIFT_TELEGRAM_SEND_FAILED');
  }

  await markAdminNotified(orderId);
  return { ok: true, messageId: giftResult.messageId };
}

/**
 * Executes courier verification + Telegram order notification under a distributed Redis lock.
 */
export async function processOrderTelegramJobData(
  data: OrderTelegramJobData
): Promise<OrderTelegramProcessResult> {
  const orderId = data.type === 'standard_order' ? data.order.orderId : data.orderId;

  const lock = await withRedisLock(`telegram:order-notify:${orderId}`, 60_000, () =>
    runLockedOrderNotification(data)
  );

  if (!lock.acquired) {
    return { ok: true, skipped: true, reason: 'LOCK_HELD_BY_ANOTHER_REPLICA' };
  }

  return lock.value;
}
