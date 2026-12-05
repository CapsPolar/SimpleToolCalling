import { tools } from "./tools.js";

function removeJsonComments(text) {
  let result = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inString) {
      result += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
      result += ch;
    } else if (ch === "/" && next === "/") {
      result += "  ";
      i++;
      while (
        i + 1 < text.length &&
        text[i + 1] !== "\n" &&
        text[i + 1] !== "\r"
      ) {
        result += " ";
        i++;
      }
    } else if (ch === "/" && next === "*") {
      result += "  ";
      i++;
      while (i + 1 < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        result += text[i] === "\n" || text[i] === "\r" ? text[i] : " ";
        i++;
      }
      if (i + 1 < text.length) {
        result += "  ";
        i++;
      }
    } else {
      result += ch;
    }
  }

  return result;
}

function removeTrailingCommas(text) {
  let result = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inString) {
      result += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
      result += ch;
    } else if (ch === ",") {
      let nextIndex = i + 1;
      while (nextIndex < text.length && /\s/.test(text[nextIndex])) {
        nextIndex++;
      }
      if (text[nextIndex] !== "}" && text[nextIndex] !== "]") result += ch;
    } else {
      result += ch;
    }
  }

  return result;
}

function parseJsonWithComments(text) {
  return JSON.parse(removeTrailingCommas(removeJsonComments(text)));
}

export class ChatWithTools {
  constructor(api, availableTools = tools, compactor = null) {
    if (!api || typeof api.sendMessage !== "function") {
      throw new Error("ChatWithTools requires an API with sendMessage().");
    }
    if (
      compactor !== null &&
      (typeof compactor.compact !== "function" ||
        typeof compactor.shouldCompact !== "function")
    ) {
      throw new Error(
        "ChatWithTools requires a compactor with compact() and shouldCompact().",
      );
    }

    this.api = api;
    this.tools = availableTools;
    this.compactor = compactor;
    this.toolMap = new Map(
      availableTools.map((tool) => [tool.definition.function.name, tool]),
    );
  }

  getEndpoint() {
    return this.api.endpoint;
  }

  getModel() {
    return this.api.model;
  }

  async sendMessage(messages, onTextDelta, requestOptions, onCompaction) {
    let requestMessages = messages;
    let compactionAttempts = 0;

    while (true) {
      try {
        const reply = await this.api.sendMessage(
          requestMessages,
          onTextDelta,
          requestOptions,
        );
        if (compactionAttempts > 0) {
          console.info(
            `[compaction] Retry succeeded after ${compactionAttempts} compaction attempt(s).`,
          );
        }
        return reply;
      } catch (error) {
        if (
          !this.compactor ||
          !this.compactor.shouldCompact(error)
        ) {
          if (compactionAttempts > 0) {
            const detail =
              error instanceof Error ? error.message : String(error);
            console.error(`[compaction] Retry failed: ${detail}`);
          }
          throw error;
        }

        console.info(
          "[compaction] Context-limit error detected; starting history summary.",
        );
        const compactedMessages = await this.compactor.compact(
          requestMessages,
          this.api,
        );
        const originalSystemMessages = requestMessages.filter(
          (message) => message.role === "system",
        );
        const compactedSystemMessages = Array.isArray(compactedMessages)
          ? compactedMessages.filter((message) => message?.role === "system")
          : [];
        if (
          !Array.isArray(compactedMessages) ||
          compactedMessages.some(
            (message) =>
              !message ||
              typeof message !== "object" ||
              typeof message.role !== "string",
          ) ||
          compactedMessages === requestMessages ||
          JSON.stringify(compactedSystemMessages) !==
            JSON.stringify(originalSystemMessages) ||
          JSON.stringify(compactedMessages).length >=
            JSON.stringify(requestMessages).length
        ) {
          console.error(
            "[compaction] Compaction did not produce a smaller valid history preserving system messages; returning the original context-limit error.",
          );
          throw error;
        }
        messages.splice(0, messages.length, ...compactedMessages);
        requestMessages = compactedMessages;
        compactionAttempts++;
        console.info(
          `[compaction] Replaced request history with ${compactedMessages.length} message(s); retrying request.`,
        );
        onCompaction?.(compactedMessages);
      }
    }
  }

  getSystemPrompt() {
    return null;
  }

  getRequestOptions() {
    return {};
  }

  getToolDefinitions() {
    return this.tools.map((tool) => tool.definition);
  }

  getToolCalls() {
    throw new Error("Chat-with-tools subclasses must implement getToolCalls().");
  }

  createConversation(messages, turnMessages) {
    const systemPrompt = this.getSystemPrompt();
    return [
      ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
      ...messages,
      ...turnMessages,
    ];
  }

  createAssistantMessage(reply, toolCalls) {
    return { role: "assistant", content: reply.content };
  }

  appendToolResults(turnMessages, results) {
    turnMessages.push({
      role: "user",
      content: results
        .map(({ name, content }) => `Tool result (${name}):\n${content}`)
        .join("\n\n"),
    });
  }

  async executeToolCall(call) {
    try {
      const tool = this.toolMap.get(call.name);
      if (!tool) {
        throw new Error(`Unknown tool "${call.name}"`);
      }

      const fn = tool.executor ?? tool.execute ?? tool.handler ?? tool.run;
      if (typeof fn !== "function") {
        throw new Error(`Tool "${call.name}" has no executable function`);
      }
      return await fn(call.arguments);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return `Tool error: ${detail}\nUse this error to correct the tool call or explain why the requested action could not be completed.`;
    }
  }

  formatToolResult(result) {
    return typeof result === "string"
      ? result
      : (JSON.stringify(result, null, 2) ?? String(result));
  }
}

export class ToolSupportingModelChatWithTools extends ChatWithTools {
  getRequestOptions() {
    return { tools: this.getToolDefinitions(), tool_choice: "auto" };
  }

  getToolCalls(reply) {
    return reply.toolCalls;
  }

  createAssistantMessage(reply, toolCalls) {
    return {
      role: "assistant",
      content: reply.content || null,
      ...(toolCalls.length > 0
        ? {
          tool_calls: toolCalls.map((call) => ({
            id: call.id,
            type: "function",
            function: {
              name: call.name,
              arguments: JSON.stringify(call.arguments),
            },
          })),
        }
        : {}),
    };
  }

  appendToolResults(turnMessages, results) {
    for (const { content, call } of results) {
      turnMessages.push({
        role: "tool",
        tool_call_id: call.id,
        content,
      });
    }
  }
}

export class CompatibilityChatWithTools extends ChatWithTools {
  getSystemPrompt() {
    const toolDescriptions = this.getToolDefinitions()
      .map((definition) => JSON.stringify(definition.function, null, 2))
      .join("\n");
    return `You have access to the following tools:
${toolDescriptions}

When calling a tool, include JSON with no comments like:
{"name": "tool_name", "parameters": { ... }}`;
  }

  escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  readBalancedObject(text, startIndex) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    let inLineComment = false;
    let inBlockComment = false;

    for (let i = startIndex; i < text.length; i++) {
      const ch = text[i];
      const next = text[i + 1];

      if (inLineComment) {
        if (ch === "\n" || ch === "\r") inLineComment = false;
        continue;
      }
      if (inBlockComment) {
        if (ch === "*" && next === "/") {
          inBlockComment = false;
          i++;
        }
        continue;
      }

      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }

      if (ch === "/" && next === "/") {
        inLineComment = true;
        i++;
      } else if (ch === "/" && next === "*") {
        inBlockComment = true;
        i++;
      } else if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          return { json: text.slice(startIndex, i + 1), endIndex: i + 1 };
        }
      }
    }

    return null;
  }

  parseToolCallsWithPattern(reply, pattern) {
    const calls = [];
    let match;

    while ((match = pattern.exec(reply)) !== null) {
      const name = match[1];
      const argsStart = match.index + match[0].length - 1;
      const block = this.readBalancedObject(reply, argsStart);
      if (!block) continue;

      try {
        const args = parseJsonWithComments(block.json);
        calls.push({ name, arguments: args });
        pattern.lastIndex = block.endIndex;
      } catch {
        // Keep scanning if this block wasn't valid JSON.
      }
    }

    return calls;
  }

  parseJsonToolCalls(reply) {
    const calls = [];

    for (let i = 0; i < reply.length; i++) {
      if (reply[i] !== "{") continue;
      const block = this.readBalancedObject(reply, i);
      if (!block) continue;

      try {
        const call = parseJsonWithComments(block.json);
        if (
          !call ||
          typeof call !== "object" ||
          Array.isArray(call) ||
          !this.toolMap.has(call.name)
        ) {
          continue;
        }

        const args = call.arguments ?? call.parameters ?? {};
        if (!args || typeof args !== "object" || Array.isArray(args)) {
          continue;
        }
        calls.push({ name: call.name, arguments: args });
        i = block.endIndex - 1;
      } catch {
        // Keep scanning if this block wasn't valid JSON.
      }
    }

    return calls;
  }

  parseCompatibilityToolCalls(reply) {
    const names = [...this.toolMap.keys()]
      .map((name) => this.escapeRegex(name))
      .join("|");
    if (!names) return [];

    const jsonCalls = this.parseJsonToolCalls(reply);
    const tagCalls = this.parseToolCallsWithPattern(
      reply,
      new RegExp(`\\[TOOL_CALLS\\]\\s*(${names})\\s*\\[ARGS\\]\\s*\\{`, "g"),
    );

    return [...jsonCalls, ...tagCalls];
  }

  getToolCalls(reply) {
    return this.parseCompatibilityToolCalls(reply.content);
  }
}
