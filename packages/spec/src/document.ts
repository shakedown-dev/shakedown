import type { z } from 'zod';
import { ProjectConfig } from './config.js';
import { Day } from './day.js';
import { Invariant } from './invariant.js';
import { ProductMap } from './product-map.js';
import { Recording } from './recording.js';
import { Role } from './role.js';
import { Script } from './script.js';

/** Every file kind Shakedown reads, keyed by its `kind` field. */
export const SCHEMAS = {
  Project: ProjectConfig,
  ProductMap,
  Role,
  Day,
  Script,
  Invariant,
  Recording,
} as const;

export type DocumentKind = keyof typeof SCHEMAS;
export const DOCUMENT_KINDS = Object.keys(SCHEMAS) as DocumentKind[];

export type SpecDocument = {
  [K in DocumentKind]: {
    kind: K;
    file: string;
    value: z.infer<(typeof SCHEMAS)[K]>;
    /** reviewHash of the file's data: what an approval is bound to (D39). */
    hash: string;
  };
}[DocumentKind];

export type DocumentOf<K extends DocumentKind> = Extract<SpecDocument, { kind: K }>;
