# WebSearcher example

WebSearcher is an agent example that opens a URL in a visible Chromium browser and uses Playwright to inspect and interact with the page. Opening a URL waits up to 10 seconds for rendered text or visible controls, which helps with client-rendered apps, then waits 1 second and requires the page DOM to remain unchanged for 2 seconds before returning an initial snapshot. Browser actions use the same delay and stability check before returning. This check observes DOM changes, page load, scrolling, resizing, and finite animations without repeatedly capturing screenshots. Stability checks time out after 10 seconds; if the page keeps changing, the current page data is returned anyway. If content does not appear within the initial render wait, the result includes a warning. Subsequent actions return changes to visible page text and the current controls as a compact array of text labels. This is DOM-based extraction rather than screenshot OCR, so text embedded in images, canvas, video, or embedded frames is not extracted.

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

The browser is visible so you can observe the agent's actions. Browser results place interactive control labels and unique references inline in the visible page text, for example `Search Amazon @0`. References use lowercase letters and numbers and are unique for the browser session. Pass a reference without the `@` to `click_control` or `fill_control`; the reference identifies the control even when labels repeat. The result does not label controls as clickable or fillable: if the wrong tool is used, it returns an error naming the correct tool without acting. Filling a field automatically presses Enter after entering the text. There are no separate page-reading, control-inspection, or CSS-click tools; each browser action returns page text changes with inline control references. `scroll_page` advances the focused or most relevant visible scrollable container (favoring dialogs/popups) by about 85% of that container's visible height, and falls back to the page when no inner container can scroll. It accepts an optional `direction` of `up` or `down`, but no pixel count. Tool errors are returned to the model so it can recover. Earlier tool results remain in chat history. The agent is instructed not to enter credentials, submit forms, make purchases, or click controls that commit consequential actions. Review the browser before allowing interaction with sensitive pages.
