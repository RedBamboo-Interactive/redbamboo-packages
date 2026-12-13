import { useState, useRef, useCallback, useEffect, useLayoutEffect } from "react"
import type { MessageBlock, SpeechBackend, VoiceInputState, VoiceInputHandle, SendOptions } from "../types"
import { AudioRecorder } from "../lib/audio-recorder"
import { filterConversation } from "../lib/conversation-filter"
import { GLOBAL_PUSH_TO_TALK_EVENT, parseGlobalPushToTalkDetail } from "../lib/global-push-to-talk"
import { useUiEnvironment } from "@redbamboo/ui"

export interface VoiceInputParams {
  speech: SpeechBackend
  messages: MessageBlock[]
  onSend: (content: string, options?: SendOptions) => void
  onAnswerQuestion?: (answer: string, payload?: import("../types").QuestionAnswerPayload) => void
  pendingQuestion?: boolean
  disabled?: boolean
  scopeKey?: string | null
  pushToTalkKey?: string
  globalPushToTalk?: boolean
}

const NOOP_HANDLE: VoiceInputHandle = {
  state: "idle",
  error: null,
  transcript: null,
  interimTranscript: null,
  startRecording: async () => {},
  stopRecording: async () => {},
  cancelRecording: () => {},
}

export function useVoiceInput(params: VoiceInputParams | null): VoiceInputHandle {
  const environment = useUiEnvironment()
  const speech = params?.speech
  const messages = params?.messages ?? []
  const onSend = params?.onSend ?? (() => {})
  const onAnswerQuestion = params?.onAnswerQuestion
  const pendingQuestion = params?.pendingQuestion
  const disabled = params?.disabled ?? !params
  const scopeKey = params?.scopeKey
  const pushToTalkKey = params?.pushToTalkKey ?? "F13"
  const globalPushToTalk = params?.globalPushToTalk ?? false
  const [state, setState] = useState<VoiceInputState>("idle")
  const [error, setError] = useState<string | null>(null)
  const [transcript, setTranscript] = useState<string | null>(null)
  const [interimTranscript, setInterimTranscript] = useState<string | null>(null)

  const recorderRef = useRef<AudioRecorder | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const stateRef = useRef<VoiceInputState>("idle")
  const pushToTalkPressedRef = useRef(false)

  const messagesRef = useRef(messages)
  messagesRef.current = messages
  const onSendRef = useRef(onSend)
  onSendRef.current = onSend
  const onAnswerRef = useRef(onAnswerQuestion)
  onAnswerRef.current = onAnswerQuestion
  const pendingRef = useRef(pendingQuestion)
  pendingRef.current = pendingQuestion
  const speechRef = useRef(speech)
  speechRef.current = speech
  const activeRef = useRef(!!params)
  activeRef.current = !!params

  const syncState = useCallback((s: VoiceInputState) => {
    stateRef.current = s
    setState(s)
  }, [])

  const startRecording = useCallback(async () => {
    if (stateRef.current !== "idle" || recorderRef.current || disabled || !activeRef.current) return

    const recorder = new AudioRecorder()
    recorderRef.current = recorder
    try {
      await recorder.start()
    } catch {
      recorder.dispose()
      if (recorderRef.current !== recorder) return
      recorderRef.current = null
      setError("Microphone access denied")
      syncState("error")
      setTimeout(() => {
        if (stateRef.current === "error") syncState("idle")
      }, 3000)
      return
    }

    if (recorderRef.current !== recorder) {
      recorder.dispose()
      return
    }
    setError(null)
    setTranscript(null)
    setInterimTranscript(null)
    syncState("recording")
  }, [disabled, syncState])

  const stopRecording = useCallback(async () => {
    const recorder = recorderRef.current
    if (stateRef.current !== "recording" || !recorder) return

    syncState("processing")
    const abort = new AbortController()
    abortRef.current = abort

    try {
      const audioBlob = await recorder.stop()
      if (abort.signal.aborted) return
      const rawText = await speechRef.current!.transcribe(audioBlob, abort.signal)
      if (abort.signal.aborted) return

      const trimmed = rawText.trim()
      setTranscript(trimmed)

      if (!trimmed) {
        syncState("idle")
        return
      }

      setInterimTranscript(trimmed)

      let finalText = trimmed
      if (speechRef.current?.reformulate) {
        const context = filterConversation(messagesRef.current)
        finalText = await speechRef.current!.reformulate(trimmed, context, abort.signal)
        if (abort.signal.aborted) return
      }

      setInterimTranscript(null)

      if (pendingRef.current && onAnswerRef.current) {
        // Spoken answers are freeform by nature — the same `response` channel
        // the composer uses, never a selection.
        onAnswerRef.current(finalText, { response: finalText })
      } else {
        onSendRef.current(finalText, { inputMethod: "voice" })
      }
      syncState("idle")
    } catch (err) {
      if (abort.signal.aborted) return
      console.error("[voice] transcription failed:", err)
      const msg = err instanceof Error ? err.message : "Voice processing failed"
      setError(msg)
      setInterimTranscript(null)
      syncState("error")
      setTimeout(() => {
        if (stateRef.current === "error") syncState("idle")
      }, 5000)
    } finally {
      if (recorderRef.current === recorder) recorderRef.current = null
      if (abortRef.current === abort) abortRef.current = null
    }
  }, [syncState])

  const discardRecording = useCallback(() => {
    abortRef.current?.abort()
    // Let the recorder fire its stop event when the blob is already being finalized.
    if (stateRef.current !== "processing") recorderRef.current?.dispose()
    recorderRef.current = null
    pushToTalkPressedRef.current = false
  }, [])

  const cancelRecording = useCallback(() => {
    discardRecording()
    setError(null)
    setInterimTranscript(null)
    syncState("idle")
  }, [discardRecording, syncState])

  const pressPushToTalk = useCallback(() => {
    if (pushToTalkPressedRef.current) return
    pushToTalkPressedRef.current = true
    if (stateRef.current !== "idle") return
    void startRecording().then(() => {
      if (!pushToTalkPressedRef.current && stateRef.current === "recording")
        void stopRecording()
    })
  }, [startRecording, stopRecording])

  const releasePushToTalk = useCallback(() => {
    pushToTalkPressedRef.current = false
    if (stateRef.current === "recording") void stopRecording()
  }, [stopRecording])

  const previousScope = useRef(scopeKey)
  useLayoutEffect(() => {
    if (disabled || previousScope.current !== scopeKey) cancelRecording()
    previousScope.current = scopeKey
  }, [scopeKey, disabled, cancelRecording])

  useEffect(() => {
    if (disabled) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== pushToTalkKey || e.repeat || e.shiftKey) return
      e.preventDefault()
      pressPushToTalk()
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== pushToTalkKey || e.shiftKey) return
      e.preventDefault()
      releasePushToTalk()
    }

    environment.window.addEventListener("keydown", onKeyDown)
    environment.window.addEventListener("keyup", onKeyUp)
    return () => {
      environment.window.removeEventListener("keydown", onKeyDown)
      environment.window.removeEventListener("keyup", onKeyUp)
    }
  }, [disabled, pressPushToTalk, releasePushToTalk, pushToTalkKey, environment.window])

  useEffect(() => {
    if (!globalPushToTalk || disabled) return
    const onGlobalPushToTalk = (event: Event) => {
      const detail = parseGlobalPushToTalkDetail((event as CustomEvent<unknown>).detail)
      if (!detail || detail.key !== pushToTalkKey) return
      if (detail.pressed) pressPushToTalk()
      else releasePushToTalk()
    }
    environment.document.addEventListener(GLOBAL_PUSH_TO_TALK_EVENT, onGlobalPushToTalk)
    return () => {
      environment.document.removeEventListener(GLOBAL_PUSH_TO_TALK_EVENT, onGlobalPushToTalk)
      releasePushToTalk()
    }
  }, [disabled, environment.document, globalPushToTalk, pressPushToTalk, pushToTalkKey, releasePushToTalk])

  useLayoutEffect(() => discardRecording, [discardRecording])

  if (!params) return NOOP_HANDLE
  return { state, error, transcript, interimTranscript, startRecording, stopRecording, cancelRecording }
}
