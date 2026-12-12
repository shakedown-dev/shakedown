/**
 * Redacts secrets inside a Playwright trace zip. Traces record form POST bodies, typed
 * values and DOM snapshots (including input values), so secrets must be scrubbed after
 * the trace is written. Uses node:zlib only; no zip dependency.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { REDACTED } from '@shakedown-dev/core';

interface Entry {
  name: Buffer;
  data: Buffer;
  time: number;
  date: number;
  flags: number;
}

const BINARY = /\.(png|jpe?g|webp|gif|woff2?|ttf|ico)$/i;

function readEntries(zip: Buffer): Entry[] {
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip file');
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  if (count === 0xffff || p === 0xffffffff) throw new Error('zip64 traces are not supported');

  const entries: Entry[] = [];
  for (let n = 0; n < count; n++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory');
    const flags = zip.readUInt16LE(p + 8);
    const method = zip.readUInt16LE(p + 10);
    const time = zip.readUInt16LE(p + 12);
    const date = zip.readUInt16LE(p + 14);
    const csize = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const name = Buffer.from(zip.subarray(p + 46, p + 46 + nameLen));
    if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error('bad local header');
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(start, start + csize);
    let data: Buffer;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = inflateRawSync(raw);
    else throw new Error(`unsupported zip method ${method}`);
    entries.push({ name, data, time, date, flags: flags & 0x0800 });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function writeEntries(entries: Entry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const compressed = deflateRawSync(e.data);
    const crc = crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(e.flags, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(e.time, 10);
    local.writeUInt16LE(e.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(e.name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(e.flags, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(e.time, 12);
    central.writeUInt16LE(e.date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(e.data.length, 24);
    central.writeUInt16LE(e.name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, e.name, compressed);
    centrals.push(central, e.name);
    offset += local.length + e.name.length + compressed.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** Every encoding a secret may appear in inside a trace. */
export function secretVariants(secrets: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const s of secrets) {
    if (!s) continue;
    out.add(s);
    out.add(encodeURIComponent(s));
    out.add(encodeURIComponent(s).replace(/%20/g, '+'));
    out.add(JSON.stringify(s).slice(1, -1));
  }
  return [...out].sort((a, b) => b.length - a.length);
}

function replaceAll(
  data: Buffer,
  needles: Buffer[],
  marker: Buffer,
): { data: Buffer; hits: number } {
  let hits = 0;
  let cur = data;
  for (const needle of needles) {
    if (cur.indexOf(needle) < 0) continue;
    const parts: Buffer[] = [];
    let from = 0;
    for (let i = cur.indexOf(needle); i >= 0; i = cur.indexOf(needle, from)) {
      parts.push(cur.subarray(from, i), marker);
      from = i + needle.length;
      hits++;
    }
    parts.push(cur.subarray(from));
    cur = Buffer.concat(parts);
  }
  return { data: cur, hits };
}

/** Rewrites the trace with every secret replaced. Returns how many occurrences were redacted. */
export async function redactTraceZip(path: string, secrets: Iterable<string>): Promise<number> {
  const needles = secretVariants(secrets).map((s) => Buffer.from(s, 'utf8'));
  if (needles.length === 0) return 0;
  const entries = readEntries(await readFile(path));
  const marker = Buffer.from(REDACTED, 'utf8');
  let total = 0;
  for (const e of entries) {
    if (BINARY.test(e.name.toString('utf8'))) continue;
    const r = replaceAll(e.data, needles, marker);
    e.data = r.data;
    total += r.hits;
  }
  if (total > 0) await writeFile(path, writeEntries(entries));
  return total;
}
