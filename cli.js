import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import * as streamingMarkdown from "streaming-markdown";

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
            this.startResponse();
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
  static styleByToken = new Map([
    [streamingMarkdown.HEADING_1, "\u001b[1;36m"],
    [streamingMarkdown.HEADING_2, "\u001b[1;36m"],
    [streamingMarkdown.HEADING_3, "\u001b[1;36m"],
    [streamingMarkdown.HEADING_4, "\u001b[1;36m"],
    [streamingMarkdown.HEADING_5, "\u001b[1;36m"],
    [streamingMarkdown.HEADING_6, "\u001b[1;36m"],
    [streamingMarkdown.CODE_BLOCK, "\u001b[32m"],
    [streamingMarkdown.CODE_FENCE, "\u001b[32m"],
    [streamingMarkdown.CODE_INLINE, "\u001b[33m"],
    [streamingMarkdown.ITALIC_AST, "\u001b[3m"],
    [streamingMarkdown.ITALIC_UND, "\u001b[3m"],
    [streamingMarkdown.STRONG_AST, "\u001b[1m"],
    [streamingMarkdown.STRONG_UND, "\u001b[1m"],
    [streamingMarkdown.STRIKE, "\u001b[9m"],
    [streamingMarkdown.LINK, "\u001b[4;34m"],
  ]);

  constructor(chat) {
    super(chat);
    this.markdownParser = null;
  }

  startResponse() {
    const useColor = stdout.isTTY && !process.env.NO_COLOR;
    const data = { frames: [], hasOutput: false };
    const renderer = {
      data,
      add_token: (state, type) => {
        const frame = { type, href: "", src: "", itemCount: 0 };
        state.frames.push(frame);

        if (type === streamingMarkdown.LIST_ITEM) {
          const list = [...state.frames]
            .slice(0, -1)
            .reverse()
            .find(
              ({ type: parentType }) =>
                parentType === streamingMarkdown.LIST_UNORDERED ||
                parentType === streamingMarkdown.LIST_ORDERED,
            );
          if (state.hasOutput) stdout.write("\n");
          const depth = state.frames.filter(
            ({ type: parentType }) =>
              parentType === streamingMarkdown.LIST_UNORDERED ||
              parentType === streamingMarkdown.LIST_ORDERED,
          ).length;
          stdout.write(`${"  ".repeat(Math.max(0, depth - 1))}`);
          if (list?.type === streamingMarkdown.LIST_ORDERED) {
            list.itemCount += 1;
            stdout.write(`${list.itemCount}. `);
          } else {
            if (list) list.itemCount += 1;
            stdout.write("• ");
          }
        } else if (type === streamingMarkdown.TABLE_CELL) {
          const row = [...state.frames]
            .slice(0, -1)
            .reverse()
            .find(
              ({ type: parentType }) =>
                parentType === streamingMarkdown.TABLE_ROW,
            );
          if (row?.itemCount) stdout.write(" | ");
          if (row) row.itemCount += 1;
        } else if (type === streamingMarkdown.LINE_BREAK) {
          stdout.write("\n");
          if (
            state.frames.some(
              ({ type: parentType }) =>
                parentType === streamingMarkdown.BLOCKQUOTE,
            )
          ) {
            stdout.write("│ ");
          }
        } else if (type === streamingMarkdown.RULE) {
          stdout.write("────────\n");
        } else if (type === streamingMarkdown.BLOCKQUOTE) {
          if (state.hasOutput) stdout.write("\n");
          stdout.write("│ ");
        } else if (
          type === streamingMarkdown.PARAGRAPH &&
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

        if (frame.type === streamingMarkdown.LINK && frame.href) {
          stdout.write(` (${frame.href})`);
        } else if (
          frame.type === streamingMarkdown.PARAGRAPH ||
          frame.type === streamingMarkdown.BLOCKQUOTE
        ) {
          stdout.write("\n\n");
        } else if (
          frame.type === streamingMarkdown.LIST_ITEM ||
          frame.type === streamingMarkdown.TABLE_ROW ||
          frame.type === streamingMarkdown.CODE_BLOCK ||
          frame.type === streamingMarkdown.CODE_FENCE
        ) {
          stdout.write("\n");
        } else if (frame.type === streamingMarkdown.IMAGE && frame.src) {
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
        if (type === streamingMarkdown.HREF) {
          const frame = state.frames.at(-1);
          if (frame?.type === streamingMarkdown.LINK) frame.href = value;
        } else if (type === streamingMarkdown.SRC) {
          const frame = state.frames.at(-1);
          if (frame?.type === streamingMarkdown.IMAGE) frame.src = value;
        } else if (type === streamingMarkdown.START) {
          const frame = state.frames.at(-1);
          if (
            frame?.type === streamingMarkdown.LIST_ORDERED &&
            Number.isInteger(Number(value))
          ) {
            frame.itemCount = Number(value) - 1;
          }
        }
      },
    };

    this.markdownParser = streamingMarkdown.parser(renderer);
    stdout.write("ai>\n");
  }

  writeResponseDelta(delta) {
    streamingMarkdown.parser_write(this.markdownParser, delta);
  }

  endResponse() {
    streamingMarkdown.parser_end(this.markdownParser);
    this.markdownParser = null;
    stdout.write("\n");
  }
}
