/**
 * Saat modülü. Üretimde gerçek saat; testte ve DM_DEV_TOOLS=1 iken ileri sarılabilir.
 * OTP süresi, oturum süreleri ve 30 günlük onay süreci aynı saati kullanır.
 * Süre hesapları sunucu saatine dayanır (sunucu saati NTP ile eşit kabul edilir, Tablo 2.4).
 */
import type { Clock } from '@dm/shared';

export interface ControllableClock extends Clock {
  advance(ms: number): Date;
  set(date: Date): void;
  reset(): void;
  offsetMs(): number;
}

export function createClock(): ControllableClock {
  let offset = 0;
  let fixed: number | null = null;
  return {
    now: () => new Date((fixed ?? Date.now()) + offset),
    advance(ms: number) {
      offset += ms;
      return this.now();
    },
    set(date: Date) {
      fixed = date.getTime();
      offset = 0;
    },
    reset() {
      offset = 0;
      fixed = null;
    },
    offsetMs: () => offset,
  };
}

/** Uygulama genelinde paylaşılan saat örneği */
export const clock = createClock();

export const MINUTE_MS = 60 * 1000;
export const DAY_MS = 24 * 60 * MINUTE_MS;

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * DAY_MS);
}

export function addMinutes(d: Date, minutes: number): Date {
  return new Date(d.getTime() + minutes * MINUTE_MS);
}
