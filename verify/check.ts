import fc from "fast-check";

/** Fixed seed so `pnpm verify` checks the same inputs every time. */
export const VERIFY_SEED = 20261125;

/**
 * Runs a property with VERIFY_SEED. A failure is shrunk and prints `{ seed, path, endOnFailure }`.
 * Pass that object as `replay` to rerun the shrunk counterexample.
 */
export function check(
  property: Parameters<typeof fc.assert>[0],
  numRuns: number,
  replay: Pick<fc.Parameters, "seed" | "path" | "endOnFailure"> = {},
): Promise<void> | void {
  return fc.assert(property, { seed: VERIFY_SEED, ...replay, numRuns });
}
