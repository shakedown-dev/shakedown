import type { ModelProvider } from '@shakedown-dev/models';
import type { Day, Role, Script } from '@shakedown-dev/spec';

export interface CompileInput {
  /** Must be approved; the compiler refuses drafts. */
  day: Day;
  role: Role;
  baseUrl: string;
}

export interface CompileDeps {
  model: ModelProvider;
}

/**
 * Explores the app once and compiles a Day into a draft Script, offered as a reviewable diff.
 * TODO(phase-3).
 */
export async function compileDay(_input: CompileInput, _deps: CompileDeps): Promise<Script> {
  throw new Error('@shakedown-dev/compiler is not implemented yet (planned for Phase 3).');
}
