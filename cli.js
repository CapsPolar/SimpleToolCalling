import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

export class ChatCLI {
  constructor(chat) {
    if (!chat || typeof chat.sendMessage !== "function") {
      throw new Error("ChatCLI requires a chat instance with sendMessage().");
    }

    this.chat = chat;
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
            stdout.write("ai> ");
            const reply = await this.chat.sendMessage(
              conversation,
              (delta) => stdout.write(delta),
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
            stdout.write("\n");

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
