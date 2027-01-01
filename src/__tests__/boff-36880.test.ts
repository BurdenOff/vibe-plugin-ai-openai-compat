/**
 * BOFF-36880: openai-compat reaches its endpoint over HTTP only. The old
 * CLI adapter (unreachable, with an empty command) would have put the
 * prompt on a process command line; it is gone, and nothing in a prompt
 * round trip may start a local process.
 */
import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";

let lastInput: unknown = null;

mock.module("openai", () => {
  class MockOpenAI {
    responses = {
      create: async (params: { input: unknown; model: string }) => {
        lastInput = params.input;
        return {
          model: params.model,
          output: [
            {
              type: "message",
              content: [{ type: "output_text", text: "hello back" }],
            },
          ],
          usage: { input_tokens: 3, output_tokens: 2 },
        };
      },
    };
  }
  return { default: MockOpenAI };
});

const { createPlugin } = await import("../index.js");

interface TestProvider {
  setMode(mode: "sdk" | "cli"): void;
  getSupportedModes(): string[];
  createSession(c: Record<string, unknown>): Promise<{ id: string }>;
  sendPrompt(id: string, p: string): Promise<{ content: string }>;
}

function provider(): TestProvider {
  const p = createPlugin({ name: "test", dataDir: "/tmp" }).providers!
    .ai! as unknown as TestProvider;
  const internal = p as unknown as Record<string, unknown>;
  internal["adapter"] = null;
  internal["activeMode"] = null;
  return p;
}

afterEach(() => {
  lastInput = null;
  delete process.env["OPENAI_COMPAT_API_KEY"];
  mock.restore();
});

describe("openai-compat prompt transport (BOFF-36880)", () => {
  it("offers SDK mode only and refuses CLI mode", () => {
    const p = provider();
    expect(p.getSupportedModes()).toEqual(["sdk"]);
    expect(() => p.setMode("cli")).toThrow("does not support cli mode");
  });

  it("sends a prompt over HTTP without starting any process, even with a stale cli mode", async () => {
    process.env["OPENAI_COMPAT_API_KEY"] = "test-key";
    const spawn = spyOn(Bun, "spawn");
    const spawnSync = spyOn(Bun, "spawnSync");
    const p = provider();
    // A mode value left from an older build must not bring back a process.
    (p as unknown as Record<string, unknown>)["activeMode"] = "cli";
    const s = await p.createSession({ name: "t", agentType: "openai-compat" });
    const reply = await p.sendPrompt(s.id, "-private words\nsecond line");
    expect(reply.content).toBe("hello back");
    expect(String(lastInput)).toContain("-private words\nsecond line");
    expect(spawn).not.toHaveBeenCalled();
    expect(spawnSync).not.toHaveBeenCalled();
  });
});
