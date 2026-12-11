import type { ModelProvider } from '@shakedown-dev/models';
import type { ProductMap } from '@shakedown-dev/spec';

/** What Discovery may read. It studies code and tests; it never runs the app's tests itself. */
export interface DiscoveryInput {
  /** Path to the app's repository. */
  repoRoot: string;
  /** Running app to look at (must pass the target check). */
  baseUrl?: string;
  /** Glob patterns of files Discovery must not read. */
  exclude?: string[];
}

export interface DiscoveryDeps {
  model: ModelProvider;
}

/**
 * Studies the app and writes a Product Map for a human to review.
 * TODO(phase-3): route/permission/data-model extraction, test inventory, MCP-driven mode.
 */
export async function discover(_input: DiscoveryInput, _deps: DiscoveryDeps): Promise<ProductMap> {
  throw new Error('@shakedown-dev/discovery is not implemented yet (planned for Phase 3).');
}
