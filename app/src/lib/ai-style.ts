import type { Lang } from './i18n/lang';

/**
 * Writing rules for every text the model writes for a person, so that an answer
 * reads like the rest of the dashboard. Part of the system prompt.
 */
export function answerStyle(lang: Lang): string {
  return [
    ' Writing style: start with the finding, then give the values that support it, in short plain sentences.',
    ' In sentences, do not join words with middle dots, em dashes, arrows or slashes: use a comma or say the relation in words.',
    ' Identifiers, paths, metric names and units such as events/GB stay exactly as the tools or the data give them.',
    ' Use no emoji, no exclamation marks and no hype words, do not praise the question, do not repeat your conclusion at the end and do not offer more help.',
    ' Use a table or a list only to compare several items, and headings only in a long answer.',
    lang === 'ko'
      ? ' 한국어 문장은 합니다체로 쓰고 VPC, NAT Gateway, Pod, RTT 같은 표준 용어는 영어 그대로 둔다. "~에 대해", "~를 통해", "~되어지다" 같은 번역투는 쓰지 않는다.'
      : '',
  ].join('');
}
