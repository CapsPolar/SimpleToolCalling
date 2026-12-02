# FreePiolet example

FreePiolet is one agent example in this repository. It imports the reusable API, chat, CLI, and compactor modules directly; it defines and owns its tools in `src/tools.js`, so you can customize them without changing the root tools or example `index.js`.

## Run

```sh
npm --prefix examples/FreePiolet start
```

The starter configures the Llama.cpp API. Start a compatible Llama.cpp server before running FreePiolet, or change the API import in `src/main.js` to `OllamaAPI` to use Ollama.

Add tools to the `tools` array in `src/tools.js`. Each tool has a model-facing `definition` and an `executor` function that runs when the model calls the tool. FreePiolet can read UTF-8 text files (up to 1 MiB), create or overwrite UTF-8 text files within its directory, and stage all changes in the current Git repository to create a commit with a message and body. File paths must be relative to FreePiolet; the parent directory must already exist.
