import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth/nextauth';
import prisma from '@/lib/prisma';
import { checkRateLimit } from '@/lib/cache/redis';
import { getTrustedClientIp } from '@/lib/security/client-ip';
import { enqueueOrderTelegramNotification } from '@/lib/queue/orderTelegramQueue';

// ── Telegram notification ──────────────────────────────────────────────────────
function escapeTelegramHtml(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}


// ── Guest user resolver ────────────────────────────────────────────────────────
// In the Order schema, userId is NOT NULL — for guest orders:
// use sender/recipient userId if available, or upsert a system guest user
async function resolveUserId(
  sessionUserId: string | null,
  gift: { senderId: string | null; recipientId: string | null }
): Promise<string> {
  // 1. Logged-in user
  if (sessionUserId) return sessionUserId;

  // 2. Gift linked sender or recipient
  if (gift.senderId)    return gift.senderId;
  if (gift.recipientId) return gift.recipientId;

  // 3. Upsert system guest user
  const guestUser = await prisma.user.upsert({
    where:  { email: 'guest-gift@minsahbeauty.cloud' },
    update: {},
    create: {
      email:     'guest-gift@minsahbeauty.cloud',
      firstName: 'Guest',
      lastName:  'Gift',
      role:      'CUSTOMER',
      status:    'ACTIVE',
    },
  });
  return guestUser.id;
}

// ── POST /api/gift/[token]/order ───────────────────────────────────────────────
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const ip = getTrustedClientIp(request);
    const rateLimit = await checkRateLimit(`gift-order:ip:${ip}`, 15, 300);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again shortly.' },
        { status: 429, headers: { 'Retry-After': String(rateLimit.resetIn) } }
      );
    }

    const { token } = await params;
    const body = await request.json();

    // ── 1. Fetch gift ─────────────────────────────────────────────────────────
    const gift = await prisma.giftRequest.findUnique({
      where: { token },
      include: {
        product: {
          select: {
            id:            true,
            name:          true,
            sku:           true,
            price:         true,
            quantity:      true,
            trackInventory:true,
            allowBackorder:true,
          },
        },
      },
    });

    if (!gift) {
      return NextResponse.json({ error: 'Gift link not found' }, { status: 404 });
    }
    if (gift.status === 'ORDERED') {
      return NextResponse.json({ error: 'This gift has already been ordered' }, { status: 409 });
    }
    if (gift.status === 'EXPIRED' || new Date() > gift.expiresAt) {
      return NextResponse.json({ error: 'Gift link expired' }, { status: 410 });
    }

    const isSendGift = gift.giftType === 'SEND_GIFT';
    const product    = gift.product;

    // ── 2. Delivery address ───────────────────────────────────────────────────
    let deliveryName:  string;
    let deliveryPhone: string;
    let deliveryStreet: string;
    let deliveryCity:  string;
    let deliveryNote:  string | undefined;

    if (isSendGift) {
      // Recipient fills their address
      const { name, phone, street, city, note } = body;
      if (!name?.trim() || !phone?.trim() || !street?.trim()) {
        return NextResponse.json(
          { error: 'Name, phone, and address are required' },
          { status: 400 }
        );
      }
      deliveryName   = name.trim();
      deliveryPhone  = phone.trim();
      deliveryStreet = street.trim();
      deliveryCity   = city || 'Dhaka';
      deliveryNote   = note?.trim();
    } else {
      // GET_GIFT — address pre-saved by requester
      const addr = gift.requesterAddress as {
        name: string; phone: string; street: string; city: string;
      } | null;

      if (!addr?.name || !addr?.phone || !addr?.street) {
        return NextResponse.json(
          { error: 'Delivery address not found' },
          { status: 400 }
        );
      }
      deliveryName   = addr.name;
      deliveryPhone  = addr.phone;
      deliveryStreet = addr.street;
      deliveryCity   = addr.city || 'Dhaka';
    }

    // ── 3. Payer identity ─────────────────────────────────────────────────────
    const session     = await getServerSession(authOptions);
    const sessionUser = session?.user ?? null;

    // Guest payer name (from body if not logged in)
    const payerName  = sessionUser?.name  ?? body.payerName  ?? gift.senderName;
    const payerPhone = sessionUser?.email ?? body.payerPhone ?? null;

    // ── 4. Stock check ────────────────────────────────────────────────────────
    if (product.trackInventory && !product.allowBackorder && product.quantity < 1) {
      return NextResponse.json({ error: 'Product is out of stock' }, { status: 409 });
    }

    // ── 5. Resolve userId — never empty ───────────────────────────────────────
    const userId = await resolveUserId(sessionUser?.id ?? null, {
      senderId:    gift.senderId,
      recipientId: gift.recipientId,
    });

    console.log('[Gift Order] resolved userId:', userId, 'isGuest:', !sessionUser?.id);

    // ── 6. Transaction ────────────────────────────────────────────────────────
    const result = await prisma.$transaction(async (tx) => {

      // 6a. Shipping address
      const nameParts = deliveryName.split(' ');
      const address = await tx.address.create({
        data: {
          userId,
          firstName:  nameParts[0] || deliveryName,
          lastName:   nameParts.slice(1).join(' ') || '',
          phone:      deliveryPhone,
          street1:    deliveryStreet,
          city:       deliveryCity,
          state:      deliveryCity,
          postalCode: '',
          country:    'Bangladesh',
          isDefault:  false,
          type:       'SHIPPING',
        },
      });

      // 6b. Order number
      const orderNumber = `MB${Date.now()}${Math.random()
        .toString(36).substring(2, 5).toUpperCase()}`;

      const unitPrice = parseFloat(product.price.toString());

      // 6c. Customer note
      const noteLines = [
        `🎁 Gift Order — ${isSendGift ? 'Send Gift' : 'Get Gift'}`,
        `Sender: ${gift.senderName}`,
        `Payer: ${payerName}`,
        payerPhone ? `Payer Phone: ${payerPhone}` : null,
        deliveryNote ? `Note: ${deliveryNote}` : null,
      ].filter(Boolean).join(' | ');

      // 6d. Create order
      const order = await tx.order.create({
        data: {
          orderNumber,
          userId,
          addressId:      address.id,
          status:         'PENDING',
          paymentStatus:  'PENDING',
          paymentMethod:  'cod',
          subtotal:       unitPrice,
          shippingCost:   0,
          taxAmount:      0,
          discountAmount: 0,
          total:          unitPrice,
          isGiftOrder:    true,
          giftToken:      token,
          customerNote:   noteLines,
          items: {
            create: [{
              productId: product.id,
              variantId: gift.variantId ?? null,
              name:      product.name,
              sku:       product.sku,
              price:     unitPrice,
              quantity:  1,
              total:     unitPrice,
            }],
          },
        },
      });

      // 6e. Decrement stock
      if (product.trackInventory) {
        if (gift.variantId) {
          await tx.productVariant.update({
            where: { id: gift.variantId },
            data:  { quantity: { decrement: 1 } },
          });
        } else {
          await tx.product.update({
            where: { id: product.id },
            data:  { quantity: { decrement: 1 } },
          });
        }
      }

      // 6f. Mark gift ORDERED
      await tx.giftRequest.update({
        where: { token },
        data:  { status: 'ORDERED', orderedAt: new Date() },
      });

      // 6g. Admin notification
      await tx.adminNotification.create({
        data: {
          type:    'GIFT_ORDER',
          title:   '🎁 New Gift Order',
          message: `${payerName} — ${product.name} — ৳${unitPrice.toLocaleString('en-US')} | Delivery: ${deliveryName}, ${deliveryCity}`,
          orderId: order.id,
          isRead:  false,
        },
      });

      return { order };
    });

    // ── 7. Telegram (fire & forget) ───────────────────────────────────────────
    const tgMsg = [
      `🎁 <b>New Gift Order!</b>`,
      ``,
      `📦 Product: ${escapeTelegramHtml(product.name)}`,
      `💰 Price: ৳${parseFloat(product.price.toString()).toLocaleString('en-US')}`,
      ``,
      `👤 Payer: ${escapeTelegramHtml(payerName)}`,
      `📍 Delivery: ${escapeTelegramHtml(deliveryName)}`,
      `📞 Phone: ${escapeTelegramHtml(deliveryPhone)}`,
      `🏠 Address: ${escapeTelegramHtml(deliveryStreet)}, ${escapeTelegramHtml(deliveryCity)}`,
      ``,
      `🎀 Type: ${isSendGift ? 'Send Gift' : 'Get Gift'}`,
      `🔑 Token: <code>${escapeTelegramHtml(token)}</code>`,
      `📋 Order: #${escapeTelegramHtml(result.order.orderNumber)}`,
    ].join('\n');

    await enqueueOrderTelegramNotification({
      type: 'gift_order',
      orderId: result.order.id,
      orderNumber: result.order.orderNumber,
      customerPhone: deliveryPhone,
      baseHtmlMessage: tgMsg,
    });

    // ── 8. Response ───────────────────────────────────────────────────────────
    return NextResponse.json({
      success:     true,
      orderNumber: result.order.orderNumber,
      orderId:     result.order.id,
    });

  } catch (error) {
    console.error('[Gift Order] Error:', error);
    return NextResponse.json(
      { error: 'Could not create order. Please try again.' },
      { status: 500 }
    );
  }
}
