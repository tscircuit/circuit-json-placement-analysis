import { expect, test } from "bun:test"
import { getBoardBounds } from "../lib/getBoardBounds"
import { analyzeAllPlacements, analyzeComponentPlacement } from "../lib/index"

test("ignores zero and negative board dimensions instead of reporting false off_board issues", () => {
  expect(
    getBoardBounds({ center: { x: 0, y: 0 }, width: 0, height: 10 }),
  ).toBeNull()
  expect(
    getBoardBounds({ center: { x: 0, y: 0 }, width: 10, height: 0 }),
  ).toBeNull()
  expect(
    getBoardBounds({ center: { x: 0, y: 0 }, width: -20, height: 10 }),
  ).toBeNull()

  const autoSizedBoardCircuit = [
    {
      type: "pcb_board",
      center: { x: 0, y: 0 },
      width: 0,
      height: 0,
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
      center: { x: 4, y: -3 },
      width: 3,
      height: 3,
      layer: "top",
    },
  ]

  const allPlacements = analyzeAllPlacements(autoSizedBoardCircuit)
  expect(allPlacements.getIssues()).toEqual([])
  expect(allPlacements.getReport().components[0]?.boardEdgeStatus).toBeNull()
  expect(allPlacements.getReport().boardTopLayer).toBeNull()
  expect(
    analyzeComponentPlacement(autoSizedBoardCircuit, "U1").getString(),
  ).not.toContain("[offboard]")
})
