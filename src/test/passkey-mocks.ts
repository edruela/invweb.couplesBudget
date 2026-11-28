/**
 * Shared fakes for the passkey flow tests: an in-memory cookie jar standing in for
 * next/headers, and a switchable signed-in user. Use with vi.mock in the test file:
 *
 *   vi.mock("next/headers", () => ({ cookies: async () => fakeCookies.jar }));
 */
export interface StoredCookie {
  value: string;
  options: Record<string, unknown>;
}

export function createFakeCookies() {
  const store = new Map<string, StoredCookie>();
  const jar = {
    get: (name: string) => (store.has(name) ? { name, value: store.get(name)!.value } : undefined),
    has: (name: string) => store.has(name),
    set: (name: string, value: string, options: Record<string, unknown> = {}) => {
      store.set(name, { value, options });
    },
    delete: (name: string) => {
      store.delete(name);
    },
  };
  return { store, jar };
}
