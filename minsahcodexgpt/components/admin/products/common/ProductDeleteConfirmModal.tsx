'use client';

import React, { useState } from 'react';
import { AlertCircle, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';

export interface ProductDeleteConfirmModalProps {
  isOpen: boolean;
  productName?: string;
  isBulk?: boolean;
  bulkCount?: number;
  isDeleting?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ProductDeleteConfirmModal({
  isOpen,
  productName,
  isBulk = false,
  bulkCount = 0,
  isDeleting = false,
  onConfirm,
  onCancel,
}: ProductDeleteConfirmModalProps) {
  const [acknowledged, setAcknowledged] = useState(false);

  if (!isOpen) return null;

  const handleClose = () => {
    setAcknowledged(false);
    onCancel();
  };

  const handleConfirmClick = () => {
    if (!acknowledged || isDeleting) return;
    setAcknowledged(false);
    onConfirm();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fadeIn">
      <div className="w-full max-w-md bg-[#161824] border border-[#232636] rounded-xl p-5 shadow-2xl shadow-black/60 animate-scaleUp">
        <div className="flex items-center space-x-3 mb-4">
          <div className="w-10 h-10 rounded-full bg-rose-500/10 border border-rose-500/20 flex items-center justify-center shrink-0">
            <AlertCircle className="w-5 h-5 text-rose-400" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[#F7F8F8]">
              {isBulk ? `Delete ${bulkCount} Products?` : 'Delete Product?'}
            </h3>
            <p className="text-xs text-white/50 mt-0.5">
              Behavior depends on existing order history.
            </p>
          </div>
        </div>

        <div className="bg-[#10121b] border border-[#232636] rounded-lg p-3 mb-4 space-y-2">
          <p className="text-xs text-white/80">
            {isBulk ? (
              <span>
                You are deleting <strong className="text-white">{bulkCount}</strong> selected products from the catalogue.
              </span>
            ) : (
              <span>
                You are deleting <strong className="text-white">{productName}</strong> from the catalogue.
              </span>
            )}
          </p>
          <ul className="text-[11px] text-white/65 space-y-1 list-disc pl-4">
            <li>
              <strong className="text-amber-300">Has order history:</strong> Product is{' '}
              <strong className="text-white">archived (soft-deleted)</strong> and hidden from the storefront to preserve order records.
            </li>
            <li>
              <strong className="text-rose-300">No order history:</strong> Product and its variants are{' '}
              <strong className="text-white">permanently hard-deleted</strong> and cannot be recovered.
            </li>
          </ul>
        </div>

        <label className="flex items-start gap-2.5 mb-5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
            disabled={isDeleting}
            className="mt-0.5 h-4 w-4 rounded border-[#232636] bg-[#10121b] accent-rose-600 cursor-pointer"
          />
          <span className="text-xs text-white/75 leading-relaxed">
            I understand that products without orders will be permanently deleted and cannot be undone.
          </span>
        </label>

        <div className="flex items-center justify-end space-x-2.5">
          <Button
            type="button"
            onClick={handleClose}
            disabled={isDeleting}
            className="h-8 px-4 text-xs text-white/70 hover:text-white bg-[#1b1e2c] border border-[#232636] rounded-lg transition-all"
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={handleConfirmClick}
            disabled={isDeleting || !acknowledged}
            className="h-8 px-4 text-xs font-medium bg-rose-600 hover:bg-rose-500 text-white rounded-lg shadow-sm active:scale-[0.97] transition-all flex items-center gap-1.5 disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {isDeleting ? 'Deleting...' : isBulk ? 'Confirm Delete Selected' : 'Confirm Delete'}
          </Button>
        </div>
      </div>
    </div>
  );
}
