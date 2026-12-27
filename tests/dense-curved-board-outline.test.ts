import { expect, test } from "bun:test"
import { analyzeAllPlacements } from "../lib/index"

const CIRCLE_VERTEX_COUNT = 256
const CIRCLE_RADIUS_MM = 25

const circularOutline = Array.from({ length: CIRCLE_VERTEX_COUNT }, (_, i) => {
  const angle = (2 * Math.PI * i) / CIRCLE_VERTEX_COUNT
  return {
    x: CIRCLE_RADIUS_MM * Math.cos(angle),
    y: CIRCLE_RADIUS_MM * Math.sin(angle),
  }
})

test("256-vertex 50mm circular outline stays fast and keeps empty spaces inside", () => {
  const startedAt = performance.now()
  const circleReport = analyzeAllPlacements([
    {
      type: "pcb_board",
      center: { x: 0, y: 0 },
      width: 50,
      height: 50,
      outline: circularOutline,
    },
  ]).getReport()
  const elapsedMs = performance.now() - startedAt

  // Generous CI headroom; unbounded sampling previously took ~25s.
  expect(elapsedMs).toBeLessThan(500)
  expect(circleReport.boardTopLayer?.boardArea).toBeGreaterThan(1960)
  expect(circleReport.boardTopLayer?.boardArea).toBeLessThan(1964)
  expect(circleReport.boardTopLayer?.largeEmptySpaces.length).toBeGreaterThan(0)
  for (const space of circleReport.boardTopLayer?.largeEmptySpaces ?? []) {
    for (const corner of [
      { x: space.bounds.min_x, y: space.bounds.min_y },
      { x: space.bounds.max_x, y: space.bounds.min_y },
      { x: space.bounds.max_x, y: space.bounds.max_y },
      { x: space.bounds.min_x, y: space.bounds.max_y },
    ]) {
      expect(Math.hypot(corner.x, corner.y)).toBeLessThanOrEqual(
        CIRCLE_RADIUS_MM + 1e-6,
      )
    }
  }
})

test("notched [20,40]^2 board with 2mm occupied cross strips finds all four free quadrants", () => {
  const report = analyzeAllPlacements([
    {
      type: "pcb_board",
      center: { x: 30, y: 30 },
      width: 20,
      height: 20,
      outline: [
        { x: 20, y: 20 },
        { x: 40, y: 20 },
        { x: 40, y: 39 },
        { x: 39, y: 39 },
        { x: 39, y: 40 },
        { x: 20, y: 40 },
      ],
    },
    {
      type: "source_component",
      source_component_id: "source_h1",
      name: "H1",
      ftype: "simple_chip",
    },
    {
      type: "pcb_component",
      source_component_id: "source_h1",
      pcb_component_id: "pcb_h1",
      center: { x: 30, y: 30 },
      width: 20,
      height: 2,
      layer: "top",
    },
    {
      type: "pcb_courtyard_rect",
      pcb_component_id: "pcb_h1",
      center: { x: 30, y: 30 },
      width: 20,
      height: 2,
      layer: "top",
    },
    {
      type: "source_component",
      source_component_id: "source_v1",
      name: "V1",
      ftype: "simple_chip",
    },
    {
      type: "pcb_component",
      source_component_id: "source_v1",
      pcb_component_id: "pcb_v1",
      center: { x: 30, y: 30 },
      width: 2,
      height: 20,
      layer: "top",
    },
    {
      type: "pcb_courtyard_rect",
      pcb_component_id: "pcb_v1",
      center: { x: 30, y: 30 },
      width: 2,
      height: 20,
      layer: "top",
    },
  ]).getReport()

  const spaces = report.boardTopLayer?.largeEmptySpaces ?? []
  expect(spaces).toHaveLength(4)
  const sortedAreas = spaces
    .map((space) => Math.round(space.area))
    .sort((a, b) => a - b)
  expect(sortedAreas).toEqual([72, 81, 81, 81])
})

test("diagonal triangular board overhang omits non-clearing cardinal suggested_move", () => {
  // Triangle (0,0),(10,0),(0,10) with a 4x4 part centered at (7,7): no single
  // cardinal move fits it inside, so no cardinal move may be suggested.
  const triangleAnalysis = analyzeAllPlacements([
    {
      type: "pcb_board",
      center: { x: 5, y: 5 },
      width: 10,
      height: 10,
      outline: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 0, y: 10 },
      ],
    },
    {
      type: "source_component",
      source_component_id: "source_u1",
      name: "U1",
      ftype: "simple_chip",
    },
    {
      type: "pcb_component",
      source_component_id: "source_u1",
      pcb_component_id: "pcb_u1",
      center: { x: 7, y: 7 },
      width: 4,
      height: 4,
      layer: "top",
    },
  ])
  const offBoard = triangleAnalysis
    .getIssues()
    .filter((issue) => issue.type === "off_board")
  expect(offBoard).toHaveLength(1)
  expect(offBoard[0]?.componentA).toBe("U1")
  expect(offBoard[0]?.suggested_move).toBeUndefined()
  expect(triangleAnalysis.getString()).not.toContain("Suggested move: move U1")
})
