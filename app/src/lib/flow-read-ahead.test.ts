import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const readAhead = vi.fn<() => Promise<number>>();
vi.mock('./ddb', () => ({ readAhead: () => readAhead() }));
const { keepReadingAhead } = await import('./flow-read-ahead');

let stop: () => void;
let log: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers();
  readAhead.mockReset().mockResolvedValue(0);
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { stop(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('keepReadingAhead', () => {
  it('starts at once and looks for a new collection every 20 seconds', async () => {
    stop = keepReadingAhead();
    expect(readAhead).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(readAhead).toHaveBeenCalledTimes(4);
  });

  it('never runs twice at the same time', async () => {
    let done!: () => void;
    readAhead.mockImplementationOnce(() => new Promise((resolve) => { done = () => resolve(408); }));
    stop = keepReadingAhead();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(readAhead).toHaveBeenCalledTimes(1);
    done();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(readAhead).toHaveBeenCalledTimes(2);
  });

  it('goes on after an error and logs the same error once', async () => {
    readAhead.mockRejectedValue(new Error('denied'));
    stop = keepReadingAhead();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(readAhead).toHaveBeenCalledTimes(4);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('logs the first complete round, so that the log shows when a new pod is ready', async () => {
    readAhead.mockResolvedValueOnce(408).mockResolvedValue(3);
    stop = keepReadingAhead();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(log.mock.calls[0][0]))).toMatchObject({ event: 'read_ahead', parts: 408 });
  });
});
