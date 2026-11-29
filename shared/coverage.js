const R = 6371008.8;
const RAD = Math.PI / 180;

export function coverBoundedCircle(core, region, options = {}) {
  const precision = options.precision ?? 9;
  const maxSpillRatio = options.maxSpillRatio ?? 0.2;
  const maxOvershootRatio = options.maxOvershootRatio ?? 0.25;
  const maxCells = options.maxCells ?? 512;
  core.circle(region.center, region.radiusMeters);
  if (!Number.isInteger(precision) || precision < 1 || precision > 12
    || !Number.isInteger(maxCells) || maxCells < 1
    || !Number.isFinite(maxSpillRatio) || maxSpillRatio < 0 || maxSpillRatio > 1
    || !Number.isFinite(maxOvershootRatio) || maxOvershootRatio < 0 || maxOvershootRatio > 1) {
    throw new RangeError('Invalid bounded cover options.');
  }
  if (region.radiusMeters === 0) throw new RangeError('Bounded circle covering requires a positive radius.');
  const area = hash => {
    const b = core.decodeGeohash(hash);
    return R * R * (b.east - b.west) * RAD * (Math.sin(b.north * RAD) - Math.sin(b.south * RAD));
  };
  const circleArea = 4 * Math.PI * R * R * Math.sin(region.radiusMeters / (2 * R)) ** 2;
  const budget = circleArea * (1 + maxSpillRatio);
  const expanded = core.circle(region.center, Math.min(Math.PI * R, region.radiusMeters * (1 + maxOvershootRatio)));
  const withinReach = hash => core.classifyCell(expanded, core.decodeGeohash(hash)) === 'inside';
  let cells = [], totalArea = 0, usedPrecision = 0;
  for (let depth = Math.min(6, precision); depth <= precision; depth++) {
    cells = core.coverRegion(region, { precision: depth, maxCells: 20000, maxVisited: 300000 });
    totalArea = cells.reduce((sum, hash) => sum + area(hash), 0);
    usedPrecision = depth;
    if (totalArea <= budget && cells.every(withinReach)) break;
    if (depth === precision) throw new RangeError('Cannot meet spill and distance limits at this precision. Increase precision or radius.');
  }
  const baselineCells = cells.length;
  while (true) {
    const candidates = new Map();
    for (const hash of cells) {
      const cellArea = area(hash);
      for (let length = 0; length < hash.length; length++) {
        const parent = hash.slice(0, length);
        const entry = candidates.get(parent) ?? { count: 0, area: 0 };
        entry.count++;
        entry.area += cellArea;
        candidates.set(parent, entry);
      }
    }
    let best;
    for (const [parent, children] of candidates) {
      if (children.count < 2) continue;
      const added = Math.max(0, area(parent) - children.area);
      if (totalArea + added > budget || !withinReach(parent)) continue;
      const score = added / (children.count - 1);
      if (!best || score < best.score || score === best.score && parent < best.parent) best = { parent, added, score };
    }
    if (!best) break;
    cells = cells.filter(hash => !hash.startsWith(best.parent));
    cells.push(best.parent);
    totalArea += best.added;
  }
  if (cells.length > maxCells) throw new RangeError(`Bounded cover exceeds ${maxCells} cells without violating spill limits.`);
  return { cells: cells.sort(), circleArea, coveredArea: totalArea, spillRatio: Math.max(0, totalArea / circleArea - 1), usedPrecision, baselineCells };
}

export function createBoundedGeontfy(core, options = {}) {
  const precision = options.precision ?? 9;
  const geo = core.createGeontfy({ precision, maxTopics: options.maxCells ?? 512 });
  return {
    ...geo,
    publish(input) {
      const point = geo.publish({ ...input, radiusMeters: 0 });
      const radiusMeters = input.radiusMeters ?? 0;
      const coverage = coverBoundedCircle(core, core.circle(point.event.position, radiusMeters), { ...options, precision });
      const prefix = geo.subscribe(input.topicId, point.event.position).topics[0].replace(/world$/, '');
      return { cells: coverage.cells, topics: coverage.cells.map(hash => prefix + (hash || 'world')), event: { ...point.event, radiusMeters }, coverage };
    },
  };
}
