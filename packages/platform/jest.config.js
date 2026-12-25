module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  setupFiles: ["<rootDir>/../../test-support/noInternet.js"],
  testMatch: ["**/__tests__/**/*.test.ts"],
  testPathIgnorePatterns: ["/node_modules/", "/dist/"],
  globalSetup: "<rootDir>/../../test-support/globalSetup.js",
  maxWorkers: 1,
  collectCoverageFrom: ["src/**/*.ts", "!src/**/__tests__/**"],
};
