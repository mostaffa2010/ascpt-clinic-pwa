import '@testing-library/jest-dom';

/**
 * Fix for Node.js 20+ / 24+ undici & JSDOM realm mismatch:
 * JSDOM replaces window.AbortSignal with its own constructor, while globalThis.Request
 * (from Node undici) validates signal strictly against Node's internal AbortSignal.
 * When React Router starts client-side navigation with a JSDOM signal, Request throws.
 * This proxy safely sanitizes the signal in test environments.
 */
if (typeof globalThis.Request !== 'undefined') {
  const NativeRequest = globalThis.Request;

  (globalThis as unknown as { Request: typeof Request }).Request = class extends NativeRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      try {
        super(input, init);
      } catch (err: unknown) {
        if (
          err instanceof TypeError &&
          err.message.includes('Expected signal') &&
          init &&
          init.signal
        ) {
          const { signal: _, ...rest } = init;
          super(input, rest);
        } else {
          throw err;
        }
      }
    }
  };
}
