export type CompareQueryRow = {
  query: string;
  clicks: number;
  impressions: number;
  position: number;
};

export const DEFAULT_MIN_IMPRESSIONS_EITHER_PERIOD = 10;
export const COMPARE_LIST_LIMIT = 20;

export type GscMover = {
  query: string;
  clicksDelta: number;
  impressionsDelta: number;
  /** Previous avg position minus current (positive = rank improved); null when new or lost. */
  positionDelta: number | null;
  positionChange: 'improved' | 'declined' | 'unchanged' | 'new' | 'lost';
  /** Positions gained in search results; null when new or lost. */
  positionsGained: number | null;
  current: { clicks: number; impressions: number; position: number };
  previous: { clicks: number; impressions: number; position: number };
};

export type ComparePeriodsResult = {
  positionWinners: GscMover[];
  positionLosers: GscMover[];
  impressionGainers: GscMover[];
  impressionLosers: GscMover[];
  newQueries: GscMover[];
  /** @deprecated Use positionWinners — kept for backward compatibility. */
  winners: GscMover[];
  /** @deprecated Use positionLosers — kept for backward compatibility. */
  losers: GscMover[];
};

const emptyPeriod = { clicks: 0, impressions: 0, position: 0 };

function meetsImpressionsThreshold(
  current: { impressions: number },
  previous: { impressions: number },
  minImpressions: number,
): boolean {
  return current.impressions >= minImpressions || previous.impressions >= minImpressions;
}

function hasMeaningfulChange(m: GscMover): boolean {
  if (m.positionChange === 'new' || m.positionChange === 'lost') return true;
  if (m.clicksDelta !== 0 || m.impressionsDelta !== 0) return true;
  if (m.positionChange === 'improved' || m.positionChange === 'declined') return true;
  return false;
}

function positionChangeFor(
  hadPrevious: boolean,
  hadCurrent: boolean,
  positionDelta: number,
): GscMover['positionChange'] {
  if (!hadPrevious && hadCurrent) return 'new';
  if (hadPrevious && !hadCurrent) return 'lost';
  if (positionDelta >= 0.5) return 'improved';
  if (positionDelta <= -0.5) return 'declined';
  return 'unchanged';
}

function buildMover(
  query: string,
  current: CompareQueryRow | undefined,
  previous: CompareQueryRow | undefined,
): GscMover {
  const cur = current ?? { query, ...emptyPeriod };
  const prev = previous ?? { query, ...emptyPeriod };
  const hadCurrent = Boolean(current);
  const hadPrevious = Boolean(previous);

  const clicksDelta = cur.clicks - prev.clicks;
  const impressionsDelta = cur.impressions - prev.impressions;

  const isNew = !hadPrevious && hadCurrent;
  const isLost = hadPrevious && !hadCurrent;

  let positionDelta: number | null;
  let positionsGained: number | null;
  if (isNew || isLost) {
    positionDelta = null;
    positionsGained = null;
  } else if (hadPrevious && hadCurrent) {
    positionDelta = prev.position - cur.position;
    positionsGained = positionDelta;
  } else {
    positionDelta = 0;
    positionsGained = 0;
  }

  const positionChange = positionChangeFor(
    hadPrevious,
    hadCurrent,
    positionDelta ?? 0,
  );

  return {
    query,
    clicksDelta,
    impressionsDelta,
    positionDelta,
    positionChange,
    positionsGained,
    current: { clicks: cur.clicks, impressions: cur.impressions, position: cur.position },
    previous: { clicks: prev.clicks, impressions: prev.impressions, position: prev.position },
  };
}

export function rankByClicksGain(a: GscMover, b: GscMover): number {
  if (b.clicksDelta !== a.clicksDelta) return b.clicksDelta - a.clicksDelta;
  if (b.impressionsDelta !== a.impressionsDelta) return b.impressionsDelta - a.impressionsDelta;
  return (b.positionDelta ?? 0) - (a.positionDelta ?? 0);
}

export function rankByClicksLoss(a: GscMover, b: GscMover): number {
  if (a.clicksDelta !== b.clicksDelta) return a.clicksDelta - b.clicksDelta;
  if (a.impressionsDelta !== b.impressionsDelta) return a.impressionsDelta - b.impressionsDelta;
  return (a.positionDelta ?? 0) - (b.positionDelta ?? 0);
}

export function rankPositionWinners(a: GscMover, b: GscMover): number {
  return (b.positionDelta ?? 0) - (a.positionDelta ?? 0);
}

export function rankPositionLosers(a: GscMover, b: GscMover): number {
  return (a.positionDelta ?? 0) - (b.positionDelta ?? 0);
}

export function rankImpressionGainers(a: GscMover, b: GscMover): number {
  if (b.impressionsDelta !== a.impressionsDelta) return b.impressionsDelta - a.impressionsDelta;
  return b.clicksDelta - a.clicksDelta;
}

export function rankImpressionLosers(a: GscMover, b: GscMover): number {
  if (a.impressionsDelta !== b.impressionsDelta) return a.impressionsDelta - b.impressionsDelta;
  return a.clicksDelta - b.clicksDelta;
}

/** Movers suitable for SEO report Wins / Losses sections (click-led, meaningful change only). */
export function reportClickWinners(result: ComparePeriodsResult): GscMover[] {
  const byQuery = new Map<string, GscMover>();
  for (const m of [...result.newQueries, ...result.impressionGainers, ...result.positionWinners]) {
    if (m.clicksDelta > 0 && hasMeaningfulChange(m)) {
      byQuery.set(m.query, m);
    }
  }
  return [...byQuery.values()].sort(rankByClicksGain);
}

export function reportClickLosers(result: ComparePeriodsResult): GscMover[] {
  const byQuery = new Map<string, GscMover>();
  for (const m of [
    ...result.impressionLosers,
    ...result.positionLosers,
  ]) {
    if (m.positionChange === 'lost' || m.clicksDelta < 0) {
      if (hasMeaningfulChange(m)) byQuery.set(m.query, m);
    }
  }
  return [...byQuery.values()].sort(rankByClicksLoss);
}

export function compareQueryPeriods(
  currentRows: CompareQueryRow[],
  previousRows: CompareQueryRow[],
  options?: { listLimit?: number; minImpressions?: number },
): ComparePeriodsResult {
  const listLimit = options?.listLimit ?? COMPARE_LIST_LIMIT;
  const minImpressions = options?.minImpressions ?? DEFAULT_MIN_IMPRESSIONS_EITHER_PERIOD;

  const curMap = new Map(currentRows.map((r) => [r.query, r]));
  const prevMap = new Map(previousRows.map((r) => [r.query, r]));
  const queries = new Set([...curMap.keys(), ...prevMap.keys()]);

  const allMovers: GscMover[] = [];
  for (const query of queries) {
    allMovers.push(buildMover(query, curMap.get(query), prevMap.get(query)));
  }

  const newQueries = allMovers
    .filter((m) => m.positionChange === 'new' && meetsImpressionsThreshold(m.current, m.previous, minImpressions))
    .sort(rankByClicksGain)
    .slice(0, listLimit);

  const positionWinners = allMovers
    .filter(
      (m) =>
        m.positionChange === 'improved' &&
        meetsImpressionsThreshold(m.current, m.previous, minImpressions) &&
        (m.positionDelta ?? 0) >= 0.5,
    )
    .sort(rankPositionWinners)
    .slice(0, listLimit);

  const positionLosers = allMovers
    .filter(
      (m) =>
        m.positionChange === 'declined' &&
        meetsImpressionsThreshold(m.current, m.previous, minImpressions) &&
        (m.positionDelta ?? 0) <= -0.5,
    )
    .sort(rankPositionLosers)
    .slice(0, listLimit);

  const impressionGainers = allMovers
    .filter(
      (m) =>
        m.positionChange !== 'new' &&
        m.positionChange !== 'lost' &&
        m.impressionsDelta > 0 &&
        meetsImpressionsThreshold(m.current, m.previous, minImpressions),
    )
    .sort(rankImpressionGainers)
    .slice(0, listLimit);

  const impressionLosers = allMovers
    .filter(
      (m) =>
        (m.positionChange === 'lost' || m.impressionsDelta < 0) &&
        meetsImpressionsThreshold(m.current, m.previous, minImpressions),
    )
    .sort(rankImpressionLosers)
    .slice(0, listLimit);

  return {
    positionWinners,
    positionLosers,
    impressionGainers,
    impressionLosers,
    newQueries,
    winners: positionWinners,
    losers: positionLosers,
  };
}
