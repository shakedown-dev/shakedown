import { chmod, lstat, readdir, rmdir, unlink } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';

/**
 * The only way this codebase deletes a folder (D62). It removes `target` and everything in it,
 * but:
 *
 * - `target` must be strictly inside `within` (the temp folder or state folder the caller owns);
 *   anything else is refused with an error, so a wrong path can't reach the rest of the disk;
 * - it never follows a link: a symbolic link or Windows junction is unlinked, and whatever it
 *   points at is left alone (a recursive fs.rm follows junctions on Windows).
 *
 * A missing target is fine (nothing to do).
 */
export async function removeOwned(target: string, within: string): Promise<void> {
  const root = resolve(within);
  const abs = resolve(target);
  const rel = relative(root, abs);
  if (!rel || rel.startsWith('..') || isAbsolute(rel))
    throw new Error(`Refusing to delete "${abs}": it is not inside "${root}".`);
  await removeNoFollow(abs);
}

async function removeNoFollow(path: string): Promise<void> {
  const st = await lstat(path).catch(() => undefined);
  if (!st) return;
  if (st.isSymbolicLink()) {
    // A junction can look like a folder to some calls; unlink removes only the link itself.
    await unlink(path).catch(async () => rmdir(path));
    return;
  }
  if (!st.isDirectory()) {
    // Read-only files (git objects on Windows) need write permission to be removed.
    await unlink(path).catch(async () => {
      await chmod(path, 0o666);
      await unlink(path);
    });
    return;
  }
  for (const name of await readdir(path)) await removeNoFollow(join(path, name));
  await rmdir(path);
}
