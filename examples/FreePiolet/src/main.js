import { LlamaAPI } from "../../../api.js";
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
- Never respond before you explored the codebase
- Explore the repository by listing files and folders
- Read relevant README.md files first in the codebase before proceeding, if any exist.
- Inspect the relevant code making changes.`;
  }
}

const api = new LlamaAPI();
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
