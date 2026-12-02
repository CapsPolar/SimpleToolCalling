import { LlamaAPI } from "../../../api.js";
import { CompatibilityChatWithTools } from "../../../chat.js";
import { ChatCLI } from "../../../cli.js";
import { ChunkCompactor, TreeCompactor } from "../../../compactor.js";
import { tools } from "./tools.js";

const api = new LlamaAPI();
const chat = new CompatibilityChatWithTools(
  api,
  tools,
  new ChunkCompactor(),
);
const cli = new ChatCLI(chat);

cli.run().catch((error) => {
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`Unable to start FreePiolet: ${detail}`);
  process.exitCode = 1;
});
