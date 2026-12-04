import { LlamaAPI } from "../../../api.js";
import { CompatibilityChatWithTools } from "../../../chat.js";
import { MarkdownChatCLI } from "../../../cli.js";
import { ChunkCompactor } from "../../../compactor.js";
import { tools } from "./tools.js";

class WebSearcherChat extends CompatibilityChatWithTools {
  getSystemPrompt() {
    return `${super.getSystemPrompt()}

You are a web researcher. Never stop or ask user confirmation/questions while in a web browsing task until you fulfil the task in that same stretch without stopping.

Browser tools return a screenshot with red numbered markers over actionable controls. Use the marker IDs with use_control. Do not inspect or infer CSS selectors. Re-read the screenshot after navigation, scrolling, or action and use only fresh IDs.`;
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
