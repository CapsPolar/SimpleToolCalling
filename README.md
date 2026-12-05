## Simple Tool Calling
Tiny LLM can actually work as agent, they just can't handle the bloat of MCP standards. with SimpleToolCalling, you turn any model into an agent, even tool calling not supported models

### Quick start
Have Node.js installed, start one of the supported AI engines below, then run `npm start` from the project root.

The entry point configures a `TreeCompactor`. If the API explicitly reports that the prompt or context limit was exceeded, the app summarizes the conversation history in bounded chunks, combines those summaries through further model passes into one concise history message, verifies that the replacement is smaller and preserves system prompts, then retries the request. A `finish_reason` of `length` alone does not trigger compaction because it can also mean the model reached its output limit. Alternatively, use `ChunkCompactor` from `compactor.js` to summarize the original chunks once and programmatically join those summaries with a separator into one history message, or `NoAICompactor` to combine all user messages with the final words of the latest assistant response without making a model call. All compactors inherit the shared context-limit detection from `BaseCompactor`. `MessageCompactor` remains available as an alias of `TreeCompactor`.

`ChatCLI` streams assistant responses as plain text. Use `MarkdownChatCLI` from `cli.js` to stream and format Markdown as the response arrives.

### Configuration
The code itself is the configuration. The example tools in `tools.js` include the current time and reading UTF-8 text files (relative to the project directory, up to 1 MiB). Choose Ollama or Llama.cpp in `index.js`; their default endpoints and model are set in `api.js`. Add your custom tools to tools.js to add more tools.

### AI engines
The app supports local Llama.cpp and Ollama models. Select the matching API (`LlamaAPI` or `OllamaAPI`) in `index.js`.

For Llama.cpp, start the server with:

```sh
~/.llama-app/llama serve -m ~/Downloads/Ministral-3-8B-Instruct-2512-Q4_K_M.gguf --mmproj ~/Downloads/Ministral-3-8B-Instruct-2512-BF16-mmproj.gguf --port 8080 -np 1
```

For Ollama, download and run the Ministral model:

```sh
ollama run ministral-3:3b
```

### Agent examples

The examples under [examples/](./examples/) show how to compose the reusable modules into agents without importing the root `index.js` example:

- [FreePiolet](./examples/FreePiolet/README.md) demonstrates coding agent with filesystem and Git tools.
- [FaceOffAgents](./examples/FaceOffAgents/README.md) demonstrates an executor and a verifier that discuss the plan before execution.
- [WebSearcher](./examples/WebSearcher/README.md) demonstrates web browsing agent automation with Playwright.

```sh
npm --prefix examples/FreePiolet start
```

To run FaceOffAgents:

```sh
npm --prefix examples/FaceOffAgents start
```

To run WebSearcher, install its dependencies and Chromium first; see its [setup instructions](./examples/WebSearcher/README.md#setup).
