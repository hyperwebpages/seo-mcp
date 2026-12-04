import type { GoogleClients } from './googleAuth.js';

type AnalyticsRow = {
  keys?: string[] | null;
  clicks?: number | null;
  impressions?: number | null;
  ctr?: number | null;
  position?: number | null;
};

export const GSC_PAGE_SIZE = 25000;

export async function fetchSearchAnalyticsAllRows(
  clients: GoogleClients,
  siteUrl: string,
  startDate: string,
  endDate: string,
  dimensions: string[],
  pageSize = GSC_PAGE_SIZE,
): Promise<AnalyticsRow[]> {
  const all: AnalyticsRow[] = [];
  let startRow = 0;

  while (true) {
    const res = await clients.searchconsole.searchanalytics.query({
      siteUrl,
      requestBody: {
        startDate,
        endDate,
        dimensions,
        rowLimit: pageSize,
        startRow,
      },
    });
    const rows = res.data.rows ?? [];
    all.push(...rows);
    if (rows.length < pageSize) break;
    startRow += rows.length;
  }

  return all;
}
