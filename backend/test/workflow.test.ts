import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import * as activities from '../src/activities';
import type { SearchResult } from '../src/types';
import { hotelSearchWorkflow } from '../src/workflows';

jest.setTimeout(60_000);

const taskQueue = 'test-hotel-search';
const search = { city: 'Lisbon', checkIn: '2026-04-10', checkOut: '2026-04-13' };

type Supplier = 'A' | 'B';
type FakeHandler = (call: number, init?: RequestInit) => Promise<Response> | Response;

const realFetch = global.fetch;

let env: TestWorkflowEnvironment;
let worker: Worker;
let sequence = 0;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function hotel(supplier: Supplier, price: number) {
  return { hotelId: `${supplier}-1`, name: `${supplier} Hotel`, price };
}

const calls: Record<Supplier, number> = { A: 0, B: 0 };

/** Replaces the supplier HTTP calls used by the activity. Unstubbed suppliers return one cheap hotel. */
function stubSuppliers(handlers: Partial<Record<Supplier, FakeHandler>>): void {
  calls.A = 0;
  calls.B = 0;
  global.fetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const supplier: Supplier = url.pathname.includes('supplierB') ? 'B' : 'A';
    calls[supplier] += 1;
    return handlers[supplier]
      ? handlers[supplier]!(calls[supplier], init)
      : jsonResponse({ supplier, hotels: [hotel(supplier, 100)] });
  }) as unknown as typeof fetch;
}

/** A supplier that accepts the request and never answers. */
const hang: FakeHandler = (_call, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('request aborted')));
  });

function runSearch(): Promise<SearchResult> {
  return worker.runUntil<SearchResult>(() =>
    env.client.workflow.execute(hotelSearchWorkflow, {
      taskQueue,
      workflowId: `hotel-search-test-${++sequence}`,
      args: [search],
    }),
  );
}

function causeOf(err: unknown): Error & { cause?: Error } {
  return err as Error & { cause?: Error };
}

beforeAll(async () => {
  env = await TestWorkflowEnvironment.createLocal();
}, 120_000);

// A worker can only be run once, so each test gets its own (the workflow bundle is cached).
beforeEach(async () => {
  worker = await Worker.create({
    connection: env.nativeConnection,
    taskQueue,
    workflowsPath: require.resolve('../src/workflows'),
    activities,
  });
}, 60_000);

afterAll(async () => {
  await env?.teardown();
});

afterEach(() => {
  global.fetch = realFetch;
});

describe('hotelSearchWorkflow', () => {
  it('returns supplier A when A is cheaper', async () => {
    stubSuppliers({
      A: () => jsonResponse({ hotels: [hotel('A', 120)] }),
      B: () => jsonResponse({ hotels: [hotel('B', 190)] }),
    });

    const result = await runSearch();

    expect(result.bestRate).toMatchObject({ price: 120, supplier: 'A' });
    expect(result.suppliers).toEqual([
      expect.objectContaining({ supplier: 'A', status: 'ok', hotelCount: 1 }),
      expect.objectContaining({ supplier: 'B', status: 'ok', hotelCount: 1 }),
    ]);
  });

  it('returns supplier B when B is cheaper', async () => {
    stubSuppliers({
      A: () => jsonResponse({ hotels: [hotel('A', 210)] }),
      B: () => jsonResponse({ hotels: [hotel('B', 165)] }),
    });

    const result = await runSearch();

    expect(result.bestRate).toMatchObject({ price: 165, supplier: 'B' });
  });

  it('picks supplier A deterministically when both return the same rate', async () => {
    stubSuppliers({
      A: () => jsonResponse({ hotels: [hotel('A', 150)] }),
      B: () => jsonResponse({ hotels: [hotel('B', 150)] }),
    });

    const result = await runSearch();

    expect(result.bestRate).toMatchObject({ price: 150, supplier: 'A' });
  });

  it('falls back to supplier B when A fails', async () => {
    stubSuppliers({
      A: () => jsonResponse({ error: 'supplier A is down' }, 500),
      B: () => jsonResponse({ hotels: [hotel('B', 175)] }),
    });

    const result = await runSearch();

    expect(result.bestRate).toMatchObject({ supplier: 'B', price: 175 });
    expect(result.suppliers[0]).toMatchObject({ supplier: 'A', status: 'failed' });
  });

  it('fails the workflow when both suppliers fail', async () => {
    stubSuppliers({
      A: () => jsonResponse({ error: 'A down' }, 500),
      B: () => jsonResponse({ error: 'B down' }, 500),
    });

    const error = causeOf(await runSearch().catch((err: unknown) => err));

    expect(error.name).toBe('WorkflowFailedError');
    expect(error.cause?.message).toMatch(/Both suppliers failed/);
    // The retry policy was honoured before giving up: 3 attempts per supplier.
    expect(calls).toEqual({ A: 3, B: 3 });
  });

  it('uses the other supplier when one returns no hotels', async () => {
    stubSuppliers({
      A: () => jsonResponse({ hotels: [] }),
      B: () => jsonResponse({ hotels: [hotel('B', 140)] }),
    });

    const result = await runSearch();

    expect(result.bestRate).toMatchObject({ supplier: 'B', price: 140 });
    expect(result.suppliers[0]).toMatchObject({ supplier: 'A', status: 'ok', hotelCount: 0 });
  });

  it('reports "No hotels found" when both suppliers return empty lists', async () => {
    stubSuppliers({
      A: () => jsonResponse({ hotels: [] }),
      B: () => jsonResponse({ hotels: [] }),
    });

    const result = await runSearch();

    expect(result.bestRate).toBeNull();
    expect(result.message).toBe('No hotels found');
  });

  it('cancels a supplier that takes longer than the deadline', async () => {
    stubSuppliers({
      A: hang,
      B: () => jsonResponse({ hotels: [hotel('B', 130)] }),
    });

    const startedAt = Date.now();
    const result = await runSearch();

    expect(result.bestRate).toMatchObject({ supplier: 'B', price: 130 });
    expect(result.suppliers[0]).toMatchObject({ supplier: 'A', status: 'failed' });
    expect(result.suppliers[0].error).toMatch(/no response within 5000 ms/);
    // The workflow did not wait for the hung supplier.
    expect(Date.now() - startedAt).toBeLessThan(9_000);
  });

  it('succeeds when the supplier fails twice and recovers on the retry', async () => {
    // A fails on attempts 1 and 2, succeeds on attempt 3.
    stubSuppliers({
      A: (call) =>
        call <= 2
          ? jsonResponse({ error: `attempt ${call} failed` }, 503)
          : jsonResponse({ hotels: [hotel('A', 95)] }),
      B: () => jsonResponse({ hotels: [hotel('B', 180)] }),
    });

    const result = await runSearch();

    expect(calls.A).toBe(3);
    expect(result.bestRate).toMatchObject({ supplier: 'A', price: 95 });
  });

  it('stops gracefully when the request is cancelled mid-flight', async () => {
    stubSuppliers({ A: hang, B: hang });

    const handle = await env.client.workflow.start(hotelSearchWorkflow, {
      taskQueue,
      workflowId: `hotel-search-test-cancel-${++sequence}`,
      args: [search],
    });

    await worker.runUntil(async () => {
      await handle.cancel();
      const error = causeOf(await handle.result().catch((err: unknown) => err));
      expect(error.name).toBe('WorkflowFailedError');
      expect(error.cause?.name).toBe('CancelledFailure');
    });

    const description = await handle.describe();
    expect(description.status.name).toBe('CANCELLED');
  });
});
