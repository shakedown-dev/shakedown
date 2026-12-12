import type { ProductNames } from './product-names.mjs';
export function validateNames(names: Partial<ProductNames>): string[];
export function replacements(from: ProductNames, to: ProductNames): Array<[RegExp, string]>;
export function renameProduct(
  root: string,
  to: ProductNames,
  options?: { dryRun?: boolean; log?: (line: string) => void },
): { from: ProductNames; changed: string[]; moves: string[] };
