// Golden program for the interactive components and chart picking added 2026-12-08, written positionally as stored
// messages are. Like fixtures.cjs: never edit an existing line; add new ones.
module.exports = [
  'root = Card("Inputs", [compare, rank, date, dateTime, cal, pickBars, pickLine, pickCols, pickPie], "Golden")',
  '$rank = ["B", "A", "C"]',
  '$date = "2026-12-24"',
  '$when = ""',
  '$day = "2026-12-08"',
  '$q = "Q2"',
  'compare = ImageCompare("/api/assets/a.png", "/api/assets/b.png", "Draft", "Final")',
  'rank = Rank("rank", ["A", "B", "C"], $rank)',
  'date = DateField("date", "Due", false, "2026-12-01", "2027-01-31", $date)',
  'dateTime = DateField("when", "Meet at", true, "", "", $when)',
  'cal = Calendar("day", ["2026-12-08", "2026-12-24T18:00"], ["Cards", "Dinner"], "2026-12", $day)',
  'pickBars = BarChart(["A", "B"], [3, 5], " msgs", "bar", $q)',
  'pickLine = LineChart(["Q1", "Q2"], [[1, 2]], ["Nova"], "", false, "q", $q)',
  'pickCols = ColumnChart(["Q1", "Q2"], [[4, 5]], ["Plan"], "", false, "q", $q)',
  'pickPie = PieChart(["Q1", "Q2"], [4, 5], "", "q", $q)',
].join("\n")
