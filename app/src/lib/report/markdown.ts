// The whole report as Markdown, for a wiki. The same tables and sentences as on the page.
import { formatUsd } from '../format';
import { reportTables, type Cell, type Table, type TableId } from './tables';
import { appendix, carefulNote, headerFacts, lackingNote, monthlyCost, monthlyNote, summaryLines, type Words } from './text';

const cellText = ({ text }: Cell) => text.replaceAll('|', '\\|');

function tableText({ title, columns, rows, missing, empty, note }: Table, notRead: string): string[] {
  const line = (values: string[]) => `| ${values.join(' | ')} |`;
  const body = missing ? [notRead] : rows.length === 0 ? [empty] : [
    line(columns.map((c) => c.header)),
    line(columns.map((c) => (c.numeric ? '---:' : '---'))),
    ...rows.map((row) => line(columns.map((c) => cellText(row[c.key])))),
  ];
  return [`### ${title}`, '', ...body, '', ...(note && !missing && rows.length > 0 ? [note, ''] : [])];
}

export function reportMarkdown(w: Words): string {
  const { t, report: { daily, period } } = w;
  const tables = reportTables(w);
  const show = (...ids: TableId[]) => ids.flatMap((id) => tableText(tables[id], t('report.notRead')));
  const list = (lines: string[]) => [...lines.map((l) => `- ${l}`), ''];
  const cautions = [carefulNote(w), lackingNote(w)].filter((note) => note !== null);
  const monthly = monthlyNote(w);
  return [
    `# ${t('report.title')}`, '',
    ...list(headerFacts(w).map(({ label, value }) => `${label}: ${value}`)),
    ...cautions.flatMap((note) => [`> ${note}`, '']),
    `## ${t('report.section.summary')}`, '', ...list(summaryLines(w)), ...(monthly ? [monthly, ''] : []),
    `## ${t('report.section.actions')}`, '', ...show('problems', 'changes'),
    `## ${t('report.section.traffic')}`, '', ...show('categories', 'namespaces', 'traffic'),
    `## ${t('report.section.reliability')}`, '', ...show('quality', 'retransmissions', 'timeouts'),
    `## ${t('report.section.cost')}`, '',
    ...(daily ? [t('report.cost.monthly', { value: formatUsd(monthlyCost(daily, period), t) }), ''] : []),
    ...show('costCategories', 'cost'),
    `## ${t('report.section.appendix')}`, '',
    ...appendix(w).flatMap(({ title, lines }) => [`### ${title}`, '', ...list(lines)]),
    ...show('monitors', 'gaps', 'daily'),
  ].join('\n');
}
