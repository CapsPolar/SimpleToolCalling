import { LlamaAPI, OllamaAPI } from "../../../api.js";
import { CompatibilityChatWithTools } from "../../../chat.js";
import { ChatCLI, MarkdownChatCLI } from "../../../cli.js";
import {
  ChunkCompactor,
  NoAICompactor,
  TreeCompactor,
} from "../../../compactor.js";
import { tools } from "./tools.js";

class FreePioletChat extends CompatibilityChatWithTools {
  getSystemPrompt() {
    return `${super.getSystemPrompt()}
- Never respond before you explored the codebase by listing files and folders
- Read README.md files first in the codebase before reading any other files unless README is not in the codebase.
- Inspect the relevant code before making changes.
- Never ask confirmation for the task: Complete the task completely without dumb "Can i proceed" questions in between`;
  }
}

const api = new OllamaAPI();
const chat = new FreePioletChat(
  api,
  tools,
  new NoAICompactor,
);
const cli = new MarkdownChatCLI(chat);

cli.run().catch((error) => {
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`Unable to start FreePiolet: ${detail}`);
  process.exitCode = 1;
});
