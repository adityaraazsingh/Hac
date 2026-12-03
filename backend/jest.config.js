/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  // Workflow tests boot a local Temporal test server, so give them room.
  testTimeout: 40_000,
};
