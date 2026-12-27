import { expect, test } from "bun:test"
import { analyzeAllPlacements, analyzeComponentPlacement } from "../lib/index"
import { flexTailOutline } from "./fixtures/asymmetric-flex-tail"

const L_SHAPED_OUTLINE = [
  { x: 0, y: 0 },
  { x: 30, y: 0 },
  { x: 30, y: 10 },
  { x: 10, y: 10 },
  { x: 10, y: 20 },
  { x: 0, y: 20 },
]

const makeLBoardCircuit = (outline = L_SHAPED_OUTLINE) => [
  {
    type: "pcb_board",
    pcb_board_id: "pcb_board_0",
    center: { x: 15, y: 10 },
    width: 30,
    height: 20,
    outline,
  },
  {
    type: "source_component",
    source_component_id: "source_r1",
    name: "R1",
    ftype: "simple_resistor",
  },
  {
    type: "pcb_component",
    source_component_id: "source_r1",
    pcb_component_id: "pcb_r1",
    center: { x: 25, y: 5 },
    width: 1.56,
    height: 0.68,
    layer: "top",
  },
  {
    type: "pcb_courtyard_rect",
    pcb_component_id: "pcb_r1",
    center: { x: 25, y: 5 },
    width: 2,
    height: 1,
    layer: "top",
  },
  {
    type: "source_component",
    source_component_id: "source_r2",
    name: "R2",
    ftype: "simple_resistor",
  },
  {
    type: "pcb_component",
    source_component_id: "source_r2",
    pcb_component_id: "pcb_r2",
    center: { x: 5, y: 17 },
    width: 1.56,
    height: 0.68,
    layer: "top",
  },
  {
    type: "pcb_courtyard_rect",
    pcb_component_id: "pcb_r2",
    center: { x: 5, y: 17 },
    width: 2,
    height: 1,
    layer: "top",
  },
  {
    type: "source_component",
    source_component_id: "source_r3",
    name: "R3",
    ftype: "simple_resistor",
  },
  {
    type: "pcb_component",
    source_component_id: "source_r3",
    pcb_component_id: "pcb_r3",
    center: { x: -5, y: 5 },
    width: 1.56,
    height: 0.68,
    layer: "top",
  },
  {
    type: "pcb_courtyard_rect",
    pcb_component_id: "pcb_r3",
    center: { x: -5, y: 5 },
    width: 2,
    height: 1,
    layer: "top",
  },
  {
    type: "source_component",
    source_component_id: "source_r4",
    name: "R4",
    ftype: "simple_resistor",
  },
  {
    type: "pcb_component",
    source_component_id: "source_r4",
    pcb_component_id: "pcb_r4",
    center: { x: 20, y: 15 },
    width: 1.56,
    height: 0.68,
    layer: "top",
  },
  {
    type: "pcb_courtyard_rect",
    pcb_component_id: "pcb_r4",
    center: { x: 20, y: 15 },
    width: 2,
    height: 1,
    layer: "top",
  },
]

test("L-shaped outlined board reports notch off-board components, polygon area, and interior empty spaces", () => {
  const circuit = makeLBoardCircuit()
  const analysis = analyzeAllPlacements(circuit)
  const report = analysis.getReport()

  const offBoardIssues = analysis
    .getIssues()
    .filter((issue) => issue.type === "off_board")
  expect(offBoardIssues.map((issue) => issue.componentA).sort()).toEqual([
    "R3",
    "R4",
  ])

  const r4Issue = offBoardIssues.find((issue) => issue.componentA === "R4")
  expect(r4Issue).toMatchObject({
    type: "off_board",
    componentA: "R4",
    suggested_move: "move R4 5.34mm down to clear top edge",
  })
  expect(r4Issue?.clearance).toBeCloseTo(-5.34, 4)

  const statusByName = new Map(
    report.components.map((component) => [
      component.componentName,
      component.boardEdgeStatus,
    ]),
  )
  expect(statusByName.get("R1")?.status).toBe("inside")
  expect(statusByName.get("R2")?.status).toBe("inside")
  expect(statusByName.get("R3")).toMatchObject({
    edge: "left",
    status: "outside",
  })
  expect(statusByName.get("R4")).toMatchObject({
    edge: "top",
    status: "outside",
  })
  expect(statusByName.get("R4")?.distance).toBeCloseTo(5.34, 4)

  // True area of L-shape (30x10 + 10x10) is 400mm^2, not bounding box 600mm^2.
  expect(report.boardTopLayer?.boardArea).toBeCloseTo(400, 4)
  // Only R1 (2mm^2) and R2 (2mm^2) occupy the board; R3 and R4 are off-board.
  expect(report.boardTopLayer?.occupiedArea).toBeCloseTo(4, 4)
  expect(report.boardTopLayer?.utilizationPercent).toBeCloseTo(1, 4)

  // Every reported empty space must lie completely inside the L-shaped outline
  // (never intruding into the missing notch x > 10 && y > 10).
  expect(report.boardTopLayer?.largeEmptySpaces.length).toBeGreaterThan(0)
  for (const space of report.boardTopLayer?.largeEmptySpaces ?? []) {
    const intrudesIntoNotch =
      space.bounds.max_x > 10 + 1e-6 && space.bounds.max_y > 10 + 1e-6
    expect(intrudesIntoNotch).toBe(false)
  }

  expect(analyzeComponentPlacement(circuit, "R4").getString()).toContain(
    "[offboard]",
  )
})

test("clockwise outlines and explicitly closed vertex rings produce identical polygon analysis", () => {
  const ccwReport = analyzeAllPlacements(makeLBoardCircuit()).getReport()
  const cwClosedOutline = [
    ...[...L_SHAPED_OUTLINE].reverse(),
    L_SHAPED_OUTLINE[L_SHAPED_OUTLINE.length - 1]!,
  ]
  const cwReport = analyzeAllPlacements(
    makeLBoardCircuit(cwClosedOutline),
  ).getReport()

  expect(cwReport.boardTopLayer?.boardArea).toBeCloseTo(
    ccwReport.boardTopLayer!.boardArea,
    4,
  )
  expect(cwReport.boardTopLayer?.occupiedArea).toBeCloseTo(
    ccwReport.boardTopLayer!.occupiedArea,
    4,
  )
  expect(
    cwReport.issues
      .filter((issue) => issue.type === "off_board")
      .map((issue) => ({
        componentA: issue.componentA,
        suggested_move: issue.suggested_move,
      })),
  ).toEqual(
    ccwReport.issues
      .filter((issue) => issue.type === "off_board")
      .map((issue) => ({
        componentA: issue.componentA,
        suggested_move: issue.suggested_move,
      })),
  )
})

test("chamfered diagonal board edge detects overhanging parts, clips occupied area, and keeps empty spaces inside", () => {
  // 30x20 rectangle with bottom-right 10x10 corner cut along x - y = 20 (area = 550mm^2)
  const chamferedOutline = [
    { x: 0, y: 0 },
    { x: 20, y: 0 },
    { x: 30, y: 10 },
    { x: 30, y: 20 },
    { x: 0, y: 20 },
  ]
  const circuit = [
    {
      type: "pcb_board",
      pcb_board_id: "pcb_board_0",
      center: { x: 15, y: 10 },
      width: 30,
      height: 20,
      outline: chamferedOutline,
    },
    {
      type: "source_component",
      source_component_id: "source_u1",
      name: "U1",
      ftype: "simple_chip",
    },
    {
      // [22, 26] x [2, 4]: bottom-right corner (26, 2) is outside x - y <= 20;
      // moving left 4mm -> [18, 22] x [2, 4] or up 4mm -> [22, 26] x [6, 8] fits inside.
      type: "pcb_component",
      source_component_id: "source_u1",
      pcb_component_id: "pcb_u1",
      center: { x: 24, y: 3 },
      width: 4,
      height: 2,
      layer: "top",
    },
    {
      type: "pcb_courtyard_rect",
      pcb_component_id: "pcb_u1",
      center: { x: 24, y: 3 },
      width: 4,
      height: 2,
      layer: "top",
    },
  ]

  const analysis = analyzeAllPlacements(circuit)
  const report = analysis.getReport()
  const offBoard = analysis
    .getIssues()
    .filter((issue) => issue.type === "off_board")

  expect(offBoard).toHaveLength(1)
  expect(offBoard[0]?.componentA).toBe("U1")
  expect(offBoard[0]?.clearance).toBeCloseTo(-4, 4)

  expect(report.boardTopLayer?.boardArea).toBeCloseTo(550, 4)
  // Intersection of [22, 26] x [2, 4] with x - y <= 20 is triangle
  // (22, 2)-(24, 4)-(22, 4), area = 0.5 * 2 * 2 = 2mm^2.
  expect(report.boardTopLayer?.occupiedArea).toBeCloseTo(2, 4)

  for (const space of report.boardTopLayer?.largeEmptySpaces ?? []) {
    // Bottom-right corner of every empty space must satisfy x - y <= 20.
    expect(space.bounds.max_x - space.bounds.min_y).toBeLessThanOrEqual(
      20 + 1e-5,
    )
  }
})

test("component outside an asymmetric flex tail notch is flagged off-board", () => {
  const circuit = [
    {
      type: "pcb_board",
      center: { x: 0, y: 0 },
      width: 35,
      height: 10,
      outline: flexTailOutline,
    },
    {
      type: "source_component",
      source_component_id: "source_r_out",
      name: "R_OUT",
      ftype: "simple_resistor",
    },
    {
      type: "pcb_component",
      source_component_id: "source_r_out",
      pcb_component_id: "pcb_r_out",
      center: { x: 20, y: 3.5 },
      width: 2,
      height: 1,
      layer: "top",
    },
  ]

  const analysis = analyzeAllPlacements(circuit)
  const offBoard = analysis
    .getIssues()
    .filter((issue) => issue.type === "off_board")

  expect(offBoard).toMatchObject([
    {
      componentA: "R_OUT",
      clearance: -2,
      suggested_move: "move R_OUT 2mm down to clear top edge",
    },
  ])
})

test("oversized component inside a concave bounding box still reports off-board", () => {
  const circuit = [
    {
      type: "pcb_board",
      center: { x: 15, y: 10 },
      width: 30,
      height: 20,
      outline: L_SHAPED_OUTLINE,
    },
    {
      type: "source_component",
      source_component_id: "source_u_big",
      name: "U_BIG",
      ftype: "simple_chip",
    },
    {
      // [14, 26] x [8, 20]: inside [0, 30] x [0, 20] bounding box,
      // wider than upper wing (10mm) and taller than lower wing (10mm).
      type: "pcb_component",
      source_component_id: "source_u_big",
      pcb_component_id: "pcb_u_big",
      center: { x: 20, y: 14 },
      width: 12,
      height: 12,
      layer: "top",
    },
  ]

  const analysis = analyzeAllPlacements(circuit)
  const offBoard = analysis
    .getIssues()
    .filter((issue) => issue.type === "off_board")

  expect(offBoard).toHaveLength(1)
  expect(offBoard[0]?.componentA).toBe("U_BIG")
  expect(analysis.getReport().components[0]?.boardEdgeStatus?.status).toBe(
    "outside",
  )
})

test("zero-area collinear outline falls back to rectangular board dimensions", () => {
  const circuit = [
    {
      type: "pcb_board",
      center: { x: 0, y: 0 },
      width: 20,
      height: 10,
      outline: [
        { x: 0, y: 0 },
        { x: 10, y: 5 },
        { x: 20, y: 10 },
      ],
    },
    {
      type: "source_component",
      source_component_id: "source_r1",
      name: "R1",
      ftype: "simple_resistor",
    },
    {
      type: "pcb_component",
      source_component_id: "source_r1",
      pcb_component_id: "pcb_r1",
      center: { x: 0, y: 0 },
      width: 2,
      height: 1,
      layer: "top",
    },
  ]

  const report = analyzeAllPlacements(circuit).getReport()
  expect(report.boardTopLayer?.boardArea).toBeCloseTo(200, 4)
  expect(report.issues.filter((issue) => issue.type === "off_board")).toEqual(
    [],
  )
})
