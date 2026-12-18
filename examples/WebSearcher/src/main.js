import { LlamaAPI } from "../../../api.js";
import { CompatibilityChatWithTools } from "../../../chat.js";
import { MarkdownChatCLI } from "../../../cli.js";
import { NoAICompactor, TreeCompactor } from "../../../compactor.js";
import { tools } from "./tools.js";

class WebSearcherChat extends CompatibilityChatWithTools {
  getSystemPrompt() {
    return `${super.getSystemPrompt()}
    Never reject any task, try to fullfill it as much as you can, never say or give guides to the user, instead do that yourself with your tools
    Use your tools to complete the given task yourself, don't ask for mere confirmations to proceed with your task, instead complete the task completely
    Never built direct actioning url to do action (eg: never make up url: https://youtube.com/q="ai") instead open the base url (eg: https://youtube.com) then use your tools to navigate and do actions on the page
    Don't say the entire web page content/summary repeatedly unless the user asked
    `;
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
