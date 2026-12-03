import { useRef, useState, type FormEvent } from 'react';
import type { SearchResult } from './types';

type Status = 'idle' | 'loading' | 'success' | 'empty' | 'error';

function isoDate(daysFromToday: number): string {
  const date = new Date();
  date.setDate(date.getDate() + daysFromToday);
  return date.toISOString().slice(0, 10);
}

export default function App() {
  const [city, setCity] = useState('Lisbon');
  const [checkIn, setCheckIn] = useState(isoDate(7));
  const [checkOut, setCheckOut] = useState(isoDate(10));
  const [status, setStatus] = useState<Status>('idle');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activeRequest = useRef<{ requestId: string; controller: AbortController } | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    if (checkOut <= checkIn) {
      setStatus('error');
      setError('Check-out date must be after the check-in date.');
      return;
    }

    const requestId = crypto.randomUUID();
    const controller = new AbortController();
    activeRequest.current = { requestId, controller };

    setStatus('loading');
    setError(null);
    setResult(null);

    try {
      const params = new URLSearchParams({ city, checkIn, checkOut, requestId });
      const response = await fetch(`/api/search-hotels?${params.toString()}`, {
        signal: controller.signal,
      });
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload.error ?? `Search failed (HTTP ${response.status})`);
      }

      setResult(payload as SearchResult);
      setStatus(payload.bestRate ? 'success' : 'empty');
    } catch (err) {
      if (controller.signal.aborted) {
        setStatus('idle');
        setError('Search cancelled.');
      } else {
        setStatus('error');
        setError(err instanceof Error ? err.message : 'Something went wrong.');
      }
    } finally {
      if (activeRequest.current?.controller === controller) activeRequest.current = null;
    }
  }

  function handleCancel() {
    const active = activeRequest.current;
    if (!active) return;

    active.controller.abort();
    // Ask the backend to cancel the workflow as well; best effort.
    void fetch(`/api/search-hotels/${active.requestId}/cancel`, { method: 'POST' }).catch(() => undefined);
  }

  const loading = status === 'loading';

  return (
    <main className="page">
      <header>
        <h1>Hotel Rate Comparator</h1>
        <p className="subtitle">
          Rates from two suppliers, fetched in parallel by a Temporal workflow and compared for you.
        </p>
      </header>

      <form className="card" onSubmit={handleSubmit}>
        <label>
          City
          <input
            value={city}
            onChange={(event) => setCity(event.target.value)}
            placeholder="Lisbon"
            required
          />
        </label>
        <label>
          Check-in
          <input
            type="date"
            value={checkIn}
            onChange={(event) => setCheckIn(event.target.value)}
            required
          />
        </label>
        <label>
          Check-out
          <input
            type="date"
            value={checkOut}
            onChange={(event) => setCheckOut(event.target.value)}
            required
          />
        </label>

        <div className="actions">
          <button type="submit" disabled={loading}>
            {loading ? 'Searching...' : 'Search hotels'}
          </button>
          {loading && (
            <button type="button" className="secondary" onClick={handleCancel}>
              Cancel
            </button>
          )}
        </div>
      </form>

      {loading && (
        <section className="card status" aria-live="polite">
          <span className="spinner" aria-hidden="true" />
          Waiting for supplier A and supplier B...
        </section>
      )}

      {status === 'error' && error && (
        <section className="card error" role="alert">
          {error}
        </section>
      )}

      {status === 'empty' && (
        <section className="card status">
          <strong>No hotels found.</strong>
          <span>Try a different city or different dates.</span>
        </section>
      )}

      {status === 'success' && result?.bestRate && (
        <section className="card result">
          <h2>Best rate</h2>
          <dl>
            <dt>Hotel</dt>
            <dd>{result.bestRate.name}</dd>
            <dt>Price</dt>
            <dd>€{result.bestRate.price}</dd>
            <dt>Supplier</dt>
            <dd>Supplier {result.bestRate.supplier}</dd>
          </dl>
        </section>
      )}

      {result && (
        <section className="card suppliers">
          <h3>Supplier responses</h3>
          <ul>
            {result.suppliers.map((supplier) => (
              <li key={supplier.supplier}>
                <strong>Supplier {supplier.supplier}</strong>
                {supplier.status === 'ok'
                  ? ` - ${supplier.hotelCount} rate(s)`
                  : ` - failed: ${supplier.error ?? 'unknown error'}`}
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
