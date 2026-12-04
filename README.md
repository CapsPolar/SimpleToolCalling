## Simple Tool Calling
Tiny LLM can actually work as agent, they just can't handle the bloat of MCP standards. with SimpleToolCalling, you turn any model into an agent, even tool calling not supported models

### Quick start
Have Node.js installed, start one of the supported AI engines below, then run `npm start` from the project root.

The entry point configures a `TreeCompactor`. If the API reports a token or context limit error, it first converts image inputs into text descriptions, then summarizes the conversation history in bounded chunks and combines those summaries through further model passes into one concise history message. Image description requires a vision-capable selected model; preprocessing progress is logged, and errors are reported rather than silently dropping images. Alternatively, use `ChunkCompactor` from `compactor.js` to summarize the original chunks once and programmatically join those summaries with a separator into one history message. Both strategies preserve system prompts, replace the old history, and retry the request. `MessageCompactor` remains available as an alias of `TreeCompactor`.

`ChatCLI` streams assistant responses as plain text. Use `MarkdownChatCLI` from `cli.js` to stream and format Markdown as the response arrives.

### Configuration
The code itself is the configuration. The example tools in `tools.js` include the current time, reading UTF-8 text files (relative to the project directory, up to 1 MiB), and loading PNG, JPEG, GIF, or WebP images (up to 10 MiB) into the model context. Ask the model to call `load_image` with a relative image path or an absolute image path; the chat classes then send the image as a base64 data URL alongside the tool result. Image understanding depends on the selected model and server supporting vision input. Choose Ollama or Llama.cpp in `index.js`; their default endpoints and model are set in `api.js`. Add your custom tools to `tools.js` to add more tools.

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
- [WebSearcher](./examples/WebSearcher/README.md) demonstrates web browsing agent automation with Playwright.

```sh
npm --prefix examples/FreePiolet start
```

To run WebSearcher, install its dependencies and Chromium first; see its [setup instructions](./examples/WebSearcher/README.md#setup).
