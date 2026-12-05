'use client';

import { useMemo } from 'react';
import { CalendarDays } from 'lucide-react';
import { DateSlotOption } from './types';

export function buildNext7Days(baseDate = new Date()): DateSlotOption[] {
  const slots: DateSlotOption[] = [];
  for (let offset = 0; offset < 7; offset += 1) {
    const d = new Date(baseDate.getTime() + offset * 24 * 60 * 60 * 1000);
    const dayLabel = d.toLocaleDateString('en-US', { weekday: 'short' });
    const monthDay = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const fullWeekday = d.toLocaleDateString('en-US', { weekday: 'long' });
    const dayNumber = d.getDate();

    const status: DateSlotOption['status'] =
      offset === 0 ? 'current' : offset === 1 ? 'fast' : 'available';
    const statusLabel = offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : 'Available';
    const dateStr =
      offset === 0
        ? `Today, ${monthDay}`
        : offset === 1
          ? `${fullWeekday}, ${monthDay} (Tomorrow)`
          : `${fullWeekday}, ${monthDay}`;

    slots.push({ dateStr, dayLabel, dayNumber, status, statusLabel });
  }
  return slots;
}

export const NEXT_7_DAYS: DateSlotOption[] = buildNext7Days();

interface DatePickerGridProps {
  selectedDate: string;
  onSelectDate: (dateStr: string) => void;
}

export function DatePickerGrid({
  selectedDate,
  onSelectDate,
}: DatePickerGridProps) {
  const days = useMemo(() => buildNext7Days(), []);

  return (
    <div className="space-y-2">
      <div className="flex justify-between items-center">
        <label className="text-xs uppercase tracking-wider font-bold text-[#2D1F18] flex items-center gap-1.5">
          <CalendarDays className="w-4 h-4 text-emerald-800" />
          <span>Select New Date</span>
        </label>
        <span className="text-[11px] text-[#7A6E65] font-medium">Next 7 days</span>
      </div>

      <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
        {days.map((slot) => {
          const isSelected = selectedDate === slot.dateStr;
          return (
            <button
              key={slot.dateStr}
              type="button"
              onClick={() => onSelectDate(slot.dateStr)}
              className={`relative rounded-2xl p-2.5 flex flex-col items-center justify-center text-center transition active:scale-95 cursor-pointer ${
                isSelected
                  ? 'bg-[#1c3a13] border-2 border-[#1c3a13] shadow-md'
                  : 'bg-white border border-[#EADFD5] hover:border-[#1c3a13] shadow-xs'
              }`}
            >
              {slot.status === 'fast' && isSelected && (
                <div className="absolute -top-2 bg-[#D4F6A2] text-[#1c3a13] text-[9px] font-extrabold px-2 rounded-full uppercase tracking-tighter">
                  FAST
                </div>
              )}
              <span className={`text-[11px] font-medium ${isSelected ? 'text-[#D4F6A2] font-bold' : 'text-[#7A6E65]'}`}>
                {slot.dayLabel}
              </span>
              <span className={`text-base font-bold mt-0.5 ${isSelected ? 'text-white font-extrabold' : 'text-[#2D1F18]'}`}>
                {slot.dayNumber}
              </span>
              <span className={`text-[9px] font-bold mt-1 ${isSelected ? 'text-[#D4F6A2]' : 'text-emerald-800'}`}>
                {slot.statusLabel}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
