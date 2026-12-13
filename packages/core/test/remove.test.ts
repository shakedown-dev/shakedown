// D62: cleanup never deletes or follows anything outside its own folder.
import { mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { removeOwned } from '../src/index.js';

async function fixture() {
  const base = await mkdtemp(join(tmpdir(), 'remove-owned-'));
  const own = join(base, 'own');
  const outside = join(base, 'outside');
  await mkdir(join(own, 'work', 'deep'), { recursive: true });
  await mkdir(join(outside, 'pkg'), { recursive: true });
  await writeFile(join(own, 'work', 'deep', 'a.txt'), 'a');
  await writeFile(join(outside, 'pkg', 'keep.txt'), 'keep');
  await writeFile(join(outside, 'file.txt'), 'keep');
  return { base, own, outside };
}

describe('removeOwned', () => {
  it('removes the folder and everything in it', async () => {
    const { own } = await fixture();
    await removeOwned(join(own, 'work'), own);
    expect(await readdir(own)).toEqual([]);
  });

  it('never follows a link to a folder outside (junction or symlink)', async () => {
    const { own, outside } = await fixture();
    // A junction on Windows, a directory symlink elsewhere: what a prepare step's node_modules is.
    await symlink(join(outside, 'pkg'), join(own, 'work', 'node_modules'), 'junction');
    await symlink(join(outside, 'pkg'), join(own, 'work', 'deep', 'linked'), 'junction');
    await removeOwned(join(own, 'work'), own);
    expect(await readdir(own)).toEqual([]);
    expect(await readFile(join(outside, 'pkg', 'keep.txt'), 'utf8')).toBe('keep');
  });

  it('never follows a link to a file outside', async () => {
    const { own, outside } = await fixture();
    try {
      await symlink(join(outside, 'file.txt'), join(own, 'work', 'f.txt'), 'file');
    } catch {
      return; // file symlinks need a privilege on Windows; the folder case above covers junctions
    }
    await removeOwned(join(own, 'work'), own);
    expect(await readFile(join(outside, 'file.txt'), 'utf8')).toBe('keep');
  });

  it('refuses anything that is not strictly inside its own folder', async () => {
    const { base, own, outside } = await fixture();
    await expect(removeOwned(outside, own)).rejects.toThrow(/Refusing to delete/);
    await expect(removeOwned(own, own)).rejects.toThrow(/Refusing to delete/);
    await expect(removeOwned(join(own, '..', 'outside'), own)).rejects.toThrow(/Refusing/);
    await expect(removeOwned(base, own)).rejects.toThrow(/Refusing/);
    await expect(removeOwned('/', own)).rejects.toThrow(/Refusing/);
    expect(await readFile(join(outside, 'file.txt'), 'utf8')).toBe('keep');
  });

  it('removes a link given as the target itself, not what it points at', async () => {
    const { own, outside } = await fixture();
    await symlink(join(outside, 'pkg'), join(own, 'link'), 'junction');
    await removeOwned(join(own, 'link'), own);
    expect(await readFile(join(outside, 'pkg', 'keep.txt'), 'utf8')).toBe('keep');
  });

  it('is fine when the target is already gone', async () => {
    const { own } = await fixture();
    await expect(removeOwned(join(own, 'nope'), own)).resolves.toBeUndefined();
  });
});
