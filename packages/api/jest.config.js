module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  testMatch: ["**/__tests__/**/*.test.ts"],
  globalSetup: "<rootDir>/../../test-support/globalSetup.js",
  setupFilesAfterEnv: ["<rootDir>/src/__tests__/setup.ts"],
  testPathIgnorePatterns: ["/node_modules/", "/dist/", "setup.ts"],
  collectCoverageFrom: ["src/**/*.ts", "!src/**/__tests__/**"],
  maxWorkers: 1,
};
