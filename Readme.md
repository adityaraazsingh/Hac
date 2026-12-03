# Hotel Rate Comparator

A small full-stack hotel search app. You pick a city and dates, two mock supplier APIs are queried **in parallel by a Temporal workflow**, and the page shows the cheapest rate. The original assignment brief is kept in [ASSIGNMENT.md](./ASSIGNMENT.md).

## How it works

```
Browser (React + Vite, :5173)
  └─ GET /api/search-hotels?city&checkIn&checkOut&requestId
      └─ Express API (:3001)
          └─ Temporal workflow: hotelSearchWorkflow
              ├─ activity fetchSupplierHotels("A") ──┐ in parallel
              └─ activity fetchSupplierHotels("B") ──┘
          ◀─ bestRate + per-supplier status
      ◀─ JSON result
```

Workflow behaviour:

| Rule | Implementation |
| --- | --- |
| Query both suppliers at once | Two activities started with `Promise.all` |
| Slow supplier doesn't block the search | Each call races a 5 s workflow timer; the loser's activity is cancelled (`CancellationScope`) |
| Transient supplier errors | Activity retry policy: 3 attempts, 100 ms initial backoff, coefficient 2 |
| Cheapest rate wins | `pickBestRate` sorts by price; ties prefer supplier A, then hotel ID (deterministic) |
| One supplier fails | Result comes from the other supplier |
| Both suppliers fail | Workflow throws `ApplicationFailure` (`AllSuppliersFailed`), API returns HTTP 502 |
| Both return nothing | Result `bestRate: null`, message `No hotels found` |
| User cancels | `POST /api/search-hotels/:requestId/cancel` cancels the workflow; in-flight activities are cancelled too |

## Prerequisites

- Node.js 20 or newer (developed on Node 25)
- A Temporal server: `npm run backend` starts an in-memory one, so nothing else is required to run the backend. The Temporal CLI is only needed if you prefer `npm run dev` / `npm run dev:worker` against a standalone dev server.

Install the CLI with one of the official options:

- macOS: `brew install temporal`
- Windows / Linux: download the archive for your platform from <https://docs.temporal.io/cli/setup-cli>, extract it and add `temporal` to `PATH`
- Docker (no local install): `docker run --rm -p 7233:7233 -p 8233:8233 temporalio/temporal server start-dev --ip 0.0.0.0`

## Setup

Install dependencies once:

```bash
npm install
```

### Backend in one command

```bash
npm run backend
```

That single process starts everything the API needs:

1. an in-memory Temporal server (no Temporal CLI install needed; its binary is downloaded on the first run), unless `TEMPORAL_ADDRESS` is already set,
2. the Express API + mock suppliers on <http://127.0.0.1:3001>,
3. the Temporal worker polling the `hotel-search` task queue.

`Ctrl+C` stops the worker, the API and the in-memory server. Check it is up with
`curl http://127.0.0.1:3001/api/health`.

Already running your own Temporal server (`temporal server start-dev`, Web UI on <http://localhost:8233>)?
Start the backend with `TEMPORAL_ADDRESS=127.0.0.1:7233 npm run backend` and no in-memory server is started.

### Frontend

In a second terminal:

```bash
npm run dev:frontend
```

Open <http://localhost:5173>.

### All three processes together

```bash
npm run dev
```

This runs the API, the Temporal worker and Vite in one terminal (`concurrently`), but it needs a Temporal
server already running — start one with `temporal server start-dev` first, or export `TEMPORAL_ADDRESS`.

Each piece also has its own script:

```bash
npm run dev:backend    # Express API + mock suppliers on :3001 (needs a Temporal server)
npm run dev:worker     # Temporal worker (needs a Temporal server)
npm run dev:frontend   # Vite dev server on :5173
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `TEMPORAL_ADDRESS` | `127.0.0.1:7233` | Temporal frontend address |
| `TEMPORAL_TASK_QUEUE` | `hotel-search` | Task queue used by worker and API |
| `PORT` | `3001` | API + mock supplier port |
| `SUPPLIER_BASE_URL` | `http://127.0.0.1:$PORT` | Where activities call suppliers |
| `MOCK_SLOW_DELAY_MS` | `8000` | Delay used by the `slow` mock behavior |

## API

| Endpoint | Description |
| --- | --- |
| `GET /api/search-hotels?city=&checkIn=&checkOut=&requestId=` | Runs the workflow and returns `{ requestId, workflowId, bestRate, message, suppliers }`. `requestId` is optional (the API generates one if missing); pass your own so you can cancel. |
| `POST /api/search-hotels/:requestId/cancel` | Cancels the running search (`202`), `404` if it already finished |
| `GET /supplierA/hotels`, `GET /supplierB/hotels` | Mock supplier APIs (`city`, `checkIn`, `checkOut` required) |
| `GET /api/mock-behavior` | Shows the current mock behavior per supplier |
| `POST /api/mock-behavior` | Sets it, body `{ "supplier": "A", "behavior": "slow" }` |
| `POST /api/mock-behavior/reset` | Restores both suppliers to `ok` |

### Demo the supplier failure modes

No code changes needed; flip a supplier's behavior while the app is running:

```bash
# Supplier A goes quiet - the search still returns B's rate after the 5 s deadline
curl -X POST localhost:3001/api/mock-behavior -H "content-type: application/json" \
  -d '{"supplier":"A","behavior":"slow"}'

# Supplier B errors - the search still returns A's rate
curl -X POST localhost:3001/api/mock-behavior -H "content-type: application/json" \
  -d '{"supplier":"B","behavior":"error"}'

# Both fail - the page shows "Both suppliers failed" (HTTP 502)
curl -X POST localhost:3001/api/mock-behavior -H "content-type: application/json" \
  -d '{"supplier":"A","behavior":"error"}'
```

Available behaviors: `ok`, `empty`, `slow` (8 s), `error` (HTTP 500), `flaky` (fails twice, then succeeds). A single request can also override with `?behavior=empty`.

## Tests

```bash
npm test
```

| Scenario | Test |
| --- | --- |
| Supplier A cheaper | `workflow.test.ts` → returns supplier A when A is cheaper |
| Supplier B cheaper | `workflow.test.ts` → returns supplier B when B is cheaper |
| Both same rate | `workflow.test.ts` → picks supplier A deterministically |
| A fails, B succeeds | `workflow.test.ts` → falls back to supplier B when A fails |
| Both fail | `workflow.test.ts` → fails the workflow when both suppliers fail |
| One returns empty | `workflow.test.ts` → uses the other supplier |
| Both return empty | `workflow.test.ts` → reports "No hotels found" |
| Supplier slower than 5 s | `workflow.test.ts` → cancels the slow supplier and proceeds |
| Supplier fails 2x, then succeeds | `workflow.test.ts` → succeeds within the retry policy |
| User cancels mid-request | `workflow.test.ts` → workflow ends in `CANCELLED` |
| Tie-breaking and multi-hotel comparison | `selection.test.ts` (unit) |
| Supplier HTTP behaviors | `suppliers.test.ts` (supertest) |

The workflow tests use `@temporalio/testing`, which starts a local Temporal test server (downloaded on first run), so the Temporal CLI is not needed for `npm test`. Jest runs with `--experimental-vm-modules` because the worker bundles workflows as ESM.

## Project structure

```
backend/
  src/
    app.ts          Express app: search, cancel, mock-behavior
    server.ts       API entry point (connects to Temporal)
    worker.ts       Temporal worker entry point
    worker-runtime.ts  Worker factory shared by worker.ts and dev.ts
    dev.ts          One-command backend: in-memory Temporal + API + worker
    workflows.ts    hotelSearchWorkflow: parallel fetch, deadline, selection
    activities.ts   fetchSupplierHotels (HTTP, retries, cancellation)
    suppliers.ts    mock supplier endpoints + behavior switches
    selection.ts    deterministic cheapest-rate rule
    types.ts        shared request/result types
  test/             unit, supplier endpoint and workflow tests
frontend/
  src/App.tsx       search form, loading, result, error, cancel
```

## Assumptions and limitations

- Both suppliers are mocked by the same Express app; prices come from a deterministic hash of supplier + city + dates, so the same search returns the same rates.
- The in-memory server started by `npm run backend` is the Temporal test server: state lives in memory (searches do not survive a restart) and it has no Web UI. Point `TEMPORAL_ADDRESS` at `temporal server start-dev` when you want the UI or a persistent-ish history.
- The deadline is a workflow timer, so a slow supplier is abandoned after 5 seconds of workflow time even if its HTTP request is still open.
- Cancelling is cooperative: the API cancels the workflow, the workflow cancels its activities, and activities abort their HTTP calls. The abandoned supplier HTTP request is left to the mock server to finish.
- `flaky` counters are in memory and shared by all searches.
- No authentication, persistence or rate limiting; this is a demo, not a production booking system.
