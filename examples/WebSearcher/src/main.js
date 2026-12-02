import { LlamaAPI } from "../../../api.js";
import { CompatibilityChatWithTools } from "../../../chat.js";
import { MarkdownChatCLI } from "../../../cli.js";
import { ChunkCompactor } from "../../../compactor.js";
import { tools } from "./tools.js";

class WebSearcherChat extends CompatibilityChatWithTools {
  getSystemPrompt() {
    return `${super.getSystemPrompt()}

You are a web researcher. Never ask for user confirmation while in between a web browsing task - instead complete the task completely`;
  }
}

const api = new LlamaAPI();
const chat = new WebSearcherChat(api, tools, new ChunkCompactor());
const cli = new MarkdownChatCLI(chat);

cli.run().catch((error) => {
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`Unable to start WebSearcher: ${detail}`);
  process.exitCode = 1;
});
