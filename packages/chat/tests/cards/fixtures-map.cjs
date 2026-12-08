// Golden program for Map, added 2026-12-08, written positionally as stored messages are. Like fixtures.cjs: never
// edit an existing line; add new ones.
module.exports = [
  'root = Card("Places", [lake, pick, one], "Golden")',
  '$spot = "Vevey"',
  'lake = Map([[46.5197, 6.6323], [46.2044, 6.1432], [46.4628, 6.8419]], ["Lausanne", "Genève", "Vevey"])',
  'pick = Map([[46.5197, 6.6323], [46.4628, 6.8419]], ["Lausanne", "Vevey"], 11, "spot", $spot)',
  'one = Map([[46.5197, 6.6323]], ["Lausanne"])',
].join("\n")
