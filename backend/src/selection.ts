import type { HotelRate } from './types';

/**
 * Cheapest rate wins. Ties are broken deterministically: supplier A before B,
 * then by hotelId, so the same input always yields the same answer.
 */
export function pickBestRate(rates: HotelRate[]): HotelRate | null {
  if (rates.length === 0) return null;

  return [...rates].sort(
    (a, b) =>
      a.price - b.price ||
      a.supplier.localeCompare(b.supplier) ||
      a.hotelId.localeCompare(b.hotelId),
  )[0];
}
