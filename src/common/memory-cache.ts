type Entry = { exp: number; value: unknown };

export class MemoryCache {
  private store = new Map<string, Entry>();

  get<T>(key: string): T | undefined {
    const hit = this.store.get(key);
    if (!hit) return undefined;
    if (hit.exp < Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    return hit.value as T;
  }

  set(key: string, value: unknown, ttlMs = 60_000) {
    this.store.set(key, { value, exp: Date.now() + ttlMs });
  }

  wrap<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
    const hit = this.get<T>(key);
    if (hit !== undefined) return Promise.resolve(hit);
    return fn().then((value) => {
      this.set(key, value, ttlMs);
      return value;
    });
  }

  clearPrefix(prefix: string) {
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) this.store.delete(key);
    }
  }
}

export const catalogCache = new MemoryCache();
