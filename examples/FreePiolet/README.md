# FreePiolet example

FreePiolet is one agent example in this repository. It imports the reusable API, chat, CLI, and compactor modules directly; it defines and owns its tools in `src/tools.js`, so you can customize them without changing the root tools or example `index.js`.

## Run

```sh
npm --prefix examples/FreePiolet start
```

The starter configures the Llama.cpp API. Start a compatible Llama.cpp server before running FreePiolet, or change the API import in `src/main.js` to `OllamaAPI` to use Ollama.

Add tools to the `tools` array in `src/tools.js`. Each tool has a model-facing `definition` and an `executor` function that runs when the model calls the tool. File tools work with relative paths from the current working directory or absolute paths: `list_files` lists immediate files and folders, `search_file_contents` recursively searches file contents for an exact case-sensitive pattern, `search_files_by_name` recursively finds files whose names contain an exact case-sensitive pattern, `read_text_file` reads UTF-8 text files (up to 1 MiB), `write_text_file` creates or overwrites UTF-8 text files when the parent directory already exists, `create_directory` creates directories and missing parents, `delete_file` deletes a regular file, and `delete_folder` recursively deletes a directory and its contents. `git_commit` stages all changes in the current Git repository and creates a commit with a message and body, adding FreePiolet as a co-author.
