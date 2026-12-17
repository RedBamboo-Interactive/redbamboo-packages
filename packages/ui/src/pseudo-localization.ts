import { parse, TYPE, type MessageFormatElement } from "@formatjs/icu-messageformat-parser"

const plain = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
const accented = "àƀçđëƒğħïĵķľɱñöþɋřšŧüṽŵẋÿžÀƁÇĐËƑĞĦÏĴĶĽṀÑÖÞɊŘŠŦÜṼŴẊŸŽ"

function expandLiteral(text: string): string {
  let letters = 0
  return text.replace(/[A-Za-z]/g, char => {
    const replacement = accented[plain.indexOf(char)]
    const before = Math.round(letters++ * 0.35)
    return replacement.repeat(1 + Math.round(letters * 0.35) - before)
  })
}

function pseudoMessage(message: string): string {
  let result = ""
  let offset = 0
  function visit(elements: MessageFormatElement[]) {
    for (const element of elements) {
      if (element.type === TYPE.literal && element.location) {
        const { start, end } = element.location
        result += message.slice(offset, start.offset) + expandLiteral(message.slice(start.offset, end.offset))
        offset = end.offset
      } else if (element.type === TYPE.plural || element.type === TYPE.select) {
        for (const option of Object.values(element.options)) visit(option.value)
      }
    }
  }
  visit(parse(message, { captureLocation: true, ignoreTag: true }))
  return "⟦" + result + message.slice(offset) + "⟧"
}

export function pseudoMessages(messages: Readonly<Record<string, string>>) {
  return Object.fromEntries(Object.entries(messages).map(([key, message]) => [key, pseudoMessage(message)]))
}
