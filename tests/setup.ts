import 'fake-indexeddb/auto';

// jsdom-like globals occasionally needed by browser adapters under Node.
if (typeof globalThis.crypto === 'undefined') {
  // Node 20+ exposes WebCrypto globally; this is only a guard for older runners.
  throw new Error('WebCrypto is required for adapter tests.');
}