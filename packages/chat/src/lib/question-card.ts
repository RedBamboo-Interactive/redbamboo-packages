import type { MessagePart, PendingQuestion, StructuredQuestion } from "../types"
import { parseStructuredQuestions } from "./process-stream-event.ts"
import type { ActivityTimelineRow } from "./activity-timeline.ts"

/** One assistant row owns the live control even when its source block is split. */
export function questionCardRowKey(rows: readonly ActivityTimelineRow[], assistantIndex: number): string | undefined {
  const candidates = rows.filter(row => row.kind !== "event-row" && row.sourceIndices.includes(assistantIndex))
  return (candidates.filter(row => row.block.parts.some(
    part => part.type === "tool_use" && part.toolName === "AskUserQuestion",
  )).at(-1) ?? candidates.at(-1))?.key
}

export interface QuestionCardContent {
  question: string
  questions: StructuredQuestion[] | null
}

/**
 * Resolve the content shown by a question card.
 *
 * A live `question` control event is authoritative and may arrive while the
 * matching AskUserQuestion tool-use part is still marked partial. Prefer its
 * payload so the card does not wait for a later tool result to become visible.
 * Without live control state (settled history, or the gap between
 * `question_resolved` and the tool result) the card falls back to the
 * transcript part. That part may still be marked partial: the stream keeps the
 * tail part partial until another part follows, and nothing follows a parked
 * question until its tool result. Tool-use input is never accumulated across
 * events, so a partial AskUserQuestion part already carries its full input.
 */
export function resolveQuestionCardContent(
  pendingQuestion: PendingQuestion | null | undefined,
  askQuestionPart: MessagePart | undefined,
): QuestionCardContent | null {
  if (pendingQuestion) {
    return {
      question: pendingQuestion.question || "The assistant is asking a question...",
      questions: pendingQuestion.questions ?? null,
    }
  }

  if (!askQuestionPart?.toolInput) return null

  try {
    const parsed = JSON.parse(askQuestionPart.toolInput)
    const questions = parseStructuredQuestions(parsed)
    if (questions) {
      return {
        question: questions[0].question || "The assistant is asking a question...",
        questions,
      }
    }
    if (typeof parsed.question === "string") {
      return { question: parsed.question, questions: null }
    }
  } catch {
    return { question: askQuestionPart.toolInput, questions: null }
  }

  return null
}

const SINGLE_MARKDOWN_IMAGE = /^\s*!\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"\n]*")?\s*\)\s*$/

/**
 * When every option of a question previews exactly one Markdown image, the question is a choice between images:
 * the sources, in option order. Null otherwise, including when any source is not an allowed media URL (http(s) or
 * a same-origin path), so one bad option never drops a single tile silently.
 */
export function questionImageOptions(question: StructuredQuestion, isAllowed: (src: string) => boolean): string[] | null {
  if (!question.options.length) return null
  const sources: string[] = []
  for (const option of question.options) {
    const src = option.preview ? SINGLE_MARKDOWN_IMAGE.exec(option.preview)?.[1] : undefined
    if (!src || !isAllowed(src)) return null
    sources.push(src)
  }
  return sources
}
