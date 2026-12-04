import type { GoogleClients } from './googleAuth.js';

export type GscQueryPageRow = {
  query: string;
  page: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

type AnalyticsRow = {
  keys?: string[] | null;
  clicks?: number | null;
  impressions?: number | null;
  ctr?: number | null;
  position?: number | null;
};

const GBR_FILTER = {
  dimensionFilterGroups: [
    {
      groupType: 'and',
      filters: [
        {
          dimension: 'country',
          operator: 'equals',
          expression: 'gbr',
        },
      ],
    },
  ],
};

function mapRow(row: AnalyticsRow): GscQueryPageRow | null {
  const query = row.keys?.[0] ?? '';
  const page = row.keys?.[1] ?? '';
  if (!query || !page) return null;
  return {
    query,
    page,
    clicks: row.clicks ?? 0,
    impressions: row.impressions ?? 0,
    ctr: row.ctr ?? 0,
    position: row.position ?? 0,
  };
}

/** Paginated [query, page] rows for Great Britain only. */
export async function gscQueryPageRowsGbr(
  clients: GoogleClients,
  siteUrl: string,
  startDate: string,
  endDate: string,
  rowLimit = 25000,
): Promise<GscQueryPageRow[]> {
  const all: GscQueryPageRow[] = [];
  let startRow = 0;

  while (true) {
    const res = await clients.searchconsole.searchanalytics.query({
      siteUrl,
      requestBody: {
        startDate,
        endDate,
        dimensions: ['query', 'page'],
        rowLimit,
        startRow,
        ...GBR_FILTER,
      },
    });
    const rows = res.data.rows ?? [];
    for (const row of rows) {
      const mapped = mapRow(row);
      if (mapped) all.push(mapped);
    }
    if (rows.length < rowLimit) break;
    startRow += rows.length;
  }

  return all;
}
