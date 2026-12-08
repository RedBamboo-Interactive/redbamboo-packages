// Golden program for the components added with charts (2026-12-08), written positionally as stored messages are.
// Like fixtures.cjs: never edit an existing line; add new ones.
module.exports = [
  'root = Card("Charts", [line, area, cols, stackedCols, pie, prog, progMax, steps, trend], "Golden", "none")',
  'line = LineChart(["Mon", "Tue", "Wed"], [[1, 2, 3], [3, 2, 1]], ["Nova", "Code"], " h")',
  'area = LineChart(["Mon", "Tue"], [[1, 2]], ["Nova"], "", true)',
  'cols = ColumnChart(["Q1", "Q2"], [[4, 5], [2, 3]], ["Plan", "Real"], " k")',
  'stackedCols = ColumnChart(["Q1", "Q2"], [[4, 5], [2, 3]], ["Plan", "Real"], "", true)',
  'pie = PieChart(["Cards", "S8", "Nightly"], [14, 9, 4], " h")',
  'prog = Progress("Phase 5", 40)',
  'progMax = Progress("Levels", 3, 5, "boss left")',
  'steps = Steps(["Gallery", "Charts", "Viewer"], 1, ["live", "now", "next"])',
  'trend = Metric("Messages", 458, "today", [300, 380, 420, 458])',
].join("\n")
