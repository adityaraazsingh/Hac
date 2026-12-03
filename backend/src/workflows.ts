import { ApplicationFailure } from '@temporalio/common';
import { CancellationScope, isCancellation, log, proxyActivities, sleep } from '@temporalio/workflow';
import type * as activities from './activities';
import { pickBestRate } from './selection';
import type { HotelRate, SearchRequest, SearchResult, SupplierName, SupplierOutcome } from './types';

/** A supplier that has not answered within this window is abandoned. */
export const SUPPLIER_DEADLINE_MS = 5_000;

const { fetchSupplierHotels } = proxyActivities<typeof activities>({
  startToCloseTimeout: '10 seconds',
  // Three attempts: a supplier that fails twice still succeeds on the third try.
  retry: {
    maximumAttempts: 3,
    initialInterval: '100 milliseconds',
    backoffCoefficient: 2,
    maximumInterval: '1 second',
  },
});

type Attempt = { status: 'ok'; hotels: HotelRate[] } | { status: 'failed'; error: string };

const TIMED_OUT = 'timed-out';

/** ActivityFailure keeps the useful message on its cause ("Supplier A responded with HTTP 500"). */
function failureMessage(err: unknown): string {
  const cause = (err as { cause?: unknown })?.cause;
  if (cause instanceof Error && cause.message) return cause.message;
  return err instanceof Error ? err.message : String(err);
}

/**
 * Fetch one supplier, giving up after SUPPLIER_DEADLINE_MS. The pending activity
 * is cancelled so a slow supplier does not hold the search open.
 */
async function fetchWithinDeadline(supplier: SupplierName, request: SearchRequest): Promise<Attempt> {
  const scope = new CancellationScope();
  const pending: Promise<Attempt> = scope.run(() => fetchSupplierHotels({ ...request, supplier })).then(
    (quote) => ({ status: 'ok' as const, hotels: quote.hotels }),
    (err: unknown): Attempt => {
      // Never swallow workflow cancellation - let it propagate.
      if (isCancellation(err)) throw err;
      return { status: 'failed', error: failureMessage(err) };
    },
  );

  const outcome = await Promise.race([
    pending,
    sleep(SUPPLIER_DEADLINE_MS).then(() => TIMED_OUT as typeof TIMED_OUT),
  ]);

  if (outcome === TIMED_OUT) {
    pending.catch(() => undefined); // cancellation rejection is expected
    scope.cancel();
    return { status: 'failed', error: `no response within ${SUPPLIER_DEADLINE_MS} ms` };
  }

  return outcome;
}

export async function hotelSearchWorkflow(request: SearchRequest): Promise<SearchResult> {
  log.info('hotel search started', { ...request });

  // Supplier A and B are queried in parallel.
  const [a, b] = await Promise.all([
    fetchWithinDeadline('A', request),
    fetchWithinDeadline('B', request),
  ]);

  const attempts: Record<SupplierName, Attempt> = { A: a, B: b };
  const suppliers: SupplierOutcome[] = (['A', 'B'] as SupplierName[]).map((supplier) => {
    const attempt = attempts[supplier];
    return attempt.status === 'ok'
      ? { supplier, status: 'ok', hotelCount: attempt.hotels.length }
      : { supplier, status: 'failed', hotelCount: 0, error: attempt.error };
  });

  const rates = [...(a.status === 'ok' ? a.hotels : []), ...(b.status === 'ok' ? b.hotels : [])];

  if (rates.length === 0) {
    const failed = suppliers.filter((supplier) => supplier.status === 'failed');
    if (failed.length === suppliers.length) {
      throw ApplicationFailure.create({
        type: 'AllSuppliersFailed',
        nonRetryable: true,
        message: `Both suppliers failed (${failed.map((s) => `${s.supplier}: ${s.error}`).join('; ')})`,
      });
    }
    return { bestRate: null, message: 'No hotels found', suppliers };
  }

  const bestRate = pickBestRate(rates)!;
  log.info('best rate selected', { ...bestRate });
  return { bestRate, message: `Best rate found at ${bestRate.name}`, suppliers };
}
