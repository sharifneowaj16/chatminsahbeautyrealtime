'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CheckCircle2, Loader2, RotateCcw, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { useToast } from '@/components/ui/ToastProvider';
import { formatPrice } from '@/utils/currency';
import { productPath } from '@/lib/product-url';
import CatalogProductImage from '@/components/catalog/CatalogProductImage';
import { ReturnReasonMobileView } from './mobile/returns/ReturnReasonMobileView';
import { ReturnStatusMobileView } from './mobile/return-status/ReturnStatusMobileView';

interface ReturnableItem {
  id: string;
  productId: string;
  productName: string;
  productSlug: string;
  productImage: string | null;
  quantity: number;
  price: number;
  totalPrice: number;
  sku: string;
}

interface ExistingReturn {
  id: string;
  returnNumber: string;
  status: string;
  reason: string;
  refundAmount: number;
  requestDate: string | Date;
  images: string[];
  items: Array<{
    name: string;
    quantity: number;
    price: number;
  }>;
}

interface UploadedEvidenceImage {
  key: string;
  url: string;
}

interface ReturnRequestClientProps {
  order: {
    id: string;
    orderNumber: string;
    status: string;
    createdAt: string | Date;
    items: ReturnableItem[];
    latestReturn: ExistingReturn | null;
  };
}

const RETURN_REASON_PRESETS = [
  'Damaged item',
  'Wrong product received',
  'Missing item',
  'Quality issue',
  'Item arrived leaked or opened',
  'Changed my mind',
];

const MAX_RETURN_IMAGES = 4;

function ProductImage({ src, alt }: { src: string | null; alt: string }) {
  if (src) {
    return <CatalogProductImage src={src} alt={alt || 'Product image'} sizes="64px" padding="sm" />;
  }

  return (
    <div className="flex h-full w-full items-center justify-center bg-minsah-accent text-lg font-semibold text-minsah-primary">
      {alt.slice(0, 1).toUpperCase()}
    </div>
  );
}

export function ReturnRequestClient({ order }: ReturnRequestClientProps) {
  const router = useRouter();
  const { requestConfirmation } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [reason, setReason] = useState('');
  const [selectedItems, setSelectedItems] = useState<Record<string, number>>({});
  const [evidenceImages, setEvidenceImages] = useState<UploadedEvidenceImage[]>([]);
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCanceling, setIsCanceling] = useState(false);
  const [isUploadingImages, setIsUploadingImages] = useState(false);

  const selectedCount = Object.keys(selectedItems).length;
  const estimatedRefund = useMemo(
    () =>
      order.items.reduce((sum, item) => {
        const qty = selectedItems[item.id] ?? 0;
        return sum + qty * item.price;
      }, 0),
    [order.items, selectedItems]
  );

  const toggleItem = (item: ReturnableItem) => {
    setSelectedItems((prev) => {
      if (prev[item.id]) {
        const next = { ...prev };
        delete next[item.id];
        return next;
      }

      return {
        ...prev,
        [item.id]: item.quantity,
      };
    });
  };

  const setItemQuantity = (itemId: string, quantity: number) => {
    setSelectedItems((prev) => {
      if (quantity <= 0) {
        const next = { ...prev };
        delete next[itemId];
        return next;
      }

      return {
        ...prev,
        [itemId]: quantity,
      };
    });
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (selectedCount === 0) {
      setErrorMessage('Select at least one item to continue.');
      return;
    }

    if (!reason.trim()) {
      setErrorMessage('Please tell us why you want to return these items.');
      return;
    }

    setErrorMessage('');
    setIsSubmitting(true);

    try {
      const response = await fetch('/api/returns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: order.id,
          reason: reason.trim(),
          images: evidenceImages.map((image) => image.url),
          items: Object.entries(selectedItems).map(([orderItemId, quantity]) => ({
            orderItemId,
            quantity,
          })),
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || 'Failed to submit return request');
      }

      router.push(`/account/orders/${order.id}`);
      router.refresh();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to submit return request');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEvidenceUpload = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(event.target.files ?? []);
    if (files.length === 0) {
      return;
    }

    const remainingSlots = MAX_RETURN_IMAGES - evidenceImages.length;
    if (remainingSlots <= 0) {
      setErrorMessage(`You can upload up to ${MAX_RETURN_IMAGES} images.`);
      event.target.value = '';
      return;
    }

    setErrorMessage('');
    setIsUploadingImages(true);

    try {
      const filesToUpload = files.slice(0, remainingSlots);
      const uploadedImages: UploadedEvidenceImage[] = [];

      for (const file of filesToUpload) {
        const formData = new FormData();
        formData.append('image', file);

        const response = await fetch('/api/returns/upload', {
          method: 'POST',
          body: formData,
        });
        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
          throw new Error(data.error || `Failed to upload ${file.name}`);
        }

        uploadedImages.push({
          key: data.key,
          url: data.url,
        });
      }

      setEvidenceImages((prev) => [...prev, ...uploadedImages]);

      if (files.length > remainingSlots) {
        setErrorMessage(`Only the first ${remainingSlots} image(s) were uploaded.`);
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to upload images');
    } finally {
      setIsUploadingImages(false);
      event.target.value = '';
    }
  };

  const removeEvidenceImage = async (image: UploadedEvidenceImage) => {
    setErrorMessage('');

    try {
      const response = await fetch(
        `/api/returns/upload?key=${encodeURIComponent(image.key)}`,
        {
          method: 'DELETE',
        }
      );
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.error || 'Failed to remove image');
      }

      setEvidenceImages((prev) => prev.filter((item) => item.key !== image.key));
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to remove image');
    }
  };

  const handleCancelReturn = async () => {
    if (!order.latestReturn) {
      return;
    }

    const confirmed = await requestConfirmation({
      title: 'Cancel this return request?',
      description: `Cancel return request ${order.latestReturn.returnNumber}?`,
      confirmLabel: 'Cancel request',
      cancelLabel: 'Keep request',
      tone: 'danger',
    });

    if (!confirmed) {
      return;
    }

    setErrorMessage('');
    setIsCanceling(true);

    try {
      const response = await fetch(`/api/returns/${order.latestReturn.id}`, {
        method: 'DELETE',
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.error || 'Failed to cancel return request');
      }

      router.refresh();
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Failed to cancel return request'
      );
    } finally {
      setIsCanceling(false);
    }
  };

  const canCancelExistingReturn = order.latestReturn?.status === 'pending';

  if (order.latestReturn) {
    const returnRecordData = {
      returnNumber: order.latestReturn.returnNumber,
      orderNumber: order.orderNumber,
      orderId: order.id,
      status: order.latestReturn.status,
      refundAmount: order.latestReturn.refundAmount,
      items: order.latestReturn.items.map((it) => ({
        name: it.name,
        quantity: it.quantity,
        price: it.price,
      })),
    };

    return (
      <>
        <ReturnStatusMobileView
          returnRecord={returnRecordData}
          onCancelReturn={canCancelExistingReturn ? handleCancelReturn : undefined}
        />

        <div className="hidden lg:block space-y-6">
          {errorMessage && (
          <div className="rounded-lg border rounded-xl border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
            {errorMessage}
          </div>
        )}

        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-[#f7f8f8] mb-1">Return Request</h1>
            <p className="text-xs sm:text-sm text-[#8a8f98] font-mono">Order #{order.orderNumber}</p>
          </div>
          <Link
            href={`/account/orders/${order.id}`}
            className="inline-flex items-center h-10 rounded-xl border border-[#23252a] bg-[#141516] px-4 text-xs font-medium text-[#f7f8f8] hover:bg-[#18191a] transition-colors"
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Order
          </Link>
        </div>

        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 text-amber-300" />
            <div className="space-y-2">
              <h2 className="text-lg font-semibold text-amber-200">
                Return already requested
              </h2>
              <p className="text-sm text-amber-100/90">
                Return #{order.latestReturn.returnNumber} is currently {order.latestReturn.status.replace('_', ' ')}.
              </p>
              <p className="text-sm text-amber-100/90">
                Requested on {new Date(order.latestReturn.requestDate).toLocaleDateString()} with estimated refund {formatPrice(order.latestReturn.refundAmount)}.
              </p>
              <p className="text-sm text-amber-100/90">Reason: {order.latestReturn.reason}</p>
              {canCancelExistingReturn && (
                <p className="text-sm text-amber-100/90">
                  You can still cancel this pending request and submit a new one from this page.
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-[#23252a] bg-[#0f1011] p-5 sm:p-6 shadow-xl">
          <h2 className="mb-4 text-sm sm:text-base font-semibold text-[#f7f8f8]">Requested Items</h2>
          <div className="space-y-4">
            {order.latestReturn.items.map((item) => (
              <div key={`${item.name}-${item.quantity}`} className="flex items-center justify-between border-b border-[#23252a] pb-4 last:border-0 last:pb-0">
                <div>
                  <p className="font-semibold text-[#f7f8f8]">{item.name}</p>
                  <p className="text-xs sm:text-sm text-[#8a8f98]">Quantity: {item.quantity}</p>
                </div>
                <p className="font-semibold text-[#f7f8f8]">{formatPrice(item.price * item.quantity)}</p>
              </div>
            ))}
          </div>
        </div>

        {order.latestReturn.images.length > 0 && (
          <div className="rounded-2xl border border-[#23252a] bg-[#0f1011] p-5 sm:p-6 shadow-xl">
            <h2 className="mb-4 text-sm sm:text-base font-semibold text-[#f7f8f8]">Uploaded Photos</h2>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              {order.latestReturn.images.map((imageUrl, index) => (
                <div key={imageUrl} className="overflow-hidden rounded-lg border border-[#23252a] bg-[#141516]">
                  <div className="relative h-32 w-full">
                    <CatalogProductImage
                      src={imageUrl}
                      alt={`Return evidence ${index + 1}`}
                      sizes="(max-width: 640px) 50vw, 240px"
                      fit="cover"
                      padding="none"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {canCancelExistingReturn && (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={handleCancelReturn}
              disabled={isCanceling}
              className="border-red-200 px-6 py-3 text-red-700 hover:bg-red-50"
            >
              {isCanceling && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Cancel Request
            </Button>
            <Link
              href="/account/returns"
              className="inline-flex items-center h-11 rounded-xl border border-[#23252a] bg-[#141516] px-5 text-xs font-medium text-[#f7f8f8] hover:bg-[#18191a] transition-colors"
            >
              View All Returns
            </Link>
          </div>
        )}
      </div>
      </>
    );
  }

  const handleMobileSubmit = async () => {
    const itemsToSelect = { ...selectedItems };
    if (Object.keys(itemsToSelect).length === 0) {
      order.items.forEach((item) => {
        itemsToSelect[item.id] = item.quantity;
      });
      setSelectedItems(itemsToSelect);
    }

    setTimeout(() => {
      const form = document.querySelector('form');
      if (form) {
        form.requestSubmit();
      }
    }, 50);
  };

  return (
    <>
      <ReturnReasonMobileView
        order={{
          id: order.id,
          orderNumber: order.orderNumber,
          items: order.items,
        }}
        reason={reason}
        onReasonChange={setReason}
        onContinue={handleMobileSubmit}
        isSubmitting={isSubmitting}
      />

      <div className="hidden lg:block space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-[#f7f8f8] mb-1">Request Return</h1>
            <p className="text-xs sm:text-sm text-[#8a8f98] font-mono">Order #{order.orderNumber}</p>
          </div>
        <Link
          href={`/account/orders/${order.id}`}
          className="inline-flex items-center h-10 rounded-xl border border-[#23252a] bg-[#141516] px-4 text-xs font-medium text-[#f7f8f8] hover:bg-[#18191a] transition-colors"
        >
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to Order
        </Link>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {errorMessage && (
          <div className="rounded-lg border rounded-xl border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
            {errorMessage}
          </div>
        )}

        <div className="rounded-2xl border border-[#23252a] bg-[#0f1011] p-5 sm:p-6 shadow-xl">
          <div className="mb-6 flex items-center gap-3">
            <RotateCcw className="h-5 w-5 text-minsah-action-primary" />
            <div>
              <h2 className="text-sm sm:text-base font-semibold text-[#f7f8f8]">Choose items to return</h2>
              <p className="text-xs sm:text-sm text-[#8a8f98]">Select full or partial quantities from this order.</p>
            </div>
          </div>

          <div className="space-y-4">
            {order.items.map((item) => {
              const isSelected = Boolean(selectedItems[item.id]);
              const selectedQuantity = selectedItems[item.id] ?? 0;

              return (
                <div key={item.id} className="rounded-lg border border-[#23252a] bg-[#141516] p-4 rounded-xl">
                  <div className="flex items-start gap-4">
                    <Checkbox
                      checked={isSelected}
                      onChange={() => toggleItem(item)}
                      label={<span className="sr-only">Select {item.productName} for return</span>}
                      containerClassName="mt-1 w-auto"
                    />
                    <div className="h-16 w-16 overflow-hidden rounded-lg bg-[#18191a]">
                      <ProductImage src={item.productImage} alt={item.productName} />
                    </div>
                    <div className="flex-1">
                      <Link href={productPath({ id: item.productId, slug: item.productSlug })} className="font-semibold text-[#f7f8f8] hover:text-minsah-action-primary">
                        {item.productName}
                      </Link>
                      <p className="text-xs sm:text-sm text-[#8a8f98]">SKU: {item.sku}</p>
                      <p className="text-xs sm:text-sm text-[#8a8f98]">
                        Ordered: {item.quantity} x {formatPrice(item.price)}
                      </p>

                      {isSelected && (
                        <div className="mt-3 flex items-center gap-3">
                          <Input
                            type="number"
                            min={1}
                            max={item.quantity}
                            value={selectedQuantity}
                            onChange={(event) =>
                              setItemQuantity(
                                item.id,
                                Math.min(item.quantity, Number(event.target.value) || 0)
                              )
                            }
                            label="Return Qty"
                            containerClassName="w-24"
                            className="!bg-[#141516] !border-[#23252a] !text-[#f7f8f8] placeholder:!text-[#62666d] text-base sm:text-sm focus:!border-[#5e6ad2]"
                          />
                          <span className="text-xs text-[#8a8f98]">
                            Refund: {formatPrice(selectedQuantity * item.price)}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-2xl border border-[#23252a] bg-[#0f1011] p-5 sm:p-6 shadow-xl">
          <h2 className="mb-4 text-sm sm:text-base font-semibold text-[#f7f8f8]">Reason for return</h2>
          <div className="mb-4 flex flex-wrap gap-2">
            {RETURN_REASON_PRESETS.map((preset) => (
              <Button
                key={preset}
                type="button"
                variant="secondary"
                onClick={() => setReason(preset)}
                className={`min-h-10 rounded-xl px-3.5 py-2 text-xs font-medium border ${reason === preset ? '!border-[#5e6ad2] !bg-[#5e6ad2]/20 !text-[#828fff]' : '!border-[#23252a] !bg-[#141516] !text-[#c9cdd4] hover:!bg-[#18191a]'}`}
              >
                {preset}
              </Button>
            ))}
          </div>
          <Textarea
            rows={5}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Tell us what went wrong, for example damaged item, wrong product, or quality issue."
            label="Reason for return"
            hideLabel
            className="focus:ring-minsah-focus"
          />

          <div className="mt-6 rounded-lg border border-dashed border-[#23252a] bg-[#141516] p-4 rounded-xl">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-sm font-semibold text-[#f7f8f8]">Upload photos</h3>
                <p className="text-xs sm:text-sm text-[#8a8f98]">
                  Add up to {MAX_RETURN_IMAGES} photos to show damage, leakage, or the wrong item.
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploadingImages || evidenceImages.length >= MAX_RETURN_IMAGES}
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                {isUploadingImages ? 'Uploading...' : 'Add Photos'}
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={handleEvidenceUpload}
                disabled={isUploadingImages || evidenceImages.length >= MAX_RETURN_IMAGES}
                className="hidden"
              />
            </div>

            {evidenceImages.length > 0 && (
              <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
                {evidenceImages.map((image, index) => (
                  <div key={image.key} className="relative overflow-hidden rounded-lg border border-[#23252a] bg-[#141516]">
                    <div className="relative h-28 w-full">
                      <CatalogProductImage
                        src={image.url}
                        alt={`Return evidence ${index + 1}`}
                        sizes="(max-width: 640px) 50vw, 200px"
                        fit="cover"
                        padding="none"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => removeEvidenceImage(image)}
                      className="absolute right-2 top-2 h-auto min-h-0 w-auto min-w-0 rounded-full bg-white/90 p-1 text-gray-700 shadow-sm hover:bg-white"
                      aria-label={`Remove evidence image ${index + 1}`}
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-6 rounded-xl border border-[#23252a] bg-[#141516] p-4">
            <div className="flex items-center justify-between text-xs sm:text-sm text-[#8a8f98]">
              <span>Selected items</span>
              <span>{selectedCount}</span>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="font-semibold text-[#f7f8f8]">Estimated refund</span>
              <span className="text-lg font-bold text-minsah-action-primary">{formatPrice(estimatedRefund)}</span>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              variant="primary"
              disabled={isSubmitting}
              className="!h-11 !rounded-xl !bg-[#5e6ad2] hover:!bg-[#828fff] !text-white px-6 text-xs font-semibold"
            >
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Submit Return Request
            </Button>
            <Link
              href={`/account/orders/${order.id}`}
              className="inline-flex items-center h-11 rounded-xl border border-[#23252a] bg-[#141516] px-5 text-xs font-medium text-[#f7f8f8] hover:bg-[#18191a] transition-colors"
            >
              Cancel
            </Link>
          </div>
        </div>
      </form>
    </div>
    </>
  );
}
