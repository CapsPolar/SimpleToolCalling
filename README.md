# SimpleToolCalling

<div align="center">

**Give small language models tools, context, and a way to act - without MCP-sized complexity.**

[Quick start](#quick-start) · [Less context](#less-context-less-complexity) · [Examples](#agent-examples) · [Architecture](#architecture-overview)

</div>

Tiny models can be useful agents. Most of the challenge is not model capability - it is giving them a clear tool protocol, executable functions, streamed responses, and reliable context management.

SimpleToolCalling is a lightweight JavaScript library that turns OpenAI-compatible local models into tool-using agents. It works with both:

- models that provide native tool calls
- models that do not support tool calling, using compatibility JSON parsing

It works especially well with small local models like **Ministral 3 3B**, including through compatibility mode. No MCP server, no schema-heavy framework, and no extra runtime needed beyond Node.js.

## Why SimpleToolCalling?

| | |
|---|---|
| **Small footprint** | A few focused modules: API, chat, CLI, tools, and compaction |
| **Local first** | Works with Llama.cpp and Ollama |
| **Two tool modes** | Native OpenAI tool calls or compatibility parsing for small models |
| **Streaming** | Stream text directly into a plain or Markdown terminal UI |
| **Long conversations** | Recover from context limits with bounded history compaction |
| **Easy to extend** | Add a definition and executor, then let the model use it |

## Less context, less complexity

For a simple compatibility-mode tool call, the model's context can look like this:

```text
  system: tool instructions + check_time definition
  user:   "What time is it in UTC?"
  ai: {name: "check_time"}
```

The tool definition is the one you provide. Compatibility mode puts it in the system instructions; native mode sends it through the API's `tools` field. There is no separate MCP server or transport layer.

## Quick start

### 1. Install dependencies

Requires Node.js 18 or newer.

```sh
npm install
```

### 2. Start a local model server

#### Ollama

```sh
ollama run ministral-3:3b
```

The default Ollama endpoint is `http://localhost:11434/v1/chat/completions`.

#### Llama.cpp

```sh
~/.llama-app/llama serve \
  -m ~/Downloads/Ministral-3-8B-Instruct-2512-Q4_K_M.gguf \
  --port 8080 \
  -np 1
```

The default Llama.cpp endpoint is `http://localhost:8080/v1/chat/completions`.

### 3. Choose the API

The starter in [`index.js`](./index.js) uses Ollama. Switch it to Llama.cpp when needed:

```js
import { LlamaAPI, OllamaAPI } from "./api.js";

const api = new OllamaAPI();
// const api = new LlamaAPI();
```

### 4. Run it

```sh
npm start
```

```text
Chat endpoint: http://localhost:11434/v1/chat/completions
Chat model: ministral-3:3b
Type /exit to quit.

you> What time?
tool(check_time)> 2026-12-19T03:43:19.955Z
ai> The current UTC time is 2026-12-19 03:43:19 UTC.
```

## Add a tool

Tools have a model-facing definition and a local executor:

```js
export const tools = [
  {
    definition: {
      type: "function",
      function: {
        name: "check_time",
        description: "Returns the current time in UTC.",
        parameters: {
          type: "object",
          properties: {},
        },
      },
    },
    executor: async () => new Date().toISOString(),
  },
];
```

Use the tool array in [`tools.js`](./tools.js), or pass your own array to `ChatWithTools`:

```js
const chat = new CompatibilityChatWithTools(api, tools, new TreeCompactor());
```

Tool errors are returned to the model so it can recover or explain why an action failed.

## Agent examples

| Example | What it does | Try it |
|---|---|---|
| **[FreePiolet](./examples/FreePiolet/README.md)** | A coding agent with filesystem and Git tools | `npm --prefix examples/FreePiolet start` |
| **[WebSearcher](./examples/WebSearcher/README.md)** | A visible Chromium agent that opens, inspects, scrolls, and clicks pages | `npm --prefix examples/WebSearcher start` |

### FreePiolet

`FreePiolet` combines file listing, search, read/write/edit operations, directory management, and Git commits. Paths are constrained to the working directory for the file tools.

### WebSearcher

`WebSearcher` is the visual end-to-end example: the model receives interactive page controls as `@reference` labels and uses tools to navigate or act inside a real Chromium window.

```sh
npm --prefix examples/WebSearcher install
npx --prefix examples/WebSearcher playwright install chromium
npm --prefix examples/WebSearcher start
```

See the [WebSearcher setup and prompts](./examples/WebSearcher/README.md).

## Architecture overview

The project is organized as a small set of cooperating modules:

| Layer | Module | Responsibility |
|---|---|---|
| Model connection | [`api.js`](./api.js) | Streams requests to OpenAI-compatible endpoints |
| Agent runtime | [`chat.js`](./chat.js) | Handles native or compatibility tool calls and executes tools |
| Context management | [`compactor.js`](./compactor.js) | Compacts conversation history after a context-limit error |
| User interface | [`cli.js`](./cli.js) | Runs interactive terminal chat and streams responses |
| Example tools | [`tools.js`](./tools.js) | Supplies the starter tool definitions and their local executors |

### Configure by swapping classes

```js
import { LlamaAPI, OllamaAPI } from "./api.js";
import {
  CompatibilityChatWithTools,
  ToolSupportingModelChatWithTools,
} from "./chat.js";
import { ChatCLI, MarkdownChatCLI } from "./cli.js";
import { NoAICompactor, TreeCompactor } from "./compactor.js";
import { tools } from "./tools.js";

const api = new OllamaAPI(); // Swap to LlamaAPI for a local Llama.cpp server.
const chat = new CompatibilityChatWithTools(api, tools, new TreeCompactor());
const cli = new MarkdownChatCLI(chat);

// Swap independently:
// ToolSupportingModelChatWithTools(api, tools, new TreeCompactor()) for native tool calls
// CompatibilityChatWithTools(api, tools, new NoAICompactor()) to compact without model calls
// ChatCLI(chat) for plain-text terminal output
```

The API, chat strategy, context compactor, and terminal renderer are selected independently. For a custom OpenAI-compatible server, configure `OpenAICompatibleAPI` with its endpoint and optional model instead of using a provider default.

### Available classes

| Module | Class | What it does |
|---|---|---|
| `api.js` | `OpenAICompatibleAPI` | Base streaming client; accepts a custom endpoint and optional model |
|  | `LlamaAPI` | Uses the default local Llama.cpp endpoint |
|  | `OllamaAPI` | Uses the default local Ollama endpoint and Ministral 3 3B model |
| `chat.js` | `ChatWithTools` | Shared base for chat classes; provides tool execution and context-limit recovery |
|  | `CompatibilityChatWithTools` | Exposes tools as plain-text instructions for models without native tool calling |
|  | `ToolSupportingModelChatWithTools` | Sends tool definitions using the API's native `tools` field |
| `compactor.js` | `TreeCompactor` | Summarizes bounded chunks, then combines summaries in further model passes |
|  | `ChunkCompactor` | Summarizes chunks once and joins the summaries |
|  | `NoAICompactor` | Keeps user messages and the latest assistant response tail without a model call |
|  | `MessageCompactor` | Backwards-compatible alias extending `TreeCompactor` |
|  | `BaseCompactor` | Shared context-limit detection and base behavior for custom compactors |
| `cli.js` | `ChatCLI` | Plain-text interactive terminal chat |
|  | `MarkdownChatCLI` | Interactive chat with streamed Markdown formatting |

`ChatWithTools` and `BaseCompactor` are shared base classes; use their concrete subclasses for normal configuration.