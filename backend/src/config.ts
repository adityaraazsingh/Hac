const port = Number(process.env.PORT ?? 3001);

export const config = {
  /** Port the Express API (and the mock supplier endpoints) listen on. */
  port,
  /**
   * Address of the Temporal frontend service. Read lazily so a script can start
   * an in-memory server first and point the backend at it.
   */
  get temporalAddress(): string {
    return process.env.TEMPORAL_ADDRESS ?? '127.0.0.1:7233';
  },
  taskQueue: process.env.TEMPORAL_TASK_QUEUE ?? 'hotel-search',
};

/**
 * Base URL the activities call for supplier data. Read lazily so tests can point
 * the activities at an ephemeral mock server.
 */
export function supplierBaseUrl(): string {
  return process.env.SUPPLIER_BASE_URL ?? `http://127.0.0.1:${config.port}`;
}
