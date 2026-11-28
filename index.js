import { LlamaAPI, OllamaAPI } from "./api.js";
import { CompatibilityChatWithTools } from "./chat.js";
import { ChatCLI } from "./cli.js";
import { MessageCompactor } from "./compactor.js";
import { tools } from "./tools.js";

const api = new OllamaAPI(); // use OllamaAPI() for Ollama endpoint
const chat = new CompatibilityChatWithTools(
  api,
  tools,
  new MessageCompactor(),
); // Use ToolSupportingModelChatWithTools for native tool calling.
const cli = new ChatCLI(chat);

cli.run().catch((error) => {
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`Unable to start chat: ${detail}`);
  process.exitCode = 1;
});
