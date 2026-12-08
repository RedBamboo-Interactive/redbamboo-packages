import { leafCards } from "./library"

/**
 * The authoring contract an Agent needs for leaf-cards@1: syntax, component signatures, built-in functions and
 * actions, generated from the library so it can never drift from what renders. Leaf-specific guidance (when to use
 * a card, voice, unsent state) belongs to the Skill that embeds this text, not here.
 */
export function leafCardsAuthoringContract(): string {
  return leafCards.prompt({
    preamble: "",
    inlineMode: false,
    toolCalls: false,
    bindings: true,
    builtinFunctions: true,
    editMode: false,
    additionalRules: [
      "Every card's root is a Card: `root = Card(\"Title\", [children...], \"optional subtitle\")`.",
      "Write a card inside a fenced ```openui-lang block in an ordinary reply; prose stays outside the fence.",
      "Never use Query or Mutation: a card has no data access. Allowed actions are @ToAssistant, @OpenUrl, @Set and @Reset.",
    ],
  }).trim()
}
