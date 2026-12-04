import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

export class ChatCLI {
  constructor(chat) {
    if (!chat || typeof chat.sendMessage !== "function") {
      throw new Error("ChatCLI requires a chat instance with sendMessage().");
    }

    this.chat = chat;
  }

  startResponse() {
    stdout.write("ai> ");
  }

  writeResponseDelta(delta) {
    stdout.write(delta);
  }

  endResponse() {
    stdout.write("\n");
  }

  async run() {
    const readline = createInterface({ input: stdin, output: stdout });
    const messages = [];

    stdout.write(
      `Chat endpoint: ${this.chat.getEndpoint()}\nType /exit to quit.\n`,
    );
    if (this.chat.getModel()) {
      stdout.write(`Chat model: ${this.chat.getModel()}\n`);
    }

    try {
      while (true) {
        let input;
        try {
          input = (await readline.question("you> ")).trim();
        } catch {
          break;
        }

        if (input === "/exit" || input === "/quit") {
          break;
        }
        if (!input) {
          continue;
        }
        const turnMessages = [{ role: "user", content: input }];
        try {
          while (true) {
            const conversation = this.chat.createConversation(
              messages,
              turnMessages,
            );
            await this.startResponse();
            let reply;
            try {
              reply = await this.chat.sendMessage(
                conversation,
                (delta) => this.writeResponseDelta(delta),
                this.chat.getRequestOptions(),
                (compactedMessages) => {
                  messages.splice(
                    0,
                    messages.length,
                    ...compactedMessages.filter(
                      (message) => message.role !== "system",
                    ),
                  );
                  turnMessages.length = 0;
                },
              );
            } finally {
              this.endResponse();
            }

            const toolCalls = this.chat.getToolCalls(reply);
            turnMessages.push(
              this.chat.createAssistantMessage(reply, toolCalls),
            );
            if (toolCalls.length === 0) {
              break;
            }

            const results = [];
            for (const call of toolCalls) {
              const toolResult = await this.chat.executeToolCall(call);
              const content = this.chat.formatToolResult(toolResult);
              stdout.write(`tool(${call.name})> ${content}\n`);
              results.push({
                name: call.name,
                content,
                result: toolResult,
                call,
              });
            }
            this.chat.appendToolResults(turnMessages, results);
          }

          messages.push(...turnMessages);
        } catch (error) {
          stdout.write("\n");
          const detail = error instanceof Error ? error.message : String(error);
          stdout.write(`Error: ${detail}\n`);
        }
      }
    } finally {
      readline.close();
    }
  }
}

export class MarkdownChatCLI extends ChatCLI {
  static streamingMarkdown = null;
  static markdownLoadAttempted = false;
  static styleByToken = new Map();

  constructor(chat) {
    super(chat);
    this.markdownParser = null;
    this.markdownEnabled = false;
  }

  static async loadMarkdown() {
    if (this.markdownLoadAttempted) {
      return this.streamingMarkdown;
    }
    this.markdownLoadAttempted = true;

    try {
      this.streamingMarkdown = await import("streaming-markdown");
    } catch (error) {
      if (
        error?.code !== "ERR_MODULE_NOT_FOUND" ||
        !error.message.includes("'streaming-markdown'")
      ) {
        this.markdownLoadAttempted = false;
        throw error;
      }

      console.warn(
        "Warning: streaming-markdown is not installed; using plain text. Run `npm install` to enable Markdown rendering.",
      );
      return null;
    }

    const markdown = this.streamingMarkdown;
    this.styleByToken = new Map([
      [markdown.HEADING_1, "\u001b[1;36m"],
      [markdown.HEADING_2, "\u001b[1;36m"],
      [markdown.HEADING_3, "\u001b[1;36m"],
      [markdown.HEADING_4, "\u001b[1;36m"],
      [markdown.HEADING_5, "\u001b[1;36m"],
      [markdown.HEADING_6, "\u001b[1;36m"],
      [markdown.CODE_BLOCK, "\u001b[32m"],
      [markdown.CODE_FENCE, "\u001b[32m"],
      [markdown.CODE_INLINE, "\u001b[33m"],
      [markdown.ITALIC_AST, "\u001b[3m"],
      [markdown.ITALIC_UND, "\u001b[3m"],
      [markdown.STRONG_AST, "\u001b[1m"],
      [markdown.STRONG_UND, "\u001b[1m"],
      [markdown.STRIKE, "\u001b[9m"],
      [markdown.LINK, "\u001b[4;34m"],
    ]);
    return markdown;
  }

  async run() {
    await MarkdownChatCLI.loadMarkdown();
    return super.run();
  }

  async startResponse() {
    const markdown = await MarkdownChatCLI.loadMarkdown();
    if (!markdown) {
      this.markdownEnabled = false;
      stdout.write("ai> ");
      return;
    }

    this.markdownEnabled = true;
    const useColor = stdout.isTTY && !process.env.NO_COLOR;
    const data = { frames: [], hasOutput: false };
    const renderer = {
      data,
      add_token: (state, type) => {
        const frame = { type, href: "", src: "", itemCount: 0 };
        state.frames.push(frame);

        if (type === markdown.LIST_ITEM) {
          const list = [...state.frames]
            .slice(0, -1)
            .reverse()
            .find(
              ({ type: parentType }) =>
                parentType === markdown.LIST_UNORDERED ||
                parentType === markdown.LIST_ORDERED,
            );
          if (state.hasOutput) stdout.write("\n");
          const depth = state.frames.filter(
            ({ type: parentType }) =>
              parentType === markdown.LIST_UNORDERED ||
              parentType === markdown.LIST_ORDERED,
          ).length;
          stdout.write(`${"  ".repeat(Math.max(0, depth - 1))}`);
          if (list?.type === markdown.LIST_ORDERED) {
            list.itemCount += 1;
            stdout.write(`${list.itemCount}. `);
          } else {
            if (list) list.itemCount += 1;
            stdout.write("• ");
          }
        } else if (type === markdown.TABLE_CELL) {
          const row = [...state.frames]
            .slice(0, -1)
            .reverse()
            .find(
              ({ type: parentType }) =>
                parentType === markdown.TABLE_ROW,
            );
          if (row?.itemCount) stdout.write(" | ");
          if (row) row.itemCount += 1;
        } else if (type === markdown.LINE_BREAK) {
          stdout.write("\n");
          if (
            state.frames.some(
              ({ type: parentType }) =>
                parentType === markdown.BLOCKQUOTE,
            )
          ) {
            stdout.write("│ ");
          }
        } else if (type === markdown.RULE) {
          stdout.write("────────\n");
        } else if (type === markdown.BLOCKQUOTE) {
          if (state.hasOutput) stdout.write("\n");
          stdout.write("│ ");
        } else if (
          type === markdown.PARAGRAPH &&
          state.hasOutput
        ) {
          stdout.write("\n\n");
        }

        const style = MarkdownChatCLI.styleByToken.get(type);
        if (useColor && style) stdout.write(style);
      },
      end_token: (state) => {
        const frame = state.frames.pop();
        if (!frame) return;

        if (frame.type === markdown.LINK && frame.href) {
          stdout.write(` (${frame.href})`);
        } else if (
          frame.type === markdown.PARAGRAPH ||
          frame.type === markdown.BLOCKQUOTE
        ) {
          stdout.write("\n\n");
        } else if (
          frame.type === markdown.LIST_ITEM ||
          frame.type === markdown.TABLE_ROW ||
          frame.type === markdown.CODE_BLOCK ||
          frame.type === markdown.CODE_FENCE
        ) {
          stdout.write("\n");
        } else if (frame.type === markdown.IMAGE && frame.src) {
          stdout.write(` (${frame.src})`);
        }

        if (useColor && MarkdownChatCLI.styleByToken.has(frame.type)) {
          stdout.write("\u001b[0m");
          for (const { type } of state.frames) {
            const style = MarkdownChatCLI.styleByToken.get(type);
            if (style) stdout.write(style);
          }
        }
      },
      add_text: (state, text) => {
        const safeText = text.replace(
          /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,
          "�",
        );
        stdout.write(safeText);
        if (safeText) state.hasOutput = true;
      },
      set_attr: (state, type, value) => {
        if (type === markdown.HREF) {
          const frame = state.frames.at(-1);
          if (frame?.type === markdown.LINK) frame.href = value;
        } else if (type === markdown.SRC) {
          const frame = state.frames.at(-1);
          if (frame?.type === markdown.IMAGE) frame.src = value;
        } else if (type === markdown.START) {
          const frame = state.frames.at(-1);
          if (
            frame?.type === markdown.LIST_ORDERED &&
            Number.isInteger(Number(value))
          ) {
            frame.itemCount = Number(value) - 1;
          }
        }
      },
    };

    this.markdownParser = markdown.parser(renderer);
    stdout.write("ai>\n");
  }

  writeResponseDelta(delta) {
    if (!this.markdownEnabled) {
      stdout.write(delta);
      return;
    }
    MarkdownChatCLI.streamingMarkdown.parser_write(this.markdownParser, delta);
  }

  endResponse() {
    if (!this.markdownEnabled) {
      super.endResponse();
      return;
    }
    MarkdownChatCLI.streamingMarkdown.parser_end(this.markdownParser);
    this.markdownParser = null;
    this.markdownEnabled = false;
    stdout.write("\n");
  }
}
