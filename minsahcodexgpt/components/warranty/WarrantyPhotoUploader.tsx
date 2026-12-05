'use client';

import React, { useRef } from 'react';
import Image from 'next/image';
import { Camera, Loader2, Trash2 } from 'lucide-react';

interface UploadedWarrantyPhoto {
  key: string;
  url: string;
}

interface WarrantyPhotoUploaderProps {
  photos: UploadedWarrantyPhoto[];
  uploading: boolean;
  onSelectFiles: (files: FileList) => void;
  onRemovePhoto: (photo: UploadedWarrantyPhoto) => void;
}

export default function WarrantyPhotoUploader({
  photos,
  uploading,
  onSelectFiles,
  onRemovePhoto,
}: WarrantyPhotoUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="flex flex-col gap-2 pt-1">
      <div className="flex items-center justify-between px-1">
        <span className="text-xs font-semibold text-[#8a8f98] uppercase tracking-wider">
          Attach Proof Photos (Up to 4)
        </span>
        <span className="text-xs text-[#828fff] font-mono">{photos.length}/4 added</span>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        disabled={uploading || photos.length >= 4}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onSelectFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      <div className="grid grid-cols-2 gap-2.5">
        {photos.map((photo, idx) => (
          <div
            key={photo.key}
            className="h-20 rounded-xl bg-[#0f1011] border border-[#23252a] p-2 flex items-center gap-2.5 shadow-sm relative overflow-hidden"
          >
            <div className="relative w-14 h-full rounded-lg overflow-hidden shrink-0 bg-[#141516]">
              <Image src={photo.url} alt={`Proof photo ${idx + 1}`} fill sizes="56px" className="object-cover" />
            </div>
            <div className="flex flex-col justify-between h-full min-w-0 flex-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#f7f8f8] truncate">Proof #{idx + 1}</span>
                <button
                  type="button"
                  aria-label="Remove proof photo"
                  onClick={() => onRemovePhoto(photo)}
                  className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-red-400 hover:text-red-300 hover:bg-rose-500/10 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <span className="text-[10px] text-[#27a644] font-medium">✓ Uploaded</span>
            </div>
          </div>
        ))}

        {photos.length < 4 && (
          <button
            type="button"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
            className="h-20 rounded-xl border border-dashed border-[#23252a] bg-[#141516] hover:border-[#5e6ad2]/50 hover:bg-[#18191a] flex flex-col items-center justify-center gap-1.5 text-[#8a8f98] hover:text-[#f7f8f8] active:scale-95 transition-all cursor-pointer disabled:opacity-50"
          >
            {uploading ? (
              <Loader2 className="w-5 h-5 animate-spin text-[#828fff]" />
            ) : (
              <Camera className="w-5 h-5 text-[#828fff]" />
            )}
            <span className="text-[11px] font-semibold">
              {uploading ? 'Uploading...' : photos.length > 0 ? 'Add Another Photo' : 'Upload Proof Photo'}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
