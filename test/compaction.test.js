import assert from "node:assert/strict";
import test from "node:test";
import { OpenAICompatibleAPI } from "../api.js";
import { ChatWithTools } from "../chat.js";
import { BaseCompactor } from "../compactor.js";

test("OpenAICompatibleAPI preserves structured context-limit error details", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: false,
    status: 400,
    async text() {
      return JSON.stringify({
        error: {
          code: "context_length_exceeded",
          message: "Request could not be completed.",
        },
      });
    },
  });

  try {
    const api = new OpenAICompatibleAPI("http://localhost/chat");
    await assert.rejects(
      api.sendMessage([], () => {}),
      (error) => new BaseCompactor().shouldCompact(error),
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OpenAICompatibleAPI detects structured context-limit stream errors", async () => {
  const originalFetch = globalThis.fetch;
  const event = {
    error: {
      code: "context_length_exceeded",
      message: "Request could not be completed.",
    },
  };
  globalThis.fetch = async () => ({
    ok: true,
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`),
        );
        controller.close();
      },
    }),
  });

  try {
    const api = new OpenAICompatibleAPI("http://localhost/chat");
    await assert.rejects(
      api.sendMessage([], () => {}),
      (error) => new BaseCompactor().shouldCompact(error),
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("BaseCompactor detects explicit context-limit messages and provider codes", () => {
  const compactor = new BaseCompactor();

  assert.equal(
    compactor.shouldCompact(
      new Error(
        "request (5000 tokens) exceeds the available context size (4096 tokens)",
      ),
    ),
    true,
  );
  assert.equal(
    compactor.shouldCompact(
      Object.assign(new Error("Chat server returned an error."), {
        details: { error: { code: "context_length_exceeded" } },
      }),
    ),
    true,
  );
  assert.equal(
    compactor.shouldCompact(new Error("maximum output tokens reached")),
    false,
  );
});

test("ChatWithTools compacts a confirmed context error and retries the request", async () => {
  const originalMessages = [
    { role: "system", content: "system" },
    { role: "user", content: "original request" },
  ];
  const compactedMessages = [
    { role: "system", content: "system" },
    { role: "user", content: "summary" },
  ];
  let apiCalls = 0;
  let compactCalls = 0;
  let callbackMessages;
  const chat = new ChatWithTools(
    {
      async sendMessage(messages) {
        apiCalls++;
        if (apiCalls === 1) {
          throw new Error(
            "request exceeds the available context window",
          );
        }
        assert.deepEqual(messages, compactedMessages);
        return { content: "recovered", toolCalls: [] };
      },
    },
    [],
    {
      shouldCompact: (error) => new BaseCompactor().shouldCompact(error),
      async compact(messages) {
        compactCalls++;
        assert.deepEqual(messages, originalMessages);
        return compactedMessages;
      },
    },
  );

  const reply = await chat.sendMessage(
    originalMessages,
    () => {},
    {},
    (messages) => {
      callbackMessages = messages;
    },
  );

  assert.deepEqual(reply, { content: "recovered", toolCalls: [] });
  assert.equal(apiCalls, 2);
  assert.equal(compactCalls, 1);
  assert.equal(callbackMessages, compactedMessages);
  assert.deepEqual(originalMessages, compactedMessages);
});

test("ChatWithTools rejects compaction that drops the system prompt", async () => {
  const originalMessages = [
    { role: "system", content: "system" },
    { role: "user", content: "request" },
  ];
  const chat = new ChatWithTools(
    {
      async sendMessage() {
        throw new Error("prompt exceeds the context limit");
      },
    },
    [],
    {
      shouldCompact: () => true,
      async compact() {
        return [{ role: "user", content: "short" }];
      },
    },
  );

  await assert.rejects(
    chat.sendMessage(originalMessages, () => {}, {}),
    /prompt exceeds the context limit/,
  );
  assert.deepEqual(originalMessages, [
    { role: "system", content: "system" },
    { role: "user", content: "request" },
  ]);
});
