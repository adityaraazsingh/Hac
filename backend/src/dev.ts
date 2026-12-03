import { Client, Connection } from '@temporalio/client';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { NativeConnection } from '@temporalio/worker';
import { createApp } from './app';
import { config } from './config';
import { createWorker } from './worker-runtime';

/**
 * Single-process dev entry point (`npm run dev` from `backend/`).
 *
 * Starts, in this order:
 *   1. an in-memory Temporal server (skipped when TEMPORAL_ADDRESS is set),
 *   2. the Express API + mock suppliers,
 *   3. the Temporal worker.
 *
 * Ctrl+C stops the worker, closes the API and tears the Temporal server down.
 */
async function main(): Promise<void> {
  let env: TestWorkflowEnvironment | undefined;

  if (process.env.TEMPORAL_ADDRESS) {
    console.log(`Using the Temporal server at ${process.env.TEMPORAL_ADDRESS}`);
  } else {
    env = await TestWorkflowEnvironment.createLocal();
    // Set it before anything reads config.temporalAddress; that value is read lazily.
    process.env.TEMPORAL_ADDRESS = env.address;
    console.log(`Started an in-memory Temporal server on ${env.address}`);
  }

  const connection = await Connection.connect({ address: config.temporalAddress });
  const client = new Client({ connection });

  const app = createApp(client);
  const server = app.listen(config.port);
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  console.log(`API + mock suppliers listening on http://127.0.0.1:${config.port}`);
  console.log(`Temporal: ${config.temporalAddress} (task queue "${config.taskQueue}")`);

  const nativeConnection = await NativeConnection.connect({ address: config.temporalAddress });
  const worker = await createWorker(nativeConnection);
  console.log(`Worker polling task queue "${config.taskQueue}"`);

  let stopping = false;
  const shutdown = async (code: number): Promise<void> => {
    if (stopping) return;
    stopping = true;
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);

    console.log('Shutting down...');
    await worker.shutdown();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await connection.close();
    await nativeConnection.close();
    await env?.teardown();
    process.exit(code);
  };
  const onSignal = (): void => {
    void shutdown(0);
  };

  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  // Resolves once the worker has been shut down.
  await worker.run();
  await shutdown(0);
}

main().catch((err) => {
  console.error('Failed to start the backend:', err);
  console.error(
    'If the in-memory Temporal server could not start, run `temporal server start-dev` and set TEMPORAL_ADDRESS.',
  );
  process.exit(1);
});
