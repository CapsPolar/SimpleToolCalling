import assert from "node:assert/strict";
import test from "node:test";
import { ChatWithTools, CompatibilityChatWithTools } from "../chat.js";

function createChat() {
  return new CompatibilityChatWithTools(
    { async sendMessage() {} },
    [
      {
        definition: {
          function: { name: "lookup" },
        },
      },
    ],
  );
}

test("CompatibilityChatWithTools parses commented JSON tool calls", () => {
  const chat = createChat();

  assert.deepEqual(
    chat.getToolCalls({
      content: `Here is the tool call:
{
  // Search for the requested item
  "name": "lookup",
  "parameters": {
    "query": "https://example.com/a//b", /* Keep this URL intact */
    "limit": 5,
  },
}`,
    }),
    [
      {
        name: "lookup",
        arguments: {
          query: "https://example.com/a//b",
          limit: 5,
        },
      },
    ],
  );
});

test("CompatibilityChatWithTools parses comments in tagged tool arguments", () => {
  const chat = createChat();

  assert.deepEqual(
    chat.getToolCalls({
      content: `[TOOL_CALLS]lookup[ARGS]{
  /* Include a brace in the comment: } */
  "query": "text /* not a comment */",
}`,
    }),
    [
      {
        name: "lookup",
        arguments: { query: "text /* not a comment */" },
      },
    ],
  );
});

test("CompatibilityChatWithTools preserves unknown JSON tool calls", () => {
  const chat = createChat();

  assert.deepEqual(
    chat.getToolCalls({
      content: '{"name":"execute_command","parameters":{"command":"npm start"}}',
    }),
    [
      {
        name: "execute_command",
        arguments: { command: "npm start" },
      },
    ],
  );
});

test("CompatibilityChatWithTools preserves unknown tagged tool calls", () => {
  const chat = createChat();

  assert.deepEqual(
    chat.getToolCalls({
      content: '[TOOL_CALLS]execute_command[ARGS]{"command":"npm start"}',
    }),
    [
      {
        name: "execute_command",
        arguments: { command: "npm start" },
      },
    ],
  );
});

test("CompatibilityChatWithTools returns unknown tool errors for the model", async () => {
  const chat = createChat();
  const result = await chat.executeToolCall({
    name: "execute_command",
    arguments: { command: "npm start" },
  });

  assert.match(result, /Tool error: Unknown tool "execute_command"/);
  assert.match(result, /Use this error to correct the tool call/);
});

test("ChatWithTools returns tool execution errors for the model", async () => {
  const chat = new ChatWithTools(
    { async sendMessage() {} },
    [
      {
        definition: { function: { name: "list_files" } },
        async executor() {
          throw new Error("Directory does not exist.");
        },
      },
    ],
  );
  const turnMessages = [];

  const result = await chat.executeToolCall({
    name: "list_files",
    arguments: { path: "WebSearcher" },
  });
  chat.appendToolResults(turnMessages, [
    { name: "list_files", content: chat.formatToolResult(result) },
  ]);

  assert.match(result, /Tool error: Directory does not exist\./);
  assert.match(result, /Use this error to correct the tool call/);
  assert.match(turnMessages[0].content, /Directory does not exist\./);
});
