import assert from "node:assert/strict"
import test from "node:test"
import {
  projectProviderAuthenticationRecovery as project,
  type ProviderAuthenticationRecoveryProps,
} from "./provider-authentication-recovery.ts"

const local: ProviderAuthenticationRecoveryProps = {
  lastTurn: { authenticationAction: "reconnect" },
  providerSlug: "codex-default",
  nodeScope: "local",
  setupActions: ["reconnect", "replace_key"],
}

test("offers reconnect for supported local Codex using the fixed same-origin route", () => {
  const recovery = project(local)
  assert.equal(recovery?.action, "reconnect")
  assert.match(recovery?.status ?? "", /latest turn/)
  assert.match(recovery?.guidance ?? "", /new tab/)
  assert.deepEqual(recovery?.link, {
    href: "/setup?provider=codex-default&intent=reconnect",
    label: "Reconnect",
  })
})

test("offers API key replacement only when Setup supports that intent", () => {
  const lastTurn = { authenticationAction: "replace_key" } as const
  assert.deepEqual(project({ ...local, lastTurn })?.link, {
    href: "/setup?provider=codex-default&intent=replace_key",
    label: "Replace API key",
  })
  const fallback = project({ ...local, lastTurn, setupActions: ["reconnect"] })
  assert.match(fallback?.status ?? "", /API key needs to be replaced/)
  assert.equal(fallback?.link, null)
  assert.match(fallback?.guidance ?? "", /provider settings/)
})

test("omits recovery for legacy snapshots, null signals, and unknown wire values", () => {
  for (const lastTurn of [
    undefined,
    null,
    { outcome: "failed", turnId: "old-turn" },
    { outcome: "completed", turnId: "new-turn", authenticationAction: null },
    { authenticationAction: "sign_in" },
    { authenticationAction: "Reconnect" },
    { authenticationAction: { kind: "reconnect" } },
  ]) {
    assert.equal(project({ ...local, lastTurn: lastTurn as typeof local.lastTurn }), null)
  }
})

test("omits the Setup link for malformed, unsupported, and missing provider slugs", () => {
  for (const providerSlug of [
    "codex-default&intent=reconnect",
    "codex-default\n",
    " codex-default",
    "CODEX-DEFAULT",
    "//codex-default",
    "https://example.test",
    "claude-default",
    "",
    undefined,
  ]) {
    const fallback = project({ ...local, providerSlug })
    assert.equal(fallback?.link, null, JSON.stringify(providerSlug))
    assert.match(fallback?.guidance ?? "", /provider administrator/)
  }
})

test("directs remote and unknown sessions to manual recovery even when Setup is available", () => {
  const remote = project({ ...local, nodeScope: "remote" })
  assert.equal(remote?.link, null)
  assert.match(remote?.guidance ?? "", /administrator for this chat’s compute node/)
  for (const nodeScope of ["unknown", undefined, null] as const) {
    const fallback = project({ ...local, nodeScope })
    assert.equal(fallback?.link, null)
    assert.match(fallback?.guidance ?? "", /provider settings/)
  }
})

test("requires explicit Setup availability even for local Codex", () => {
  assert.equal(project({ ...local, setupActions: undefined })?.link, null)
  assert.equal(project({ ...local, setupActions: [] })?.link, null)
})
