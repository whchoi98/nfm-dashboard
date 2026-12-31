// What a figure of the home covers, in words, with the chosen cluster.
import type { T } from '@/lib/i18n/translate';

export const cloudWatchBasis = (t: T, cluster: string): string =>
  (cluster === 'all' ? t('home.basis.cloudwatch') : t('home.basis.cloudwatchCluster', { name: cluster }));

export const lastHourBasis = (t: T, cluster: string): string =>
  (cluster === 'all' ? t('home.basis.fleetHour') : t('home.basis.fleetHourCluster', { name: cluster }));
