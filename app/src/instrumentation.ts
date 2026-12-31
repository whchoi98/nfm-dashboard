/** Next.js calls this once when the server starts. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  // A development server would read two weeks of flows at every start, and the build has no access to them.
  if (process.env.NODE_ENV !== 'production' || process.env.NEXT_PHASE === 'phase-production-build') return;
  const { keepReadingAhead } = await import('./lib/flow-read-ahead');
  keepReadingAhead();
}
