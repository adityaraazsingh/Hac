process.env.MOCK_SLOW_DELAY_MS = '300';

import express from 'express';
import request from 'supertest';
import { createSupplierRouter, resetMockSuppliers, setBehavior } from '../src/suppliers';

const app = express().use(createSupplierRouter());
const query = { city: 'Lisbon', checkIn: '2026-04-10', checkOut: '2026-04-13' };

beforeEach(() => resetMockSuppliers());

describe('GET /supplierA/hotels', () => {
  it('returns priced hotels for the requested stay', async () => {
    const res = await request(app).get('/supplierA/hotels').query(query).expect(200);

    expect(res.body.hotels.length).toBeGreaterThan(0);
    for (const hotel of res.body.hotels) {
      expect(hotel).toEqual(
        expect.objectContaining({
          hotelId: expect.any(String),
          name: expect.any(String),
          price: expect.any(Number),
        }),
      );
    }
  });

  it('is deterministic for the same search', async () => {
    const first = await request(app).get('/supplierA/hotels').query(query);
    const second = await request(app).get('/supplierA/hotels').query(query);
    expect(second.body).toEqual(first.body);
  });

  it('rejects requests without search parameters', async () => {
    await request(app).get('/supplierA/hotels').expect(400);
  });
});

describe('configurable supplier behavior', () => {
  it('returns an empty list in "empty" mode', async () => {
    setBehavior('A', 'empty');
    const res = await request(app).get('/supplierA/hotels').query(query).expect(200);
    expect(res.body.hotels).toEqual([]);
  });

  it('returns HTTP 500 in "error" mode', async () => {
    setBehavior('A', 'error');
    await request(app).get('/supplierA/hotels').query(query).expect(500);
  });

  it('responds late in "slow" mode', async () => {
    setBehavior('A', 'slow');
    const startedAt = Date.now();
    const res = await request(app).get('/supplierA/hotels').query(query).expect(200);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(250);
    expect(res.body.hotels.length).toBeGreaterThan(0);
  });

  it('fails twice then succeeds in "flaky" mode', async () => {
    setBehavior('A', 'flaky');
    await request(app).get('/supplierA/hotels').query(query).expect(503);
    await request(app).get('/supplierA/hotels').query(query).expect(503);
    const res = await request(app).get('/supplierA/hotels').query(query).expect(200);
    expect(res.body.hotels.length).toBeGreaterThan(0);
  });

  it('accepts a per-request behavior override', async () => {
    const empty = await request(app).get('/supplierA/hotels').query({ ...query, behavior: 'empty' }).expect(200);
    expect(empty.body.hotels).toEqual([]);
    // The supplier's configured behavior is untouched.
    const normal = await request(app).get('/supplierA/hotels').query(query).expect(200);
    expect(normal.body.hotels.length).toBeGreaterThan(0);
  });
});
