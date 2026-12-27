import type { ComponentBoardEdgeStatus, PlacementAreaBounds } from "./types"

export type PcbPoint = {
  x: number
  y: number
}

export type AxisInterval = {
  start: number
  end: number
}

const GEOMETRY_EPSILON = 1e-6
const SLAB_EPSILON = 1e-9

export const isFinitePoint = (point: unknown): point is PcbPoint =>
  typeof point === "object" &&
  point !== null &&
  "x" in point &&
  "y" in point &&
  typeof point.x === "number" &&
  Number.isFinite(point.x) &&
  typeof point.y === "number" &&
  Number.isFinite(point.y)

export const getPolygonArea = (outline: readonly PcbPoint[]): number => {
  if (outline.length < 3) return 0
  let twiceSignedArea = 0
  for (let i = 0; i < outline.length; i += 1) {
    const current = outline[i]!
    const next = outline[(i + 1) % outline.length]!
    twiceSignedArea += current.x * next.y - next.x * current.y
  }
  return Math.abs(twiceSignedArea) / 2
}

/**
 * Normalize a valid circuit-json `pcb_board.outline` polygon in PCB world space
 * (mm, +X right, +Y up). Returns null when the outline is missing, invalid, or
 * has zero area so callers cleanly fall back to rectangular board dimensions.
 */
export const getBoardOutline = (
  board: Record<string, unknown> | undefined,
): PcbPoint[] | null => {
  const rawOutline = board?.outline
  if (
    !Array.isArray(rawOutline) ||
    rawOutline.length < 3 ||
    !rawOutline.every(isFinitePoint)
  ) {
    return null
  }

  const cleaned: PcbPoint[] = []
  for (const point of rawOutline) {
    const previous = cleaned[cleaned.length - 1]
    if (
      previous &&
      Math.hypot(point.x - previous.x, point.y - previous.y) <= SLAB_EPSILON
    ) {
      continue
    }
    cleaned.push({ x: point.x, y: point.y })
  }

  while (
    cleaned.length > 1 &&
    Math.hypot(
      cleaned[cleaned.length - 1]!.x - cleaned[0]!.x,
      cleaned[cleaned.length - 1]!.y - cleaned[0]!.y,
    ) <= SLAB_EPSILON
  ) {
    cleaned.pop()
  }

  if (cleaned.length < 3) return null
  if (getPolygonArea(cleaned) <= GEOMETRY_EPSILON) return null

  return cleaned
}

export const isAxisAlignedRectangleOutline = (
  outline: readonly PcbPoint[],
  boardBounds: PlacementAreaBounds,
): boolean => {
  const boundsArea = boardBounds.width * boardBounds.height
  if (boundsArea <= GEOMETRY_EPSILON) return true
  const polygonArea = getPolygonArea(outline)
  return (
    Math.abs(polygonArea - boundsArea) <=
    GEOMETRY_EPSILON * Math.max(1, boundsArea)
  )
}

export const getNonRectangularBoardOutline = (
  board: Record<string, unknown> | undefined,
  boardBounds: PlacementAreaBounds | null,
): PcbPoint[] | null => {
  if (!boardBounds) return null
  const outline = getBoardOutline(board)
  if (!outline) return null
  return isAxisAlignedRectangleOutline(outline, boardBounds) ? null : outline
}

const clipPolygonAgainstEdge = (
  polygon: readonly PcbPoint[],
  isInside: (point: PcbPoint) => boolean,
  intersect: (start: PcbPoint, end: PcbPoint) => PcbPoint,
): PcbPoint[] => {
  if (polygon.length === 0) return []

  const output: PcbPoint[] = []
  let previous = polygon[polygon.length - 1]!
  let previousInside = isInside(previous)

  for (const current of polygon) {
    const currentInside = isInside(current)
    if (currentInside) {
      if (!previousInside) {
        output.push(intersect(previous, current))
      }
      output.push(current)
    } else if (previousInside) {
      output.push(intersect(previous, current))
    }
    previous = current
    previousInside = currentInside
  }

  return output
}

const intersectVerticalLine = (
  start: PcbPoint,
  end: PcbPoint,
  x: number,
): PcbPoint => {
  const dx = end.x - start.x
  if (Math.abs(dx) <= SLAB_EPSILON) {
    return { x, y: start.y }
  }
  const t = Math.max(0, Math.min(1, (x - start.x) / dx))
  return { x, y: start.y + t * (end.y - start.y) }
}

const intersectHorizontalLine = (
  start: PcbPoint,
  end: PcbPoint,
  y: number,
): PcbPoint => {
  const dy = end.y - start.y
  if (Math.abs(dy) <= SLAB_EPSILON) {
    return { x: start.x, y }
  }
  const t = Math.max(0, Math.min(1, (y - start.y) / dy))
  return { x: start.x + t * (end.x - start.x), y }
}

/**
 * Exact intersection area between an axis-aligned rectangle and an arbitrary
 * simple polygon (convex or concave, CW or CCW) via Sutherland-Hodgman clipping.
 */
export const getRectPolygonIntersectionArea = (
  rect: PlacementAreaBounds,
  outline: readonly PcbPoint[],
): number => {
  if (rect.width <= GEOMETRY_EPSILON || rect.height <= GEOMETRY_EPSILON) {
    return 0
  }

  let clipped: PcbPoint[] = [...outline]
  clipped = clipPolygonAgainstEdge(
    clipped,
    (point) => point.x >= rect.min_x,
    (start, end) => intersectVerticalLine(start, end, rect.min_x),
  )
  clipped = clipPolygonAgainstEdge(
    clipped,
    (point) => point.x <= rect.max_x,
    (start, end) => intersectVerticalLine(start, end, rect.max_x),
  )
  clipped = clipPolygonAgainstEdge(
    clipped,
    (point) => point.y >= rect.min_y,
    (start, end) => intersectHorizontalLine(start, end, rect.min_y),
  )
  clipped = clipPolygonAgainstEdge(
    clipped,
    (point) => point.y <= rect.max_y,
    (start, end) => intersectHorizontalLine(start, end, rect.max_y),
  )

  return clipped.length >= 3 ? getPolygonArea(clipped) : 0
}

const mergeIntervals = (intervals: AxisInterval[]): AxisInterval[] => {
  if (intervals.length <= 1) return intervals
  const sorted = [...intervals].sort((a, b) =>
    a.start !== b.start ? a.start - b.start : a.end - b.end,
  )
  const merged: AxisInterval[] = [{ ...sorted[0]! }]

  for (let i = 1; i < sorted.length; i += 1) {
    const next = sorted[i]!
    const last = merged[merged.length - 1]!
    if (next.start <= last.end + GEOMETRY_EPSILON) {
      last.end = Math.max(last.end, next.end)
    } else {
      merged.push({ ...next })
    }
  }

  return merged
}

const intersectIntervalLists = (
  aList: readonly AxisInterval[],
  bList: readonly AxisInterval[],
): AxisInterval[] => {
  const result: AxisInterval[] = []
  for (const a of aList) {
    for (const b of bList) {
      const start = Math.max(a.start, b.start)
      const end = Math.min(a.end, b.end)
      if (end >= start - GEOMETRY_EPSILON) {
        result.push({ start: Math.min(start, end), end: Math.max(start, end) })
      }
    }
  }
  return mergeIntervals(result)
}

const deduplicateSortedValues = (values: number[]): number[] => {
  if (values.length === 0) return []
  const sorted = [...values].sort((a, b) => a - b)
  const unique: number[] = [sorted[0]!]
  for (let i = 1; i < sorted.length; i += 1) {
    const value = sorted[i]!
    if (value - unique[unique.length - 1]! > SLAB_EPSILON) {
      unique.push(value)
    }
  }
  return unique
}

const getScanlineIntervalsAtValue = (
  outline: readonly PcbPoint[],
  secondaryValue: number,
  axis: "x" | "y",
): AxisInterval[] => {
  const getPrimary = (point: PcbPoint) => (axis === "x" ? point.x : point.y)
  const getSecondary = (point: PcbPoint) => (axis === "x" ? point.y : point.x)

  const crossings: number[] = []
  const boundaryIntervals: AxisInterval[] = []

  for (let i = 0; i < outline.length; i += 1) {
    const a = outline[i]!
    const b = outline[(i + 1) % outline.length]!
    const sa = getSecondary(a)
    const sb = getSecondary(b)
    const pa = getPrimary(a)
    const pb = getPrimary(b)

    if (
      Math.abs(sa - secondaryValue) <= GEOMETRY_EPSILON &&
      Math.abs(sb - secondaryValue) <= GEOMETRY_EPSILON
    ) {
      boundaryIntervals.push({
        start: Math.min(pa, pb),
        end: Math.max(pa, pb),
      })
      continue
    }

    if (
      (sa <= secondaryValue && sb > secondaryValue) ||
      (sb <= secondaryValue && sa > secondaryValue)
    ) {
      const t = (secondaryValue - sa) / (sb - sa)
      crossings.push(pa + t * (pb - pa))
    }
  }

  crossings.sort((a, b) => a - b)
  const intervals: AxisInterval[] = [...boundaryIntervals]
  for (let i = 0; i + 1 < crossings.length; i += 2) {
    intervals.push({ start: crossings[i]!, end: crossings[i + 1]! })
  }

  return mergeIntervals(intervals)
}

type SweepEdge = {
  sa: number
  pa: number
  slope: number
  lo: number
  hi: number
}

type PolygonAxisSlab = {
  s0: number
  s1: number
  edges: SweepEdge[]
  fullIntervals: AxisInterval[]
}

type PolygonAxisSlabIndex = {
  minS: number
  maxS: number
  slabs: PolygonAxisSlab[]
}

const polygonSlabIndexCache = new WeakMap<
  readonly PcbPoint[],
  { x?: PolygonAxisSlabIndex; y?: PolygonAxisSlabIndex }
>()

const computeSlabIntervals = (
  activeEdges: readonly SweepEdge[],
  s0: number,
  s1: number,
): AxisInterval[] => {
  if (activeEdges.length < 2) return []
  const sMid = (s0 + s1) / 2

  if (activeEdges.length === 2) {
    const e0 = activeEdges[0]!
    const e1 = activeEdges[1]!
    const e0p0 = e0.pa + (s0 - e0.sa) * e0.slope
    const e0p1 = e0.pa + (s1 - e0.sa) * e0.slope
    const e1p0 = e1.pa + (s0 - e1.sa) * e1.slope
    const e1p1 = e1.pa + (s1 - e1.sa) * e1.slope
    const e0Mid = (e0p0 + e0p1) / 2
    const e1Mid = (e1p0 + e1p1) / 2
    const leftP0 = e0Mid <= e1Mid ? e0p0 : e1p0
    const leftP1 = e0Mid <= e1Mid ? e0p1 : e1p1
    const rightP0 = e0Mid <= e1Mid ? e1p0 : e0p0
    const rightP1 = e0Mid <= e1Mid ? e1p1 : e0p1
    const start = Math.max(leftP0, leftP1)
    const end = Math.min(rightP0, rightP1)
    if (end >= start - GEOMETRY_EPSILON) {
      return [{ start: Math.min(start, end), end: Math.max(start, end) }]
    }
    return []
  }

  const crossingEdges: Array<{
    p0: number
    pMid: number
    p1: number
  }> = []

  for (const { sa, pa, slope } of activeEdges) {
    crossingEdges.push({
      p0: pa + (s0 - sa) * slope,
      pMid: pa + (sMid - sa) * slope,
      p1: pa + (s1 - sa) * slope,
    })
  }

  crossingEdges.sort((a, b) =>
    a.pMid !== b.pMid ? a.pMid - b.pMid : a.p0 + a.p1 - (b.p0 + b.p1),
  )

  const slabIntervals: AxisInterval[] = []
  for (let edgeIdx = 0; edgeIdx + 1 < crossingEdges.length; edgeIdx += 2) {
    const leftEdge = crossingEdges[edgeIdx]!
    const rightEdge = crossingEdges[edgeIdx + 1]!
    const start = Math.max(leftEdge.p0, leftEdge.p1)
    const end = Math.min(rightEdge.p0, rightEdge.p1)
    if (end >= start - GEOMETRY_EPSILON) {
      slabIntervals.push({
        start: Math.min(start, end),
        end: Math.max(start, end),
      })
    }
  }

  return mergeIntervals(slabIntervals)
}

const buildPolygonAxisSlabIndex = (
  outline: readonly PcbPoint[],
  axis: "x" | "y",
): PolygonAxisSlabIndex => {
  const getPrimary = (point: PcbPoint) => (axis === "x" ? point.x : point.y)
  const getSecondary = (point: PcbPoint) => (axis === "x" ? point.y : point.x)

  const sortedSecondary = deduplicateSortedValues(outline.map(getSecondary))
  if (sortedSecondary.length < 2) {
    return {
      minS: sortedSecondary[0] ?? 0,
      maxS: sortedSecondary[0] ?? 0,
      slabs: [],
    }
  }

  const allEdges: SweepEdge[] = []
  for (let edgeIdx = 0; edgeIdx < outline.length; edgeIdx += 1) {
    const a = outline[edgeIdx]!
    const b = outline[(edgeIdx + 1) % outline.length]!
    const sa = getSecondary(a)
    const sb = getSecondary(b)
    if (Math.abs(sb - sa) <= SLAB_EPSILON) continue
    const pa = getPrimary(a)
    const pb = getPrimary(b)
    allEdges.push({
      sa,
      pa,
      slope: (pb - pa) / (sb - sa),
      lo: Math.min(sa, sb),
      hi: Math.max(sa, sb),
    })
  }
  allEdges.sort((a, b) => a.lo - b.lo)

  const slabs: PolygonAxisSlab[] = []
  let activeEdges: SweepEdge[] = []
  let nextEdgeIdx = 0

  for (let i = 0; i + 1 < sortedSecondary.length; i += 1) {
    const s0 = sortedSecondary[i]!
    const s1 = sortedSecondary[i + 1]!
    if (s1 - s0 <= SLAB_EPSILON) continue
    const sMid = (s0 + s1) / 2

    while (nextEdgeIdx < allEdges.length && allEdges[nextEdgeIdx]!.lo < sMid) {
      activeEdges.push(allEdges[nextEdgeIdx]!)
      nextEdgeIdx += 1
    }
    activeEdges = activeEdges.filter((edge) => edge.hi > sMid)

    const slabEdges = [...activeEdges]
    slabs.push({
      s0,
      s1,
      edges: slabEdges,
      fullIntervals: computeSlabIntervals(slabEdges, s0, s1),
    })
  }

  return {
    minS: sortedSecondary[0]!,
    maxS: sortedSecondary[sortedSecondary.length - 1]!,
    slabs,
  }
}

const getPolygonAxisSlabIndex = (
  outline: readonly PcbPoint[],
  axis: "x" | "y",
): PolygonAxisSlabIndex => {
  let cached = polygonSlabIndexCache.get(outline)
  if (!cached) {
    cached = {}
    polygonSlabIndexCache.set(outline, cached)
  }
  if (!cached[axis]) {
    cached[axis] = buildPolygonAxisSlabIndex(outline, axis)
  }
  return cached[axis]!
}

const findFirstSlabIndex = (
  slabs: readonly PolygonAxisSlab[],
  bandMin: number,
): number => {
  let low = 0
  let high = slabs.length
  const threshold = bandMin + SLAB_EPSILON
  while (low < high) {
    const mid = (low + high) >>> 1
    if (slabs[mid]!.s1 <= threshold) {
      low = mid + 1
    } else {
      high = mid
    }
  }
  return low
}

/**
 * Exact intervals along `axis` (`"x"` or `"y"`) such that every point in the
 * band `[start, end] x [bandMin, bandMax]` (for `"x"`) or
 * `[bandMin, bandMax] x [start, end]` (for `"y"`) lies inside or on `outline`.
 *
 * Precomputes elementary vertex-delimited slabs per outline in O(V log V) and
 * caches them via a WeakMap so repeated expansion queries reuse precomputed
 * full-slab intervals and only interpolate partial boundary slabs.
 */
export const getValidIntervalsForAxisBand = (
  outline: readonly PcbPoint[],
  bandMin: number,
  bandMax: number,
  axis: "x" | "y",
): AxisInterval[] => {
  if (bandMax - bandMin <= SLAB_EPSILON) {
    return getScanlineIntervalsAtValue(outline, (bandMin + bandMax) / 2, axis)
  }

  const index = getPolygonAxisSlabIndex(outline, axis)
  const { slabs } = index
  if (slabs.length === 0) return []
  if (
    bandMin < index.minS - SLAB_EPSILON ||
    bandMax > index.maxS + SLAB_EPSILON
  ) {
    return []
  }

  let runningIntervals: AxisInterval[] | null = null
  let singleStart = Number.NEGATIVE_INFINITY
  let singleEnd = Number.POSITIVE_INFINITY
  let isSingle = false

  for (let i = findFirstSlabIndex(slabs, bandMin); i < slabs.length; i += 1) {
    const slab = slabs[i]!
    if (slab.s0 >= bandMax - SLAB_EPSILON) break

    const sub0 = bandMin > slab.s0 ? bandMin : slab.s0
    const sub1 = bandMax < slab.s1 ? bandMax : slab.s1
    if (sub1 - sub0 <= SLAB_EPSILON) continue

    const isFullSlab =
      sub0 <= slab.s0 + SLAB_EPSILON && sub1 >= slab.s1 - SLAB_EPSILON
    const slabIntervals = isFullSlab
      ? slab.fullIntervals
      : computeSlabIntervals(slab.edges, sub0, sub1)

    if (slabIntervals.length === 0) return []

    if (runningIntervals === null && !isSingle) {
      if (slabIntervals.length === 1) {
        singleStart = slabIntervals[0]!.start
        singleEnd = slabIntervals[0]!.end
        isSingle = true
      } else {
        runningIntervals = slabIntervals.map((iv) => ({ ...iv }))
      }
      continue
    }

    if (isSingle && slabIntervals.length === 1) {
      const iv = slabIntervals[0]!
      const nextStart = singleStart > iv.start ? singleStart : iv.start
      const nextEnd = singleEnd < iv.end ? singleEnd : iv.end
      if (nextEnd < nextStart - GEOMETRY_EPSILON) return []
      singleStart = nextStart < nextEnd ? nextStart : nextEnd
      singleEnd = nextStart > nextEnd ? nextStart : nextEnd
      continue
    }

    if (isSingle) {
      runningIntervals = [{ start: singleStart, end: singleEnd }]
      isSingle = false
    }

    runningIntervals = intersectIntervalLists(runningIntervals!, slabIntervals)
    if (runningIntervals.length === 0) return []
  }

  if (isSingle) {
    return [{ start: singleStart, end: singleEnd }]
  }
  return runningIntervals ?? []
}

export const isBoundsInsidePolygon = (
  bounds: PlacementAreaBounds,
  outline: readonly PcbPoint[],
): boolean => {
  const validXIntervals = getValidIntervalsForAxisBand(
    outline,
    bounds.min_y,
    bounds.max_y,
    "x",
  )
  return validXIntervals.some(
    (interval) =>
      interval.start <= bounds.min_x + GEOMETRY_EPSILON &&
      interval.end >= bounds.max_x - GEOMETRY_EPSILON,
  )
}

const getClosestPointOnSegment = (
  point: PcbPoint,
  start: PcbPoint,
  end: PcbPoint,
): PcbPoint => {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const lengthSq = dx * dx + dy * dy
  if (lengthSq <= SLAB_EPSILON * SLAB_EPSILON) {
    return { x: start.x, y: start.y }
  }
  const t = Math.max(
    0,
    Math.min(
      1,
      ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSq,
    ),
  )
  return { x: start.x + t * dx, y: start.y + t * dy }
}

const getClosestPointOnPolygonBoundary = (
  point: PcbPoint,
  outline: readonly PcbPoint[],
): { closestPoint: PcbPoint; distance: number } => {
  let bestPoint = outline[0]!
  let bestDistance = Number.POSITIVE_INFINITY

  for (let i = 0; i < outline.length; i += 1) {
    const start = outline[i]!
    const end = outline[(i + 1) % outline.length]!
    const candidate = getClosestPointOnSegment(point, start, end)
    const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y)
    if (distance < bestDistance) {
      bestDistance = distance
      bestPoint = candidate
    }
  }

  return { closestPoint: bestPoint, distance: bestDistance }
}

export const isPointInsideOrOnPolygon = (
  point: PcbPoint,
  outline: readonly PcbPoint[],
): boolean => {
  const { distance } = getClosestPointOnPolygonBoundary(point, outline)
  if (distance <= GEOMETRY_EPSILON) return true

  let inside = false
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i, i += 1) {
    const xi = outline[i]!.x
    const yi = outline[i]!.y
    const xj = outline[j]!.x
    const yj = outline[j]!.y

    const intersects =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi
    if (intersects) inside = !inside
  }

  return inside
}

export const isPointStrictlyInsidePolygon = (
  x: number,
  y: number,
  outline: readonly PcbPoint[],
): boolean => {
  const point = { x, y }
  const { distance } = getClosestPointOnPolygonBoundary(point, outline)
  if (distance <= GEOMETRY_EPSILON) return false
  return isPointInsideOrOnPolygon(point, outline)
}

export const getPolygonExpansionLimit = (
  bounds: PlacementAreaBounds,
  direction: "left" | "right" | "up" | "down",
  outline: readonly PcbPoint[],
): number => {
  if (direction === "left" || direction === "right") {
    const intervals = getValidIntervalsForAxisBand(
      outline,
      bounds.min_y,
      bounds.max_y,
      "x",
    )
    const containing = intervals.find(
      (interval) =>
        interval.start <= bounds.min_x + GEOMETRY_EPSILON &&
        interval.end >= bounds.max_x - GEOMETRY_EPSILON,
    )
    if (!containing) return 0
    return direction === "left"
      ? Math.max(0, bounds.min_x - containing.start)
      : Math.max(0, containing.end - bounds.max_x)
  }

  const intervals = getValidIntervalsForAxisBand(
    outline,
    bounds.min_x,
    bounds.max_x,
    "y",
  )
  const containing = intervals.find(
    (interval) =>
      interval.start <= bounds.min_y + GEOMETRY_EPSILON &&
      interval.end >= bounds.max_y - GEOMETRY_EPSILON,
  )
  if (!containing) return 0
  return direction === "down"
    ? Math.max(0, bounds.min_y - containing.start)
    : Math.max(0, containing.end - bounds.max_y)
}

const EDGE_TIE_ORDER: Record<ComponentBoardEdgeStatus["edge"], number> = {
  left: 0,
  right: 1,
  bottom: 2,
  top: 3,
}

export type OutsidePolygonBoardEdgeAssessment = {
  status: ComponentBoardEdgeStatus
  /**
   * True only when translating the component by `status.distance` away from
   * `status.edge` (a single cardinal move) places it fully inside the outline.
   */
  hasCardinalClearingMove: boolean
}

/**
 * Compute board-edge status for a component that is known to extend outside
 * a non-rectangular board outline polygon. Prefers the shortest single-axis
 * cardinal translation that moves the entire component inside the polygon.
 * When no single-axis move fits (e.g. diagonal edge or oversized component),
 * the status is still reported as outside but `hasCardinalClearingMove` is
 * false so callers must not suggest a cardinal move.
 */
export const getOutsidePolygonBoardEdgeStatus = (
  bounds: PlacementAreaBounds,
  boardBounds: PlacementAreaBounds,
  outline: readonly PcbPoint[],
  componentName: string,
): OutsidePolygonBoardEdgeAssessment => {
  const candidates: Array<{
    edge: ComponentBoardEdgeStatus["edge"]
    distance: number
  }> = []

  const xIntervals = getValidIntervalsForAxisBand(
    outline,
    bounds.min_y,
    bounds.max_y,
    "x",
  )
  for (const interval of xIntervals) {
    if (interval.end - interval.start + GEOMETRY_EPSILON < bounds.width) {
      continue
    }
    if (bounds.min_x < interval.start) {
      candidates.push({ edge: "left", distance: interval.start - bounds.min_x })
    }
    if (bounds.max_x > interval.end) {
      candidates.push({ edge: "right", distance: bounds.max_x - interval.end })
    }
  }

  const yIntervals = getValidIntervalsForAxisBand(
    outline,
    bounds.min_x,
    bounds.max_x,
    "y",
  )
  for (const interval of yIntervals) {
    if (interval.end - interval.start + GEOMETRY_EPSILON < bounds.height) {
      continue
    }
    if (bounds.min_y < interval.start) {
      candidates.push({
        edge: "bottom",
        distance: interval.start - bounds.min_y,
      })
    }
    if (bounds.max_y > interval.end) {
      candidates.push({ edge: "top", distance: bounds.max_y - interval.end })
    }
  }

  const validCandidates = candidates
    .filter((candidate) => candidate.distance > GEOMETRY_EPSILON)
    .sort((a, b) => {
      if (Math.abs(a.distance - b.distance) > GEOMETRY_EPSILON) {
        return a.distance - b.distance
      }
      return EDGE_TIE_ORDER[a.edge] - EDGE_TIE_ORDER[b.edge]
    })

  const bestCandidate = validCandidates[0]
  if (bestCandidate) {
    return {
      status: {
        component_name: componentName,
        edge: bestCandidate.edge,
        status: "outside",
        distance: bestCandidate.distance,
      },
      hasCardinalClearingMove: true,
    }
  }

  return {
    status: getFallbackOutsidePolygonStatus(
      bounds,
      boardBounds,
      outline,
      componentName,
    ),
    hasCardinalClearingMove: false,
  }
}

const getFallbackOutsidePolygonStatus = (
  bounds: PlacementAreaBounds,
  boardBounds: PlacementAreaBounds,
  outline: readonly PcbPoint[],
  componentName: string,
): ComponentBoardEdgeStatus => {
  const bboxClearances = [
    { edge: "left" as const, clearance: bounds.min_x - boardBounds.min_x },
    { edge: "right" as const, clearance: boardBounds.max_x - bounds.max_x },
    { edge: "bottom" as const, clearance: bounds.min_y - boardBounds.min_y },
    { edge: "top" as const, clearance: boardBounds.max_y - bounds.max_y },
  ]
  const worstBboxOutside = bboxClearances
    .filter((entry) => entry.clearance < -GEOMETRY_EPSILON)
    .sort((a, b) => a.clearance - b.clearance)[0]

  if (worstBboxOutside) {
    return {
      component_name: componentName,
      edge: worstBboxOutside.edge,
      status: "outside",
      distance: Math.abs(worstBboxOutside.clearance),
    }
  }

  const samplePoints: PcbPoint[] = [
    { x: bounds.min_x, y: bounds.min_y },
    { x: bounds.max_x, y: bounds.min_y },
    { x: bounds.max_x, y: bounds.max_y },
    { x: bounds.min_x, y: bounds.max_y },
    { x: (bounds.min_x + bounds.max_x) / 2, y: bounds.min_y },
    { x: (bounds.min_x + bounds.max_x) / 2, y: bounds.max_y },
    { x: bounds.min_x, y: (bounds.min_y + bounds.max_y) / 2 },
    { x: bounds.max_x, y: (bounds.min_y + bounds.max_y) / 2 },
  ]

  let farthestPoint: PcbPoint | null = null
  let farthestClosestPoint: PcbPoint | null = null
  let farthestDistance = -1

  for (const point of samplePoints) {
    if (isPointInsideOrOnPolygon(point, outline)) continue
    const { closestPoint, distance } = getClosestPointOnPolygonBoundary(
      point,
      outline,
    )
    if (distance > farthestDistance) {
      farthestDistance = distance
      farthestPoint = point
      farthestClosestPoint = closestPoint
    }
  }

  if (farthestPoint && farthestClosestPoint && farthestDistance > 0) {
    const dx = farthestClosestPoint.x - farthestPoint.x
    const dy = farthestClosestPoint.y - farthestPoint.y
    const edge: ComponentBoardEdgeStatus["edge"] =
      Math.abs(dx) >= Math.abs(dy)
        ? dx >= 0
          ? "left"
          : "right"
        : dy >= 0
          ? "bottom"
          : "top"
    return {
      component_name: componentName,
      edge,
      status: "outside",
      distance: farthestDistance,
    }
  }

  // Fallback when all sample points lie inside the polygon but an interior
  // reflex vertex intrudes into the rectangle.
  let deepestIntrusion = 0
  let deepestEdge: ComponentBoardEdgeStatus["edge"] = "top"
  for (const vertex of outline) {
    if (
      vertex.x <= bounds.min_x + GEOMETRY_EPSILON ||
      vertex.x >= bounds.max_x - GEOMETRY_EPSILON ||
      vertex.y <= bounds.min_y + GEOMETRY_EPSILON ||
      vertex.y >= bounds.max_y - GEOMETRY_EPSILON
    ) {
      continue
    }
    const edgeDepths: Array<{
      edge: ComponentBoardEdgeStatus["edge"]
      depth: number
    }> = [
      { edge: "left", depth: vertex.x - bounds.min_x },
      { edge: "right", depth: bounds.max_x - vertex.x },
      { edge: "bottom", depth: vertex.y - bounds.min_y },
      { edge: "top", depth: bounds.max_y - vertex.y },
    ]
    edgeDepths.sort((a, b) => a.depth - b.depth)
    const minDepth = edgeDepths[0]!
    if (minDepth.depth > deepestIntrusion) {
      deepestIntrusion = minDepth.depth
      deepestEdge = minDepth.edge
    }
  }

  return {
    component_name: componentName,
    edge: deepestEdge,
    status: "outside",
    distance: deepestIntrusion,
  }
}

/**
 * Upper bound on outline-derived empty-space sample values per axis. Curved
 * outlines (e.g. circles approximated by hundreds of vertices) would otherwise
 * create a large Cartesian product of seeds.
 */
export const MAX_OUTLINE_SAMPLE_VALUES_PER_AXIS = 16

/**
 * Midpoints between consecutive distinct outline coordinates along `axis`,
 * evenly down-sampled to at most `maxCount` values so seed count stays bounded.
 */
export const getOutlineSampleAxisValues = (
  outline: readonly PcbPoint[],
  axis: "x" | "y",
  maxCount = MAX_OUTLINE_SAMPLE_VALUES_PER_AXIS,
): number[] => {
  const coords = deduplicateSortedValues(
    outline.map((point) => (axis === "x" ? point.x : point.y)),
  )
  const midpoints: number[] = []
  for (let i = 0; i + 1 < coords.length; i += 1) {
    midpoints.push((coords[i]! + coords[i + 1]!) / 2)
  }
  if (maxCount <= 0) return []
  if (midpoints.length <= maxCount) return midpoints

  const sampled: number[] = []
  const step = midpoints.length / maxCount
  for (let i = 0; i < maxCount; i += 1) {
    sampled.push(midpoints[Math.floor(i * step + step / 2)]!)
  }
  return sampled
}
