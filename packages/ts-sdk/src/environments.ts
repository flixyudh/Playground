/**
 * Environment channels — the reserved channel namespace from the spec
 * (staging/beta/production, auto-provisioned per app), in promote order.
 */

/** The three reserved environment channel names, low → high. */
export const ENVIRONMENTS = ['staging', 'beta', 'production'] as const;

export type Environment = (typeof ENVIRONMENTS)[number];

/** Pure: whether `name` is one of the reserved environment channels. */
export function isEnvironment(name: string): name is Environment {
  return (ENVIRONMENTS as readonly string[]).includes(name);
}

/**
 * Pure: promote legality — only forward along `staging → beta → production`.
 * Same-environment is a no-op error and backward promote is refused
 * (rollback is the backward path); both return false here, mirroring the
 * server's CanPromote rule.
 */
export function canPromoteTo(from: Environment, to: Environment): boolean {
  return ENVIRONMENTS.indexOf(to) > ENVIRONMENTS.indexOf(from);
}
