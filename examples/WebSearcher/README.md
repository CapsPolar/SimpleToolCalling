# WebSearcher example

WebSearcher is an agent example that opens a URL in a visible Chromium browser and uses Playwright to inspect and interact with the page. Page-reading tools return rendered text currently visible in the browser viewport, and control inspection lists only controls currently visible there. Scrolling refreshes the available control references. This is DOM-based extraction rather than screenshot OCR, so text embedded in images, canvas, video, or embedded frames is not extracted.

## Setup

From the repository root, install the example dependencies and Chromium:

```sh
npm --prefix examples/WebSearcher install
npx --prefix examples/WebSearcher playwright install chromium
```

Start a compatible Llama.cpp server, then run WebSearcher:

```sh
npm --prefix examples/WebSearcher start
```

The starter uses the Llama.cpp API. To use Ollama instead, change the API import in `src/main.js` to `OllamaAPI`.

## Example prompts

- "Open https://example.com and summarize the page."
- "https://www.wikipedia.org/ open it, search for \"iron man\" and open the first article"
- "Open this URL, find the pricing section, and tell me the listed plans."
- "Scroll down and inspect the next section."
- "Click the link labeled About and summarize the page it opens."

The browser is visible so you can observe the agent's actions. Page controls are discovered with `inspect_controls`, then operated with `use_control` (click, fill, or press a key). Control references are refreshed after each action or scroll, so inspect the controls again before using another reference. Tool errors are returned to the model so it can recover, for example by inspecting the controls again after a stale-reference error. Earlier tool results remain in chat history; only new results are restricted to the current viewport. The agent is instructed not to enter credentials, submit forms, make purchases, or click controls that commit consequential actions. Review the browser before allowing interaction with sensitive pages.
