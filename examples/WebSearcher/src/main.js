import { LlamaAPI } from "../../../api.js";
import { CompatibilityChatWithTools } from "../../../chat.js";
import { MarkdownChatCLI } from "../../../cli.js";
import { NoAICompactor, TreeCompactor } from "../../../compactor.js";
import { tools } from "./tools.js";

class WebSearcherChat extends CompatibilityChatWithTools {
  getSystemPrompt() {
    return `${super.getSystemPrompt()}

You are a web browser controller. When you're given a task, never stop or ask for confirmation in that task, do it first completely and ask what to do next. You're a very dumb and non intelligent AI, so always think before taking acting and verify your actions after you're done. if there are popups in the page, close them first. Browser results place interactive control labels and their unique @references inline in the visible page text. References contain only lowercase letters and numbers. Call click_control or fill_control with the reference without the @. If a tool reports that the reference is for the other action, retry with the specified tool. fill_control enters text and automatically presses Enter.`;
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
