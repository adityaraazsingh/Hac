import { randomUUID } from 'node:crypto';
import { Client } from '@temporalio/client';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { config } from './config';
import {
  BEHAVIORS,
  behaviors,
  createSupplierRouter,
  resetMockSuppliers,
  setBehavior,
  type SupplierBehavior,
} from './suppliers';
import type { SupplierName } from './types';
import { hotelSearchWorkflow } from './workflows';

interface ParsedSearch {
  request: { city: string; checkIn: string; checkOut: string };
  requestId: string;
}

function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

function workflowIdFor(requestId: string): string {
  return `hotel-search-${requestId}`;
}

function parseSearchQuery(req: Request): ParsedSearch | { error: string } {
  const city = typeof req.query.city === 'string' ? req.query.city.trim() : '';
  const checkIn = typeof req.query.checkIn === 'string' ? req.query.checkIn : '';
  const checkOut = typeof req.query.checkOut === 'string' ? req.query.checkOut : '';

  if (!city) return { error: 'city is required' };
  if (!isIsoDate(checkIn) || !isIsoDate(checkOut)) return { error: 'checkIn and checkOut must be YYYY-MM-DD dates' };
  if (checkOut <= checkIn) return { error: 'checkOut must be after checkIn' };

  // The client may supply its own id so it can cancel the search later.
  const provided = typeof req.query.requestId === 'string' ? req.query.requestId.trim() : '';
  const requestId = /^[A-Za-z0-9-]{8,64}$/.test(provided) ? provided : randomUUID();

  return { request: { city, checkIn, checkOut }, requestId };
}

function causes(err: unknown): unknown[] {
  const chain: unknown[] = [];
  let current: unknown = err;
  for (let depth = 0; current && depth < 5; depth++) {
    chain.push(current);
    current = current instanceof Error ? (current as { cause?: unknown }).cause : undefined;
  }
  return chain;
}

/** Joins the error and its causes, so the client sees the supplier failure, not just "Workflow execution failed". */
function describeError(err: unknown): string {
  const messages = causes(err)
    .map((cause) => (cause instanceof Error ? cause.message : String(cause)))
    .filter((message, index, all) => message && all.indexOf(message) === index);
  return messages.join(' - ') || 'Search failed';
}

function isCanceledWorkflow(err: unknown): boolean {
  return causes(err).some((cause) => (cause as Error)?.name === 'CancelledFailure');
}

export function createApp(client: Client): Express {
  const app = express();
  app.use(express.json());
  app.use(createSupplierRouter());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, temporalAddress: config.temporalAddress, taskQueue: config.taskQueue });
  });

  // --- Demo controls for the mock suppliers ---------------------------------
  app.get('/api/mock-behavior', (_req, res) => {
    res.json({ behaviors });
  });

  app.post('/api/mock-behavior', (req, res) => {
    const supplier = req.body?.supplier as SupplierName | undefined;
    const behavior = req.body?.behavior as SupplierBehavior | undefined;

    if ((supplier !== 'A' && supplier !== 'B') || !behavior || !BEHAVIORS.includes(behavior)) {
      res.status(400).json({ error: `body must be { supplier: "A" | "B", behavior: ${BEHAVIORS.join(' | ')} }` });
      return;
    }

    setBehavior(supplier, behavior);
    res.json({ behaviors });
  });

  app.post('/api/mock-behavior/reset', (_req, res) => {
    resetMockSuppliers();
    res.json({ behaviors });
  });

  // --- Hotel search ---------------------------------------------------------
  app.get('/api/search-hotels', async (req, res) => {
    const parsed = parseSearchQuery(req);
    if ('error' in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const workflowId = workflowIdFor(parsed.requestId);
    try {
      const result = await client.workflow.execute(hotelSearchWorkflow, {
        taskQueue: config.taskQueue,
        workflowId,
        workflowExecutionTimeout: '1 minute',
        args: [parsed.request],
      });
      res.json({ requestId: parsed.requestId, workflowId, ...result });
    } catch (err) {
      const canceled = isCanceledWorkflow(err);
      res.status(canceled ? 409 : 502).json({
        requestId: parsed.requestId,
        workflowId,
        error: canceled ? 'Search was cancelled' : describeError(err),
      });
    }
  });

  // Cancel an in-flight search: the workflow stops and its activities are cancelled.
  app.post('/api/search-hotels/:requestId/cancel', async (req, res) => {
    const requestId = req.params.requestId;
    if (!/^[A-Za-z0-9-]{8,64}$/.test(requestId)) {
      res.status(400).json({ error: 'invalid requestId' });
      return;
    }

    try {
      const handle = client.workflow.getHandle(workflowIdFor(requestId));
      await handle.cancel();
      res.status(202).json({ requestId, canceled: true });
    } catch (err) {
      res.status(404).json({ error: `No running search for that requestId (${describeError(err)})` });
    }
  });

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ error: err.message });
  });

  return app;
}
