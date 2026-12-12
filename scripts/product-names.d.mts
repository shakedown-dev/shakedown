export interface ProductNames {
  name: string;
  slug: string;
  scope: string;
  org: string;
}
export function currentNames(root: string): ProductNames;
export function stripComments(src: string): string;
export function findStrayNames(root: string, names?: ProductNames): string[];
