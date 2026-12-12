import { PRODUCT, type Recording } from '@shakedown-dev/spec';
import { stringify } from 'yaml';

/** Where recordings live in the spec folder (reviewable, like every spec file). */
export const RECORDINGS_DIR = 'recordings';

/** The recording as a reviewable YAML file. */
export function recordingYaml(rec: Recording): string {
  return `# Recording of real use (${PRODUCT.bin} record). Marked checks are expectations;\n# observed values are context only. Review it like code.\n${stringify(rec, { lineWidth: 0 })}`;
}
