/**
 * Analytics command — wraps the SDK's queryAnalytics (candidate C4). The
 * server validates the metric list; the CLI passes it through and renders
 * either a table or --json rows.
 */

import type { AnalyticsMetric, FlotaClient } from '@flota/sdk';
import { toCliError } from './errors.js';
import { analyticsRows, printJson, printTable, type PrintOptions } from './output.js';

export interface AnalyticsOptions extends PrintOptions {
  page: number;
  org?: string;
  from?: string;
  to?: string;
  groupBy?: 'hour' | 'day';
  by?: 'release' | 'platform' | 'version';
}

export async function runAnalytics(
  client: FlotaClient,
  org: string,
  app: string,
  metric: AnalyticsMetric,
  opts: AnalyticsOptions,
): Promise<void> {
  try {
    const rows = await client.queryAnalytics(org, app, {
      metric,
      from: opts.from,
      to: opts.to,
      groupBy: opts.groupBy,
      by: opts.by,
    });
    if (opts.json) {
      printJson(rows, opts);
      return;
    }
    printTable(['BUCKET', 'GROUP', 'COUNT'], analyticsRows(rows), opts.page, opts);
  } catch (err) {
    throw toCliError(err);
  }
}
