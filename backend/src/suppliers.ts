import { Router, type Request, type Response } from 'express';
import type { HotelRate, SupplierName } from './types';

export type SupplierBehavior = 'ok' | 'slow' | 'empty' | 'error' | 'flaky';

const BEHAVIORS: SupplierBehavior[] = ['ok', 'slow', 'empty', 'error', 'flaky'];

/** How long the "slow" behavior takes - well past the workflow's 5s deadline. */
const SLOW_DELAY_MS = Number(process.env.MOCK_SLOW_DELAY_MS ?? 8_000);
const FLAKY_FAILURES = 2;

export const behaviors: Record<SupplierName, SupplierBehavior> = { A: 'ok', B: 'ok' };
const flakyFailures: Record<SupplierName, number> = { A: 0, B: 0 };

const HOTEL_NAMES = [
  'Harbour View Inn',
  'Grand Meridian',
  'Riverside Suites',
  'The Copper Lantern',
  'Parkline Hotel',
  'Sunset Bay Resort',
];

/** Stable hash so the same search always returns the same mock hotels. */
function hash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function buildHotels(supplier: SupplierName, city: string, checkIn: string, checkOut: string): HotelRate[] {
  const seed = hash(`${supplier}|${city}|${checkIn}|${checkOut}`.toLowerCase());
  const count = 1 + (seed % 3);

  return Array.from({ length: count }, (_, i) => ({
    hotelId: `${supplier}-${100 + i}`,
    name: HOTEL_NAMES[(seed + i) % HOTEL_NAMES.length],
    price: 75 + (hash(`${seed}:${i}`) % 90),
    supplier,
  }));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

async function handleSupplier(supplier: SupplierName, req: Request, res: Response): Promise<void> {
  const city = readString(req.query.city);
  const checkIn = readString(req.query.checkIn);
  const checkOut = readString(req.query.checkOut);

  if (!city || !checkIn || !checkOut) {
    res.status(400).json({ error: 'city, checkIn and checkOut are required' });
    return;
  }

  // `?behavior=` lets a single request override the configured behavior (handy for demos).
  const requested = readString(req.query.behavior) as SupplierBehavior;
  const behavior = BEHAVIORS.includes(requested) ? requested : behaviors[supplier];

  if (behavior === 'slow') await delay(SLOW_DELAY_MS);
  if (behavior === 'error') {
    res.status(500).json({ error: `Supplier ${supplier} is unavailable` });
    return;
  }
  if (behavior === 'flaky') {
    flakyFailures[supplier] += 1;
    if (flakyFailures[supplier] <= FLAKY_FAILURES) {
      res.status(503).json({
        error: `Supplier ${supplier} temporarily unavailable (failure ${flakyFailures[supplier]})`,
      });
      return;
    }
  }
  if (behavior === 'empty') {
    res.json({ supplier, hotels: [] });
    return;
  }

  res.json({ supplier, hotels: buildHotels(supplier, city, checkIn, checkOut) });
}

/** GET /supplierA/hotels and GET /supplierB/hotels */
export function createSupplierRouter(): Router {
  const router = Router();
  router.get('/supplierA/hotels', (req, res) => void handleSupplier('A', req, res));
  router.get('/supplierB/hotels', (req, res) => void handleSupplier('B', req, res));
  return router;
}

export function setBehavior(supplier: SupplierName, behavior: SupplierBehavior): void {
  behaviors[supplier] = behavior;
  flakyFailures[supplier] = 0;
}

export function resetMockSuppliers(): void {
  behaviors.A = 'ok';
  behaviors.B = 'ok';
  flakyFailures.A = 0;
  flakyFailures.B = 0;
}

export { BEHAVIORS };
