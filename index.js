import { LlamaAPI, OllamaAPI } from "./api.js";
import { CompatibilityChatWithTools } from "./chat.js";
import { MarkdownChatCLI } from "./cli.js";
import { TreeCompactor } from "./compactor.js";
import { tools } from "./tools.js";

const api = new OllamaAPI(); // use OllamaAPI() for Ollama endpoint
const chat = new CompatibilityChatWithTools(
  api,
  tools,
  new TreeCompactor(),
); // Use ToolSupportingModelChatWithTools for native tool calling.
const cli = new MarkdownChatCLI(chat);

cli.run().catch((error) => {
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`Unable to start chat: ${detail}`);
  process.exitCode = 1;
});
