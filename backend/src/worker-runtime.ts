import { NativeConnection, Worker } from '@temporalio/worker';
import * as activities from './activities';
import { config } from './config';

/**
 * Creates the hotel-search worker. Shared by the standalone worker entry point
 * (`worker.ts`) and the single-process dev entry point (`dev.ts`).
 */
export async function createWorker(connection: NativeConnection): Promise<Worker> {
  return Worker.create({
    connection,
    namespace: 'default',
    taskQueue: config.taskQueue,
    workflowsPath: require.resolve('./workflows'),
    activities,
  });
}
