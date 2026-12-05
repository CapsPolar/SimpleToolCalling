import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { LlamaAPI } from "../../../api.js";
import {
  ChatWithTools,
  CompatibilityChatWithTools,
} from "../../../chat.js";
import { MarkdownChatCLI } from "../../../cli.js";
import { ChunkCompactor } from "../../../compactor.js";
import { tools } from "../../WebSearcher/src/tools.js";
const executorPrompt = ``;

const verifierPrompt = ``;

class ExecutorChat extends CompatibilityChatWithTools {
  getSystemPrompt() {
    return `${super.getSystemPrompt()}

${executorPrompt}`;
  }
}

class FaceOffAgentsCLI extends MarkdownChatCLI {
  constructor(chat, api) {
    super(chat);
    this.verifierChat = new ChatWithTools(api, [], new ChunkCompactor());
  }

  async askExecutor(messages) {
    const conversation = this.chat.createConversation([], messages);
    await this.startResponse();
    try {
      return await this.chat.sendMessage(
        conversation,
        (delta) => this.writeResponseDelta(delta),
        this.chat.getRequestOptions(),
      );
    } finally {
      this.endResponse();
    }
  }

  async askVerifier(messages, executorMessage) {
    messages.push({ role: "user", content: executorMessage });
    stdout.write("verifier> ");
    try {
      const reply = await this.verifierChat.sendMessage(
        [{ role: "system", content: verifierPrompt }, ...messages],
        (delta) => stdout.write(delta),
        {},
        (compactedMessages) => {
          messages.splice(
            0,
            messages.length,
            ...compactedMessages.filter((message) => message.role !== "system"),
          );
        },
      );
      stdout.write("\n");
      return reply.content.trim();
    } catch (error) {
      stdout.write("\n");
      throw error;
    }
  }

  async run() {
    await MarkdownChatCLI.loadMarkdown();
    const readline = createInterface({ input: stdin, output: stdout });

    stdout.write(
      `FaceOffAgents endpoint: ${this.chat.getEndpoint()}\nEnter a task to start the agents. Press Ctrl+C to stop.\n`,
    );
    if (this.chat.getModel()) {
      stdout.write(`Chat model: ${this.chat.getModel()}\n`);
    }

    let task;
    try {
      task = (await readline.question("you> ")).trim();
    } finally {
      readline.close();
    }
    if (!task || task === "/exit" || task === "/quit") return;

    const executorMessages = [{ role: "user", content: task }];
    const verifierMessages = [];

    while (true) {
      while (true) {
        const reply = await this.askExecutor(executorMessages);
        const toolCalls = this.chat.getToolCalls(reply);
        executorMessages.push(
          this.chat.createAssistantMessage(reply, toolCalls),
        );
        if (toolCalls.length === 0) {
          const executorMessage = reply.content.trim();
          if (!executorMessage) {
            throw new Error(
              "Executor returned no final message to pass to the verifier.",
            );
          }
          const verifierResponse = await this.askVerifier(
            verifierMessages,
            executorMessage,
          );
          verifierMessages.push({ role: "assistant", content: verifierResponse });
          executorMessages.push({ role: "user", content: verifierResponse });
          break;
        }

        const results = [];
        for (const call of toolCalls) {
          const result = await this.chat.executeToolCall(call);
          const content = this.chat.formatToolResult(result);
          stdout.write(`tool(${call.name})> ${content}\n`);
          results.push({ name: call.name, content, call });
        }
        this.chat.appendToolResults(executorMessages, results);
      }
    }
  }
}

const api = new LlamaAPI();
const chat = new ExecutorChat(api, tools, new ChunkCompactor());
const cli = new FaceOffAgentsCLI(chat, api);

cli.run().catch((error) => {
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`Unable to start FaceOffAgents: ${detail}`);
  process.exitCode = 1;
});
