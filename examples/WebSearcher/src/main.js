import { LlamaAPI } from "../../../api.js";
import { CompatibilityChatWithTools } from "../../../chat.js";
import { MarkdownChatCLI } from "../../../cli.js";
import { NoAICompactor, TreeCompactor } from "../../../compactor.js";
import { tools } from "./tools.js";

class WebSearcherChat extends CompatibilityChatWithTools {
  getSystemPrompt() {
    return `${super.getSystemPrompt()}

You are a web browser controller. When you're given a task, never stop or ask for confirmation in that task, do it first completely and ask what to do next. You're a very dumb and non intelligent AI, so always think before taking acting and verify your actions after you're done. if there are popups in the page, close them first. The latest browser result combines visible page text with inline interactive references that include each control's exact label, such as [clickable @a1: "Search"] and [fillable @a2: "Email address"]. Treat the quoted text inside a control reference as the text belonging to that control. Use its exact @ reference with click_control or fill_control; fill_control enters text and automatically presses Enter. References are only valid for the latest browser result.`;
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
