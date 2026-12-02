# FreePiolet example

FreePiolet is one agent example in this repository. It imports the reusable API, chat, CLI, compactor, and tools modules directly; it does not import or depend on the root example `index.js`.

## Run

```sh
npm --prefix examples/FreePiolet start
```

The starter configures the Llama.cpp API. Start a compatible Llama.cpp server before running FreePiolet, or change the API import in `src/main.js` to `OllamaAPI` to use Ollama.
