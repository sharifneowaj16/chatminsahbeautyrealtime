'use client';

import { useEffect } from 'react';
import { capturePostHogException } from '@/lib/tracking/posthog-client';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    capturePostHogException(error, {
      digest: error.digest,
      boundary: 'app/global-error.tsx',
    });
  }, [error]);

  return (
    <html lang="en">
      <body className="flex min-h-screen items-center justify-center bg-[#FAF6F2] px-4 text-[#2D1F18]">
        <div className="w-full max-w-md rounded-3xl border border-[#EFE7DE] bg-white p-8 text-center shadow-sm">
          <h1 className="text-xl font-bold">Something went wrong</h1>
          <p className="mt-2 text-sm text-[#7A6E65]">
            We hit an unexpected issue while loading this page. Please try again.
          </p>
          <button
            type="button"
            onClick={() => reset()}
            className="mt-6 inline-flex w-full items-center justify-center rounded-2xl bg-[#64320D] px-6 py-3 text-sm font-bold text-white hover:bg-[#421C00]"
          >
            Try Again
          </button>
        </div>
      </body>
    </html>
  );
}
