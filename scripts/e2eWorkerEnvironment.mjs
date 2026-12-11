/**
 * Initialize the runner before journey collection or in-process Vite imports.
 * Only absent modes default; unsafe explicit modes refuse before either write.
 * @param {{ NODE_ENV?: string, BILLING_ENV?: string }} environment
 */
export function prepareE2eWorkerEnvironment(environment = process.env) {
  const { NODE_ENV, BILLING_ENV } = environment;
  if (NODE_ENV !== undefined && NODE_ENV !== "test") {
    throw new Error("E2E worker refuses a non-test NODE_ENV; use test or leave it unset");
  }
  if (BILLING_ENV !== undefined && BILLING_ENV !== "test") {
    throw new Error("E2E worker refuses a non-test BILLING_ENV; use test or leave it unset");
  }
  if (NODE_ENV === undefined) environment.NODE_ENV = "test";
  if (BILLING_ENV === undefined) environment.BILLING_ENV = "test";
}
