import { NativeConnection } from '@temporalio/worker';
import { config } from './config';
import { createWorker } from './worker-runtime';

async function main(): Promise<void> {
  const connection = await NativeConnection.connect({ address: config.temporalAddress });
  const worker = await createWorker(connection);

  console.log(`Worker polling task queue "${config.taskQueue}" on ${config.temporalAddress}`);
  await worker.run();
}

main().catch((err) => {
  console.error('Worker failed to start:', err);
  process.exit(1);
});
