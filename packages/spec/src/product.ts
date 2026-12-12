/**
 * The product's names, in one place (docs/decisions.md D38).
 *
 * The product is developed under a working name. Every name a user can see or type (display
 * name, CLI binary, npm scope, config file and folders, environment variables, MCP server
 * name, Studio title, user-agent, ownership-verification file and DNS record) is derived from
 * the four literals below. `pnpm rename-product` rewrites them, together with the package
 * scope in package.json files and import specifiers, and the prose in docs and fixtures.
 * `packages/core/test/product-names.test.ts` fails on any other hard-coded name in code.
 *
 * Keep the literals on their own lines: the rename script edits them in place.
 */
const NAME = 'Shakedown';
const SLUG = 'shakedown';
const SCOPE = '@shakedown-dev';
const ORG = 'shakedown-dev';

const ENV = SLUG.toUpperCase().replace(/-/g, '_');

export const PRODUCT = {
  /** Display name, e.g. in prose and the Studio title. */
  name: NAME,
  /** Lower-case slug: the CLI binary, folders, config file and MCP server name. */
  slug: SLUG,
  /** npm scope of every package. */
  scope: SCOPE,
  /** GitHub organisation. */
  org: ORG,
  /** The CLI binary. */
  bin: SLUG,
  /** The npm package `npx` installs. */
  cliPackage: `${SCOPE}/cli`,
  /** The project's config file, inside the spec folder. */
  configFile: `${SLUG}.yaml`,
  /** The folder with spec files (Project, Product Map, Roles, Days, Scripts), committed. */
  specDir: SLUG,
  /** Run state, caches and ledgers; not committed. */
  stateDir: `.${SLUG}`,
  /** Prefix of every environment variable the product reads, e.g. `SHAKEDOWN_BASE_URL`. */
  envPrefix: `${ENV}_`,
  /** Name the MCP server announces. */
  mcpServerName: SLUG,
  /** Title of the local report and live view. */
  studioTitle: `${NAME} Studio`,
  /** The public repository, linked from the user-agent. */
  projectUrl: `https://github.com/${ORG}/${SLUG}`,
  /** Ownership proof served by a target host. */
  wellKnownPath: `/.well-known/${SLUG}.txt`,
  /** Ownership proof in a DNS TXT record: `<prefix><token>`. */
  dnsTxtPrefix: `${SLUG}-verification=`,
  /** Default folder for exported Playwright specs. */
  exportDir: `e2e/${SLUG}`,
} as const;

/** An environment variable name with the product prefix, e.g. `env('BASE_URL')`. */
export function envName(suffix: string): string {
  return `${PRODUCT.envPrefix}${suffix}`;
}

/** The user-agent product token, e.g. `Shakedown/1.2.3 (+https://github.com/...)`. */
export function userAgentFor(version: string): string {
  return `${PRODUCT.name.replace(/\s+/g, '')}/${version} (+${PRODUCT.projectUrl})`;
}
