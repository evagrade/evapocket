import '@testing-library/jest-dom';
import { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { vi } from 'vitest';

if (typeof globalThis.ReadableStream === 'undefined') {
  Object.defineProperty(globalThis, 'ReadableStream', {
    value: NodeReadableStream,
    writable: true,
    configurable: true,
  });
}

if (typeof window !== 'undefined') {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
}
