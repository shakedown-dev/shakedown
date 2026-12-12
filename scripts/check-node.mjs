// Warns when the repo is installed on an odd-numbered (non-LTS) Node version.
// Local development uses Node 24 (see .nvmrc and docs/decisions.md D29) so local runs match CI.
import { fileURLToPath } from 'node:url';
import { currentNames } from './product-names.mjs';

const { slug } = currentNames(fileURLToPath(new URL('..', import.meta.url)));
const major = Number(process.versions.node.split('.')[0]);
if (major % 2 === 1) {
  console.warn(
    `\n[${slug}] Warning: Node ${process.versions.node} is not an LTS release. ` +
      'Use Node 24 (see .nvmrc) so local runs match CI, e.g. `fnm use` or `nvm use`.\n',
  );
}
