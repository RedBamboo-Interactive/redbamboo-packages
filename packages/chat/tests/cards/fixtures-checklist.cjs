// Golden program for Checklist, added 2026-12-18, written positionally as stored messages are. Like fixtures.cjs:
// never edit an existing line; add new ones.
module.exports = [
  'root = Card("Shopping", [shop, home], "Golden")',
  '$shop = ["cloths"]',
  '$home = []',
  'shop = Checklist("Cleaning supplies", [{id: "cloths", label: "Microfibre cloths", detail: "3 cloths", price: "CHF 1.70", image: "/api/assets/cloths.png", link: "https://www.coop.ch/de/p/6818979"}, {id: "sponges", label: "Sponges", price: "CHF 4.85", link: "javascript:alert(1)"}], $shop)',
  'home = Checklist("Before she arrives", [{label: "Clean mop head"}, {label: "Fresh towels", detail: "If she is changing them"}, {label: "Clean mop head"}], $home)',
].join("\n")
