export type SupplierName = 'A' | 'B';

export interface SearchRequest {
  city: string;
  /** ISO date, e.g. 2026-01-15 */
  checkIn: string;
  /** ISO date, e.g. 2026-01-18 */
  checkOut: string;
}

export interface HotelRate {
  hotelId: string;
  name: string;
  price: number;
  supplier: SupplierName;
}

export interface SupplierOutcome {
  supplier: SupplierName;
  status: 'ok' | 'failed';
  hotelCount: number;
  error?: string;
}

export interface SearchResult {
  /** Cheapest rate across both suppliers, or null when nothing is available. */
  bestRate: HotelRate | null;
  message: string;
  suppliers: SupplierOutcome[];
}
