import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseChangelog } from '@/lib/releases';

// Answered once, during the build, and never read again in the container, so the
// changes on the page are always those of the running version.
export const dynamic = 'force-static';

export function GET() {
  return Response.json(parseChangelog(readFileSync(join(/* turbopackIgnore: true */ process.cwd(), '..', 'CHANGELOG.md'), 'utf8')));
}
