import { ApplicationFailure, Context } from '@temporalio/activity';
import { supplierBaseUrl } from './config';
import type { HotelRate, SearchRequest, SupplierName } from './types';

export interface SupplierQuery extends SearchRequest {
  supplier: SupplierName;
}

export interface SupplierQuote {
  supplier: SupplierName;
  hotels: HotelRate[];
}

/** Per-attempt HTTP timeout. Kept below the workflow deadline so a hung supplier is retried. */
const HTTP_TIMEOUT_MS = 4_000;

/**
 * Activity: fetch the hotel list from one supplier.
 * Failures are surfaced as ApplicationFailure so the worker's retry policy applies.
 */
export async function fetchSupplierHotels(query: SupplierQuery): Promise<SupplierQuote> {
  const url = new URL(`${supplierBaseUrl()}/supplier${query.supplier}/hotels`);
  url.searchParams.set('city', query.city);
  url.searchParams.set('checkIn', query.checkIn);
  url.searchParams.set('checkOut', query.checkOut);

  // Abort if the HTTP call is too slow *or* Temporal cancels the activity.
  const signal = AbortSignal.any([
    AbortSignal.timeout(HTTP_TIMEOUT_MS),
    Context.current().cancellationSignal,
  ]);

  let response: Response;
  try {
    response = await fetch(url, { signal });
  } catch (err) {
    throw ApplicationFailure.create({
      type: 'SupplierUnreachable',
      message: `Supplier ${query.supplier} request failed: ${(err as Error).message}`,
    });
  }

  if (!response.ok) {
    throw ApplicationFailure.create({
      type: 'SupplierHttpError',
      message: `Supplier ${query.supplier} responded with HTTP ${response.status}`,
      // Client errors will not fix themselves; server errors are worth retrying.
      nonRetryable: response.status >= 400 && response.status < 500,
    });
  }

  const body = (await response.json()) as { hotels?: Omit<HotelRate, 'supplier'>[] };
  const hotels = (body.hotels ?? []).map((hotel) => ({ ...hotel, supplier: query.supplier }));

  return { supplier: query.supplier, hotels };
}
