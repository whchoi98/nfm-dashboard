import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import ServiceWorker from './ServiceWorker';

let pathname = '/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

const register = vi.fn(async () => ({}));
const setContainer = (value: unknown) =>
  Object.defineProperty(navigator, 'serviceWorker', { value, configurable: true });

const open = (path: string) => {
  pathname = path;
  return render(<ServiceWorker />);
};

beforeEach(() => {
  register.mockClear();
  setContainer({ register });
  vi.stubEnv('NODE_ENV', 'production');
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('registers the worker once in a production build, and shows nothing', () => {
  const { container, rerender } = open('/');
  pathname = '/cost';
  rerender(<ServiceWorker />);
  expect(register.mock.calls).toEqual([['/sw.js', { updateViaCache: 'none' }]]);
  expect(container.innerHTML).toBe('');
});

it.each(['/login', '/chat-popup'])('registers nothing on %s', (path) => {
  open(path);
  expect(register).not.toHaveBeenCalled();
});

it('registers nothing outside a production build', () => {
  vi.stubEnv('NODE_ENV', 'development');
  open('/');
  expect(register).not.toHaveBeenCalled();
});

it('does nothing in a browser without service workers', () => {
  setContainer(undefined);
  expect(() => open('/')).not.toThrow();
});

it('keeps the page when the registration fails', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  register.mockRejectedValueOnce(new Error('blocked'));
  open('/');
  await vi.waitFor(() => expect(warn).toHaveBeenCalled());
});
