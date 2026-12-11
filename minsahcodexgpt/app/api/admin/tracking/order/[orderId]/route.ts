import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireAdminPermission } from '@/app/api/admin/_utils';
import { ADMIN_PERMISSIONS } from '@/lib/auth/admin-permissions';

function toNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (
    value &&
    typeof value === 'object' &&
    'toNumber' in value &&
    typeof (value as { toNumber?: unknown }).toNumber === 'function'
  ) {
    const parsed = (value as { toNumber: () => number }).toNumber();
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function hasValue(value: unknown): boolean {
  return typeof value === 'string' ? value.trim().length > 0 : value !== null && value !== undefined;
}

// GET /api/admin/tracking/order/[orderId]
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ orderId: string }> }
) {
  try {
    const { response } = await requireAdminPermission(
      request,
      ADMIN_PERMISSIONS.ORDERS_VIEW
    );
    if (response) return response;

    const { orderId } = await params;
    const lookup = orderId?.trim();
    if (!lookup) {
      return NextResponse.json({ error: 'orderId is required' }, { status: 400 });
    }

    const order = await prisma.order.findFirst({
      where: {
        OR: [{ id: lookup }, { orderNumber: lookup }],
      },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        paymentStatus: true,
        paymentMethod: true,
        total: true,
        createdAt: true,
        updatedAt: true,
        paidAt: true,
        phoneConfirmedAt: true,
        paymentPaidAt: true,
        isTest: true,
        trackingSchemaVersion: true,
        fbp: true,
        fbc: true,
        externalId: true,
        anonymousVisitorId: true,
        customerIp: true,
        customerUa: true,
        gaClientId: true,
        gaSessionId: true,
        utmSource: true,
        utmMedium: true,
        utmCampaign: true,
        utmContent: true,
        utmTerm: true,
        campaignId: true,
        adsetId: true,
        adId: true,
        placement: true,
        offerVersion: true,
        abVariant: true,
        attributionCouponCode: true,
        freeDeliveryThreshold: true,
        landingOffer: true,
        campaignSourceUrl: true,
        firstLandingUrl: true,
        referrer: true,
        metaPurchaseSent: true,
        metaPurchaseSentAt: true,
        metaPurchaseProcessingAt: true,
        metaBrowserPurchaseClaimedAt: true,
        metaEventId: true,
        gaPurchaseSent: true,
        gaPurchaseSentAt: true,
        gaPurchaseProcessingAt: true,
        items: {
          select: {
            id: true,
            productId: true,
            variantId: true,
            name: true,
            sku: true,
            quantity: true,
            price: true,
            total: true,
            product: { select: { sku: true } },
            variant: { select: { sku: true } },
          },
        },
        payments: {
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: {
            id: true,
            method: true,
            status: true,
            amount: true,
            currency: true,
            gateway: true,
            rawStatus: true,
            verifiedAt: true,
            signatureVerified: true,
            amountMatched: true,
            currencyMatched: true,
            createdAt: true,
            updatedAt: true,
          },
        },
        advancePaidAmount: true,
        codCollectionAmount: true,
        pathaoAmountToCollect: true,
        codPolicyApplied: true,
        codCalculatedAt: true,
        pathaoBookingStatus: true,
        pathaoBookingAttemptId: true,
        pathaoBookingLockedAt: true,
        pathaoBookingLockedBy: true,
        pathaoConsignmentId: true,
        pathaoTrackingCode: true,
        paymentRefunds: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            refundNumber: true,
            paymentId: true,
            amount: true,
            currency: true,
            refundMethod: true,
            recipientAccount: true,
            transactionRef: true,
            processedByAdminId: true,
            adminEmail: true,
            notes: true,
            status: true,
            createdAt: true,
            completedAt: true,
          },
        },
        metaCapiFailures: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            provider: true,
            eventName: true,
            eventId: true,
            statusCode: true,
            errorCode: true,
            errorSubcode: true,
            errorMessage: true,
            retryCount: true,
            finalFailed: true,
            hasFbp: true,
            hasFbc: true,
            hasExternalId: true,
            hasEmailHash: true,
            hasPhoneHash: true,
            hasIp: true,
            hasUa: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
    });

    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    const outboxRows = await prisma.metaEventOutbox.findMany({
      where: { orderId: order.id },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: {
        id: true,
        eventName: true,
        eventId: true,
        status: true,
        attempts: true,
        sentAt: true,
        suppressReason: true,
        safePayload: true,
        createdAt: true,
      },
    });

    const catalogItems = order.items.map((item) => {
      const variantSku = item.variant?.sku?.trim() || null;
      const productSku = item.product?.sku?.trim() || item.sku?.trim() || null;
      const canonicalSku = variantSku || item.sku?.trim() || productSku || item.productId || item.id;
      return {
        name: item.name,
        sku: canonicalSku,
        productSku,
        variantSku,
        quantity: item.quantity,
        unitPrice: toNumber(item.price),
      };
    });

    const contentIds = Array.from(new Set(catalogItems.map((i) => i.sku).filter(Boolean)));
    const defaultContents = catalogItems.map((i) => ({
      id: i.sku,
      quantity: i.quantity,
      item_price: i.unitPrice,
      ...(i.productSku && i.variantSku && i.productSku !== i.variantSku
        ? { item_group_id: i.productSku }
        : {}),
    }));

    const outboxEvents = outboxRows.map((row) => {
      const rawSafe =
        row.safePayload && typeof row.safePayload === 'object' && !Array.isArray(row.safePayload)
          ? (row.safePayload as Record<string, unknown>)
          : {};
      const enrichedSafePayload = {
        ...rawSafe,
        content_type: rawSafe.content_type ?? 'product',
        content_ids:
          Array.isArray(rawSafe.content_ids) && rawSafe.content_ids.length > 0
            ? rawSafe.content_ids
            : contentIds,
        skus:
          Array.isArray(rawSafe.skus) && rawSafe.skus.length > 0
            ? rawSafe.skus
            : contentIds,
        contents:
          Array.isArray(rawSafe.contents) && rawSafe.contents.length > 0
            ? rawSafe.contents
            : defaultContents,
      };
      return {
        id: row.id,
        eventName: row.eventName,
        eventId: row.eventId,
        status: row.status,
        attempts: row.attempts,
        sentAt: row.sentAt,
        suppressReason: row.suppressReason,
        safePayload: enrichedSafePayload,
        createdAt: row.createdAt,
      };
    });

    const expectedMetaPurchaseEventId = `Purchase-${order.id}`;
    const expectedMetaRefundEventId = `META-Refund-${order.id}`;
    const isCod = (order.paymentMethod ?? '').toLowerCase() === 'cod';
    const isOnlinePaid = order.paymentStatus === 'COMPLETED' && Boolean(order.paymentPaidAt);
    const hasVerifiedPaidPayment = order.payments.some(
      (payment) =>
        payment.status === 'COMPLETED' &&
        payment.signatureVerified &&
        payment.amountMatched &&
        payment.currencyMatched &&
        payment.currency === 'BDT'
    );

    const refundSentRow = outboxEvents.find(
      (e) => (e.eventName === 'Refund' || e.eventName === 'CancelOrder') && e.status === 'SENT'
    );

    return NextResponse.json({
      success: true,
      order: {
        id: order.id,
        orderNumber: order.orderNumber,
        status: order.status,
        paymentStatus: order.paymentStatus,
        paymentMethod: order.paymentMethod,
        total: toNumber(order.total),
        currency: 'BDT',
        isTest: order.isTest,
        trackingSchemaVersion: order.trackingSchemaVersion,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
        paidAt: order.paidAt,
        paymentPaidAt: order.paymentPaidAt,
        phoneConfirmedAt: order.phoneConfirmedAt,
      },
      meta: {
        expectedPurchaseEventId: expectedMetaPurchaseEventId,
        expectedRefundEventId: expectedMetaRefundEventId,
        metaPurchaseSent: order.metaPurchaseSent,
        metaPurchaseSentAt: order.metaPurchaseSentAt,
        metaPurchaseProcessingAt: order.metaPurchaseProcessingAt,
        metaBrowserPurchaseClaimedAt: order.metaBrowserPurchaseClaimedAt,
        metaEventId: order.metaEventId,
        metaEventIdMatchesExpected: order.metaEventId === expectedMetaPurchaseEventId,
        metaRefundSent: Boolean(refundSentRow),
        metaRefundSentAt: refundSentRow?.sentAt ?? null,
        contentIds,
        catalogItems,
        outboxEvents,
      },
      ga4: {
        gaPurchaseSent: order.gaPurchaseSent,
        gaPurchaseSentAt: order.gaPurchaseSentAt,
        gaPurchaseProcessingAt: order.gaPurchaseProcessingAt,
      },
      identifiersPresent: {
        hasFbp: hasValue(order.fbp),
        hasFbc: hasValue(order.fbc),
        hasExternalId: hasValue(order.externalId),
        hasAnonymousVisitorId: hasValue(order.anonymousVisitorId),
        hasCustomerIp: hasValue(order.customerIp),
        hasCustomerUa: hasValue(order.customerUa),
        hasGaClientId: hasValue(order.gaClientId),
        hasGaSessionId: hasValue(order.gaSessionId),
      },
      attributionPresent: {
        hasUtmSource: hasValue(order.utmSource),
        hasUtmMedium: hasValue(order.utmMedium),
        hasUtmCampaign: hasValue(order.utmCampaign),
        hasUtmContent: hasValue(order.utmContent),
        hasUtmTerm: hasValue(order.utmTerm),
        hasCampaignId: hasValue(order.campaignId),
        hasAdsetId: hasValue(order.adsetId),
        hasAdId: hasValue(order.adId),
        hasPlacement: hasValue(order.placement),
        hasOfferVersion: hasValue(order.offerVersion),
        hasAbVariant: hasValue(order.abVariant),
        hasAttributionCouponCode: hasValue(order.attributionCouponCode),
        hasFreeDeliveryThreshold: hasValue(order.freeDeliveryThreshold),
        hasLandingOffer: hasValue(order.landingOffer),
        hasCampaignSourceUrl: hasValue(order.campaignSourceUrl),
        hasFirstLandingUrl: hasValue(order.firstLandingUrl),
        hasReferrer: hasValue(order.referrer),
      },
      purchaseReadiness: {
        codCapiEligible:
          isCod &&
          Boolean(order.phoneConfirmedAt) &&
          !order.metaPurchaseSent &&
          !order.isTest,
        onlineCapiEligible:
          !isCod &&
          isOnlinePaid &&
          hasVerifiedPaidPayment &&
          !order.metaPurchaseSent &&
          !order.isTest,
        onlineBrowserPixelClaimEligible:
          !isCod &&
          isOnlinePaid &&
          hasVerifiedPaidPayment &&
          !order.metaBrowserPurchaseClaimedAt &&
          !order.isTest,
        ga4PurchaseEligible:
          (isCod ? Boolean(order.phoneConfirmedAt) : isOnlinePaid && hasVerifiedPaidPayment) &&
          !order.gaPurchaseSent &&
          !order.isTest &&
          hasValue(order.gaClientId),
        hasVerifiedPaidPayment,
      },
      payments: order.payments.map((payment) => ({
        id: payment.id,
        method: payment.method,
        status: payment.status,
        amount: toNumber(payment.amount),
        currency: payment.currency,
        gateway: payment.gateway,
        rawStatus: payment.rawStatus,
        verifiedAt: payment.verifiedAt,
        signatureVerified: payment.signatureVerified,
        amountMatched: payment.amountMatched,
        currencyMatched: payment.currencyMatched,
        createdAt: payment.createdAt,
        updatedAt: payment.updatedAt,
      })),
      financialReconciliation: {
        grandTotal: toNumber(order.total),
        advancePaidAmount: toNumber(order.advancePaidAmount),
        codCollectionAmount: toNumber(order.codCollectionAmount),
        pathaoAmountToCollect:
          order.pathaoAmountToCollect !== null
            ? toNumber(order.pathaoAmountToCollect)
            : null,
        codPolicyApplied: order.codPolicyApplied,
        codCalculatedAt: order.codCalculatedAt,
        capturedPaymentsTotal: order.payments
          .filter((p) => p.status === 'COMPLETED')
          .reduce((sum, p) => sum + toNumber(p.amount), 0),
        completedRefundsTotal: order.paymentRefunds
          .filter((r) => r.status === 'COMPLETED')
          .reduce((sum, r) => sum + toNumber(r.amount), 0),
        activeRefundReservationsTotal: order.paymentRefunds
          .filter((r) => r.status === 'PENDING' || r.status === 'PROCESSING')
          .reduce((sum, r) => sum + toNumber(r.amount), 0),
        netCapturedAdvance:
          order.payments
            .filter((p) => p.status === 'COMPLETED')
            .reduce((sum, p) => sum + toNumber(p.amount), 0) -
          order.paymentRefunds
            .filter((r) => r.status === 'COMPLETED')
            .reduce((sum, r) => sum + toNumber(r.amount), 0),
        pathaoBookingStatus: order.pathaoBookingStatus,
        pathaoConsignmentId: order.pathaoConsignmentId,
        pathaoTrackingCode: order.pathaoTrackingCode,
        pathaoBookingLockedAt: order.pathaoBookingLockedAt,
        pathaoBookingLockedBy: order.pathaoBookingLockedBy,
      },
      paymentRefunds: order.paymentRefunds.map((r) => ({
        id: r.id,
        refundNumber: r.refundNumber,
        paymentId: r.paymentId,
        amount: toNumber(r.amount),
        currency: r.currency,
        refundMethod: r.refundMethod,
        recipientAccount: r.recipientAccount,
        transactionRef: r.transactionRef,
        processedByAdminId: r.processedByAdminId,
        adminEmail: r.adminEmail,
        notes: r.notes,
        status: r.status,
        createdAt: r.createdAt,
        completedAt: r.completedAt,
      })),
      recentFailures: order.metaCapiFailures.map((failure) => ({
        id: failure.id,
        provider: failure.provider,
        eventName: failure.eventName,
        eventId: failure.eventId,
        statusCode: failure.statusCode,
        errorCode: failure.errorCode,
        errorSubcode: failure.errorSubcode,
        errorMessage: failure.errorMessage,
        retryCount: failure.retryCount,
        finalFailed: failure.finalFailed,
        hasFbp: failure.hasFbp,
        hasFbc: failure.hasFbc,
        hasExternalId: failure.hasExternalId,
        hasEmailHash: failure.hasEmailHash,
        hasPhoneHash: failure.hasPhoneHash,
        hasIp: failure.hasIp,
        hasUa: failure.hasUa,
        createdAt: failure.createdAt,
        updatedAt: failure.updatedAt,
      })),
      privacy: {
        rawEmailReturned: false,
        rawPhoneReturned: false,
        rawFbpReturned: false,
        rawFbcReturned: false,
        rawIpReturned: false,
        rawUserAgentReturned: false,
        accessTokenReturned: false,
        browserPurchaseTokenReturned: false,
        rawGatewayPayloadReturned: false,
      },
    });
  } catch (error) {
    console.error('Admin tracking order diagnostics error:', error);
    return NextResponse.json({ error: 'Failed to load tracking diagnostics' }, { status: 500 });
  }
}
