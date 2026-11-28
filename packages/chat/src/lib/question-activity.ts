import type { MessagePart, QuestionActivityAnswer } from "../types"

interface Resolution {
  provider?: string | null
  content?: string | null
  messageId?: string | null
  requestId?: string | null
  toolResult?: string | null
  kind?: string | null
}

function parseJson(value?: string | null): unknown {
  try { return value ? JSON.parse(value) : null } catch { return null }
}

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined
}

/** One square for a successful native Codex answer. Older records have the
 * question text but did not store the submitted answer. */
export function questionActivityPart(resolution: Resolution, legacyQuestions?: string): MessagePart | null {
  const id = resolution.requestId || resolution.messageId
  if (resolution.provider !== "codex" || resolution.kind === "permission" || resolution.content !== "answered" || !id)
    return null

  const decoded = objectOf(parseJson(resolution.toolResult))
  const receipt = decoded?.type === "codex-question-answer" && decoded.version === 1 ? decoded : undefined
  const questions = receipt?.questions ?? parseJson(legacyQuestions)
  if (!Array.isArray(questions)) return null
  const answers = objectOf(receipt?.answers)
  const details = questions.flatMap((item): QuestionActivityAnswer[] => {
    const question = objectOf(item)
    if (!question || typeof question.question !== "string" || !question.question.trim()) return []
    const secret = "isSecret" in question && question.isSecret !== false
    const value = !secret && typeof question.id === "string" && answers && Object.hasOwn(answers, question.id)
      ? answers[question.id] : undefined
    const values = Array.isArray(value) ? value.filter((answer): answer is string => typeof answer === "string") : undefined
    return [{ question: question.question, secret, ...(values?.length ? { answers: values } : {}) }]
  })
  if (!details.length) return null
  return { type: "question_activity", content: "", messageId: id, questionAnswers: details }
}
