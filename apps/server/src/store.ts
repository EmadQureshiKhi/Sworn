/** Small file-backed store: one JSON file per record, written atomically. Data lives under SWORN_DATA_DIR. */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync, appendFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const dataDir = resolve(process.env.SWORN_DATA_DIR ?? new URL('../../../internal/server-data', import.meta.url).pathname);

const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x), 2);

export class Collection<T extends object> {
  private dir: string;
  constructor(name: string) {
    this.dir = join(dataDir, name);
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }
  private path(id: string) {
    if (!/^[A-Za-z0-9_.-]{1,128}$/.test(id)) throw new Error(`bad id ${id}`);
    return join(this.dir, `${id}.json`);
  }
  get(id: string): T | undefined {
    const p = this.path(id);
    return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as T) : undefined;
  }
  put(id: string, value: T) {
    const p = this.path(id);
    writeFileSync(`${p}.tmp`, json(value), { mode: 0o600 });
    renameSync(`${p}.tmp`, p);
  }
  update(id: string, f: (v: T) => T | void) {
    const cur = this.get(id);
    if (!cur) throw new Error(`no record ${id}`);
    this.put(id, (f(cur) as T) ?? cur);
  }
  all(): T[] {
    return readdirSync(this.dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(join(this.dir, f), 'utf8')) as T);
  }
}

/** Append-only JSON lines log. */
export class Log<T extends object> {
  private path: string;
  constructor(name: string) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.path = join(dataDir, `${name}.jsonl`);
  }
  append(v: T) {
    appendFileSync(this.path, JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)) + '\n', { mode: 0o600 });
  }
  all(): T[] {
    if (!existsSync(this.path)) return [];
    return readFileSync(this.path, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as T);
  }
}
