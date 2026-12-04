# WebSearcher example

WebSearcher is an agent example that opens a URL in a visible Chromium browser and uses Playwright to inspect and interact with the page. Opening a URL returns an initial snapshot of rendered text and interactive controls currently visible in the browser viewport. Subsequent actions return only changes to visible text and controls. A new URL starts a fresh snapshot. Control references stay stable while the same controls remain visible, including across fill/press actions. This is DOM-based extraction rather than screenshot OCR, so text embedded in images, canvas, video, or embedded frames is not extracted.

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

The browser is visible so you can observe the agent's actions. Use the references returned by `open_url` or the latest browser action with `use_control` (click, fill, or press a key). There are no separate page-reading, control-inspection, or CSS-click tools; each browser action returns page and control changes. `scroll_page` advances by about 85% of the viewport height by default, leaving overlap between views; it accepts an optional `direction` of `up` or `down`, but no pixel count. Tool errors are returned to the model so it can recover. Earlier tool results remain in chat history. The agent is instructed not to enter credentials, submit forms, make purchases, or click controls that commit consequential actions. Review the browser before allowing interaction with sensitive pages.
