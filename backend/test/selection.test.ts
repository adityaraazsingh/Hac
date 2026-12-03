import { pickBestRate } from '../src/selection';
import type { HotelRate } from '../src/types';

const A = (price: number, hotelId = 'A-100'): HotelRate => ({
  hotelId,
  name: 'Supplier A Hotel',
  price,
  supplier: 'A',
});
const B = (price: number, hotelId = 'B-100'): HotelRate => ({
  hotelId,
  name: 'Supplier B Hotel',
  price,
  supplier: 'B',
});

describe('pickBestRate', () => {
  it('returns A when A is cheaper', () => {
    expect(pickBestRate([A(120), B(150)])?.supplier).toBe('A');
  });

  it('returns B when B is cheaper', () => {
    expect(pickBestRate([A(180), B(140)])?.supplier).toBe('B');
  });

  it('breaks a price tie in favour of supplier A', () => {
    expect(pickBestRate([A(150), B(150)])?.supplier).toBe('A');
    // Order of the input must not matter.
    expect(pickBestRate([B(150), A(150)])?.supplier).toBe('A');
  });

  it('compares every hotel, not just the first of each supplier', () => {
    expect(pickBestRate([A(200), A(90, 'A-101'), B(130)])?.hotelId).toBe('A-101');
  });

  it('returns null when there are no rates', () => {
    expect(pickBestRate([])).toBeNull();
  });
});
