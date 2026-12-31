import { it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const stages = fs.readFileSync(path.join(__dirname, '../../app/Dockerfile'), 'utf8').split(/^(?=FROM )/m).slice(1);
const alpine = (image: string) => image.match(/alpine(\d+\.\d+)|alpine:(\d+\.\d+)/)?.slice(1).find(Boolean);

it('the image that runs has node, but not npm and what npm brings', () => {
  const [build, run] = stages.slice(-2);
  expect(run).toMatch(/^FROM \S+\/alpine:\d+\.\d+\n/);
  expect(run).toContain('COPY --from=build /usr/local/bin/node /usr/local/bin/node\n');
  expect(run).toMatch(/^RUN apk upgrade --no-cache/m);
  // node is linked against the libraries of the Alpine version it was built on.
  expect(alpine(build.split('\n')[0])).toBeDefined();
  expect(alpine(run.split('\n')[0])).toBe(alpine(build.split('\n')[0]));
});

it('the user of the pod has an entry, as in the node image', () => {
  expect(stages.at(-1)).toMatch(/addgroup -g 1000 node/);
  expect(stages.at(-1)).toMatch(/adduser -u 1000 -G node/);
});
