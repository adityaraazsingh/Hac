export type SupplierName = 'A' | 'B';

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
  requestId: string;
  workflowId: string;
  bestRate: HotelRate | null;
  message: string;
  suppliers: SupplierOutcome[];
}
