/** The first operator account, with a password generated for this run by test-support/globalSetup.js. */
export const operator = {
  email: process.env.SENTINEL_ADMIN_EMAIL as string,
  password: process.env.SENTINEL_ADMIN_PASSWORD as string,
};
