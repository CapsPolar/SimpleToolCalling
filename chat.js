import { tools } from "./tools.js";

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
        if (
          !Array.isArray(compactedMessages) ||
          compactedMessages === requestMessages ||
          JSON.stringify(compactedMessages).length >=
            JSON.stringify(requestMessages).length
        ) {
          console.error(
            "[compaction] No smaller history was produced; returning the original context-limit error.",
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
    const text = results
      .map(({ name, content }) => `Tool result (${name}):\n${content}`)
      .join("\n\n");
    const images = results
      .map(({ result }) => result)
      .filter((result) => result?.type === "image");
    turnMessages.push({
      role: "user",
      content: images.length
        ? [
            { type: "text", text },
            ...images.map((image) => this.createImagePart(image)),
          ]
        : text,
    });
  }

  async executeToolCall(call) {
    const tool = this.toolMap.get(call.name);
    if (!tool) {
      throw new Error(`Unknown tool "${call.name}"`);
    }

    const fn = tool.executor ?? tool.execute ?? tool.handler ?? tool.run;
    if (typeof fn !== "function") {
      throw new Error(`Tool "${call.name}" has no executable function`);
    }
    return await fn(call.arguments);
  }

  formatToolResult(result) {
    if (result?.type === "image") {
      const description =
        typeof result.description === "string" && result.description
          ? `${result.description}\n\n`
          : "";
      return `${description}Loaded image "${result.fileName}" (${result.mediaType}) into the model context.`;
    }
    return typeof result === "string"
      ? result
      : (JSON.stringify(result, null, 2) ?? String(result));
  }

  createImagePart(image) {
    if (
      typeof image.mediaType !== "string" ||
      typeof image.data !== "string" ||
      !image.data
    ) {
      throw new Error("Image tool result is missing its media type or data.");
    }
    return {
      type: "image_url",
      image_url: {
        url: `data:${image.mediaType};base64,${image.data}`,
      },
    };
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
    const images = [];
    for (const { content, call, result } of results) {
      turnMessages.push({
        role: "tool",
        tool_call_id: call.id,
        content,
      });
      if (result?.type === "image") {
        images.push(result);
      }
    }

    if (images.length > 0) {
      turnMessages.push({
        role: "user",
        content: [
          {
            type: "text",
            text: "The following image(s) were loaded into the model context.",
          },
          ...images.map((image) => this.createImagePart(image)),
        ],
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

When calling a tool, include JSON like:
{"name": "tool_name", "parameters": { ... }}
For a tool with no parameters, use an empty parameters object: {"name": "tool_name", "parameters": {}}.`;
  }

  escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  readBalancedObject(text, startIndex) {
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = startIndex; i < text.length; i++) {
      const ch = text[i];

      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }

      if (ch === '"') {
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
        const args = JSON.parse(block.json);
        calls.push({ name, arguments: args });
        pattern.lastIndex = block.endIndex;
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

    const jsonCalls = this.parseToolCallsWithPattern(
      reply,
      new RegExp(
        `\\{\\s*"name"\\s*:\\s*"(${names})"\\s*,\\s*"(?:arguments|parameters)"\\s*:\\s*\\{`,
        "g",
      ),
    );
    const noArgumentCalls = [
      ...reply.matchAll(
        new RegExp(`\\{\\s*"name"\\s*:\\s*"(${names})"\\s*\\}`, "g"),
      ),
    ].map(([, name]) => ({ name, arguments: {} }));
    const tagCalls = this.parseToolCallsWithPattern(
      reply,
      new RegExp(`\\[TOOL_CALLS\\]\\s*(${names})\\s*\\[ARGS\\]\\s*\\{`, "g"),
    );

    return [...jsonCalls, ...tagCalls, ...noArgumentCalls];
  }

  getToolCalls(reply) {
    return this.parseCompatibilityToolCalls(reply.content);
  }
}
