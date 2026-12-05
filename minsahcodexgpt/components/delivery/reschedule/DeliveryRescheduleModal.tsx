'use client';

import { useMemo, useState } from 'react';
import { CalendarCheck, CalendarClock, CheckCircle2, Loader2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { CurrentScheduleBanner } from './CurrentScheduleBanner';
import { DatePickerGrid, buildNext7Days } from './DatePickerGrid';
import { TimeSlotSelector, TIME_SLOTS } from './TimeSlotSelector';
import { DispatchDestinationCard } from './DispatchDestinationCard';
import { RescheduleReasonDropdown, RESCHEDULE_REASONS } from './RescheduleReasonDropdown';
import { RiderNotesTextarea } from './RiderNotesTextarea';
import { DeliveryRescheduleModalProps, TimeSlotOption } from './types';

export function DeliveryRescheduleModal({
  isOpen,
  onClose,
  orderId,
  orderNumber = '',
  currentSchedule,
  address,
  onSuccess,
}: DeliveryRescheduleModalProps) {
  const dynamicDays = useMemo(() => buildNext7Days(), []);
  const [selectedDate, setSelectedDate] = useState<string>(dynamicDays[1]?.dateStr || dynamicDays[0].dateStr);
  const [selectedSlot, setSelectedSlot] = useState<TimeSlotOption>(TIME_SLOTS[1]);
  const [selectedReason, setSelectedReason] = useState<string>(RESCHEDULE_REASONS[0].value);
  const [riderNotes, setRiderNotes] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isSuccess, setIsSuccess] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');

  const handleConfirm = async () => {
    const targetRef = (orderId || orderNumber).replace(/^Order\s*/i, '').replace(/^#/, '').trim();
    if (!targetRef) {
      setErrorMessage('Order reference is missing.');
      return;
    }

    setErrorMessage('');
    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(targetRef)}/reschedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          date: selectedDate,
          timeSlot: selectedSlot.timeRange,
          reason: selectedReason,
          notes: riderNotes.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to save reschedule request');
      }
      setIsSuccess(true);
      onSuccess?.(selectedDate, selectedSlot.timeRange, selectedReason, riderNotes);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save reschedule request');
    } finally {
      setIsSubmitting(false);
    }
  };

  const resolvedSchedule = currentSchedule || {
    date: dynamicDays[0].dateStr,
    timeSlot: '01:00 PM – 05:00 PM',
  };

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      badge={
        <>
          <CalendarClock className="h-3.5 w-3.5 text-emerald-800" />
          <span>Steadfast &amp; Pathao Express</span>
        </>
      }
      title="Reschedule Delivery"
      description={`Select a new delivery window • ${orderNumber}`}
      closeLabel="Close reschedule modal"
      footer={
        isSuccess ? (
          <button
            type="button"
            onClick={() => {
              setIsSuccess(false);
              onClose();
            }}
            className="flex h-11 w-full items-center justify-center rounded-full bg-[#1c3a13] px-5 font-bold text-white transition hover:bg-[#28531c] cursor-pointer"
          >
            Back to Tracking (Done)
          </button>
        ) : (
          <div className="flex flex-col gap-2 w-full">
            <div className="flex items-center justify-between text-xs text-[#7A6E65]">
              <span>New Schedule:</span>
              <span className="font-bold text-[#2D1F18]">
                {selectedDate} • {selectedSlot.timeRange}
              </span>
            </div>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleConfirm}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#1c3a13] px-5 font-bold text-[#D4F6A2] shadow-sm transition hover:bg-[#28531c] disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin text-[#D4F6A2]" />
                  <span>Saving Request...</span>
                </>
              ) : (
                <>
                  <CalendarCheck className="h-4 w-4 text-[#D4F6A2]" />
                  <span>Confirm Reschedule</span>
                </>
              )}
            </button>
          </div>
        )
      }
    >
      {isSuccess ? (
        <div className="space-y-4 py-4 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-900">
            <CheckCircle2 className="h-7 w-7" />
          </div>
          <div>
            <h3 className="font-bold text-[#2D1F18]">Reschedule Request Saved!</h3>
            <p className="mt-1 text-xs text-[#7A6E65]">
              Our fulfillment team received your preferred window ({selectedDate} • {selectedSlot.timeRange}).
            </p>
          </div>
        </div>
      ) : (
        <>
          {errorMessage && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
              {errorMessage}
            </div>
          )}
          <CurrentScheduleBanner date={resolvedSchedule.date} timeSlot={resolvedSchedule.timeSlot} />
          <DatePickerGrid selectedDate={selectedDate} onSelectDate={setSelectedDate} />
          <TimeSlotSelector selectedSlotId={selectedSlot.id} onSelectSlot={setSelectedSlot} />
          <DispatchDestinationCard address={address} />
          <RescheduleReasonDropdown selectedReason={selectedReason} onSelectReason={setSelectedReason} />
          <RiderNotesTextarea notes={riderNotes} onChangeNotes={setRiderNotes} />
        </>
      )}
    </Modal>
  );
}
