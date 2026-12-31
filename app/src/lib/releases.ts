// The releases of CHANGELOG.md, for /releases. Pure and client-safe; `/api/releases` reads the file.
import type { Lang } from '@/lib/i18n/lang';

export const CHANGE_KINDS = ['added', 'changed', 'deprecated', 'removed', 'fixed', 'security'] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

export interface Release {
  version: string;
  /** Calendar day, YYYY-MM-DD. */
  date: string;
  /** Text before the first kind of change; most releases have none. */
  intro: string;
  /** In the order of the file; the text is a Markdown list. */
  changes: { kind: ChangeKind; text: string }[];
}
/** Newest first. */
export type Releases = Record<Lang, Release[]>;

function kindOf(heading: string): ChangeKind {
  const kind = CHANGE_KINDS.find((k) => k === heading.trim().toLowerCase());
  if (!kind) throw new Error(`CHANGELOG.md: unknown kind of change "${heading}"`);
  return kind;
}

function releasesOf(markdown: string): Release[] {
  // The links to the comparisons follow the last release, then the rule before the next language.
  const [body] = markdown.split(/^\[[^\]]+\]: /m);
  return body.split(/^## /m).flatMap((part) => {
    const head = /^\[(\d+\.\d+\.\d+)\] - (\d{4}-\d{2}-\d{2})\n/.exec(part);
    if (!head) return [];
    const [intro, ...kinds] = part.slice(head[0].length).split(/^### /m);
    return [{
      version: head[1],
      date: head[2],
      intro: intro.trim(),
      changes: kinds.map((text) => {
        const end = text.indexOf('\n');
        return { kind: kindOf(text.slice(0, end)), text: text.slice(end).trim() };
      }),
    }];
  });
}

export function parseChangelog(markdown: string): Releases {
  const [en, ko] = markdown.split('<a id="korean"></a>');
  return { en: releasesOf(en), ko: releasesOf(ko ?? '') };
}
