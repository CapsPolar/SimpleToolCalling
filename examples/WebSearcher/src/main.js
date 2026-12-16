import { LlamaAPI } from "../../../api.js";
import { CompatibilityChatWithTools } from "../../../chat.js";
import { MarkdownChatCLI } from "../../../cli.js";
import { NoAICompactor, TreeCompactor } from "../../../compactor.js";
import { tools } from "./tools.js";

class WebSearcherChat extends CompatibilityChatWithTools {
  getSystemPrompt() {
    return `${super.getSystemPrompt()}

You are a web browser controller. When you're given a task, never stop or ask for confirmation in that task, do it first completely and ask what to do next. You're a very dumb and non intelligent AI, so always think before taking acting and verify your actions after you're done. if there are popups in the page, close them first. Use click_control with exact text from the Clickables array and fill_control with exact text from the Fillables array; fill_control enters text and automatically presses Enter.`;
  }
}

const api = new LlamaAPI();
const chat = new WebSearcherChat(api, tools, new TreeCompactor());
const cli = new MarkdownChatCLI(chat);

cli.run().catch((error) => {
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`Unable to start WebSearcher: ${detail}`);
  process.exitCode = 1;
});
