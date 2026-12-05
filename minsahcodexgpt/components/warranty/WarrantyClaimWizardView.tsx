'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ShieldCheck, Loader2 } from 'lucide-react';
import WarrantyClaimHeroBanner from './WarrantyClaimHeroBanner';
import WarrantyStepIndicator from './WarrantyStepIndicator';
import WarrantyProductSelector from './WarrantyProductSelector';
import WarrantyReasonSelector from './WarrantyReasonSelector';
import WarrantyPhotoUploader from './WarrantyPhotoUploader';
import WarrantyResolutionPicker from './WarrantyResolutionPicker';
import WarrantyPickupAddressBar from './WarrantyPickupAddressBar';
import WarrantyClaimSubmitFooter from './WarrantyClaimSubmitFooter';
import { WarrantyEligibleProduct, WarrantyReasonId, WarrantyResolutionType, WarrantyStep } from './types';

interface UploadedPhoto {
  key: string;
  url: string;
}

export default function WarrantyClaimWizardView() {
  const router = useRouter();
  const [products, setProducts] = useState<WarrantyEligibleProduct[]>([]);
  const [pickupAddressLabel, setPickupAddressLabel] = useState('Loading your saved shipping address...');
  const [loading, setLoading] = useState(true);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedReason, setSelectedReason] = useState<WarrantyReasonId>('broken_dropper');
  const [note, setNote] = useState('');
  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [selectedResolution, setSelectedResolution] = useState<WarrantyResolutionType>('replacement');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [submittedClaimNumber, setSubmittedClaimNumber] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    let active = true;
    async function loadWarrantyEligibility() {
      try {
        const res = await fetch('/api/warranty', { credentials: 'include', cache: 'no-store' });
        if (!res.ok) throw new Error('Unable to load eligible orders');
        const data = await res.json();
        if (!active) return;
        const list: WarrantyEligibleProduct[] = Array.isArray(data.eligibleProducts) ? data.eligibleProducts : [];
        setProducts(list);
        if (list.length > 0) {
          const urlOrderId = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('orderId') : null;
          const matching = urlOrderId ? list.find((p) => p.orderId === urlOrderId) : null;
          setSelectedProductId((matching || list[0]).id);
        }
        if (typeof data.pickupAddressLabel === 'string') {
          setPickupAddressLabel(data.pickupAddressLabel);
        }
      } catch (err) {
        if (active) {
          setErrorMessage(err instanceof Error ? err.message : 'Failed to load eligible orders');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadWarrantyEligibility();
    return () => { active = false; };
  }, []);

  let currentStep: WarrantyStep = 1;
  if (selectedProductId && selectedReason) currentStep = 2;
  if (selectedProductId && selectedReason && selectedResolution) currentStep = 3;

  const handleUploadPhotos = async (fileList: FileList) => {
    const remaining = 4 - photos.length;
    if (remaining <= 0) return;
    setErrorMessage('');
    setUploadingPhotos(true);
    try {
      const files = Array.from(fileList).slice(0, remaining);
      const uploaded: UploadedPhoto[] = [];
      for (const file of files) {
        const fd = new FormData();
        fd.append('image', file);
        const res = await fetch('/api/returns/upload', {
          method: 'POST',
          credentials: 'include',
          body: fd,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Failed to upload ${file.name}`);
        uploaded.push({ key: data.key, url: data.url });
      }
      setPhotos((prev) => [...prev, ...uploaded]);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to upload photo');
    } finally {
      setUploadingPhotos(false);
    }
  };

  const handleRemovePhoto = async (photo: UploadedPhoto) => {
    try {
      await fetch(`/api/returns/upload?key=${encodeURIComponent(photo.key)}`, {
        method: 'DELETE',
        credentials: 'include',
      });
    } catch {
      // Ignore storage cleanup error
    }
    setPhotos((prev) => prev.filter((p) => p.key !== photo.key));
  };

  const handleSubmit = async () => {
    const selectedItem = products.find((p) => p.id === selectedProductId);
    if (!selectedItem || !selectedItem.orderId) {
      setErrorMessage('Please select an eligible delivered or shipped product first.');
      return;
    }

    setErrorMessage('');
    setIsSubmitting(true);
    try {
      const res = await fetch('/api/warranty', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          orderId: selectedItem.orderId,
          orderItemId: selectedItem.orderItemId || selectedItem.id,
          reasonId: selectedReason,
          resolutionType: selectedResolution,
          note: note.trim(),
          images: photos.map((p) => p.url),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to submit warranty claim');
      }
      setSubmittedClaimNumber(data.claim?.claimNumber || null);
      setIsSuccess(true);
      setTimeout(() => {
        router.push('/account/warranty');
        router.refresh();
      }, 1200);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to submit warranty claim');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="w-full space-y-6 overflow-x-hidden text-[#f7f8f8]">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            href="/account/warranty"
            aria-label="Go back to warranty claims"
            className="w-10 h-10 rounded-xl bg-[#141516] border border-[#23252a] flex items-center justify-center text-[#8a8f98] hover:text-[#f7f8f8] hover:bg-[#18191a] active:scale-95 transition-all shadow-sm"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#5e6ad2]/15 text-[#828fff] text-[11px] font-semibold border border-[#5e6ad2]/30 mb-1">
              <ShieldCheck className="w-3 h-3 text-[#828fff]" />
              <span>OFFICIAL WARRANTY ASSURANCE</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#f7f8f8] tracking-tight leading-tight">
              File Warranty Claim
            </h1>
          </div>
        </div>
        <span className="px-2.5 py-1 rounded-full bg-[#27a644]/15 text-[#27a644] border border-[#27a644]/30 text-[11px] font-semibold flex items-center gap-1 self-start sm:self-auto">
          <ShieldCheck className="w-3.5 h-3.5 text-[#27a644]" />
          Verified Origin
        </span>
      </div>

      {errorMessage && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
          {errorMessage}
        </div>
      )}

      <div className="space-y-4">
        <WarrantyClaimHeroBanner />
        <WarrantyStepIndicator currentStep={currentStep} />

        {loading ? (
          <div className="rounded-2xl p-8 bg-[#0f1011] border border-[#23252a] flex items-center justify-center gap-2 text-xs text-[#8a8f98]">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Checking your eligible orders...</span>
          </div>
        ) : (
          <WarrantyProductSelector
            products={products}
            selectedProductId={selectedProductId}
            onSelect={setSelectedProductId}
          />
        )}

        <WarrantyReasonSelector
          selectedReason={selectedReason}
          onSelectReason={setSelectedReason}
          note={note}
          onNoteChange={setNote}
        />
        <WarrantyPhotoUploader
          photos={photos}
          uploading={uploadingPhotos}
          onSelectFiles={handleUploadPhotos}
          onRemovePhoto={handleRemovePhoto}
        />
        <WarrantyResolutionPicker
          selectedResolution={selectedResolution}
          onSelect={setSelectedResolution}
        />
        <WarrantyPickupAddressBar
          addressLabel={pickupAddressLabel}
          onChangeLocation={() => {
            router.push('/account/addresses');
          }}
        />
        <WarrantyClaimSubmitFooter
          isSubmitting={isSubmitting}
          isSuccess={isSuccess}
          disabled={loading || products.length === 0 || !selectedProductId || uploadingPhotos}
          submittedClaimNumber={submittedClaimNumber}
          onSubmit={handleSubmit}
        />
      </div>
    </div>
  );
}
