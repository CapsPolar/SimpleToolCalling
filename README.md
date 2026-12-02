## Simple Tool Calling
Tiny LLM can actually work as agent, they just can't handle the bloat of MCP standards. with SimpleToolCalling, you turn any model into an agent, even tool calling not supported models

### Quick start
Have Node.js installed, start one of the supported AI engines below, then run `npm start` from the project root.

The entry point configures a message compactor. If the API reports a token or context limit error, the compactor summarizes the conversation history in bounded chunks using the configured model, then combines those summaries into a concise history message. The system prompt is kept separate, the summarized history replaces the old history for future turns, and the request is retried.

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

The [FreePiolet example](./examples/FreePiolet/README.md) shows how to compose the reusable modules into an agent without importing the root `index.js` example. Add more agent examples under `examples/`.

```sh
npm --prefix examples/FreePiolet start
```
