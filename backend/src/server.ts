import { Client, Connection } from '@temporalio/client';
import { createApp } from './app';
import { config } from './config';

async function main(): Promise<void> {
  const connection = await Connection.connect({ address: config.temporalAddress });
  const client = new Client({ connection });
  const app = createApp(client);

  app.listen(config.port, () => {
    console.log(`API + mock suppliers listening on http://127.0.0.1:${config.port}`);
    console.log(`Temporal: ${config.temporalAddress} (task queue "${config.taskQueue}")`);
  });
}

main().catch((err) => {
  console.error('Failed to start the API server:', err);
  console.error('Is Temporal running? Try: temporal server start-dev');
  process.exit(1);
});
