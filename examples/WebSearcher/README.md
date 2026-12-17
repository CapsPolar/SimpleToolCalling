# WebSearcher example

WebSearcher is an agent example that opens a URL in a visible, maximized Chromium browser and uses Playwright to inspect and interact with the page. The page uses the browser window's actual viewport size so responsive layouts match the visible window. Opening a URL waits up to 10 seconds for rendered text or visible controls, which helps with client-rendered apps, then waits 1 second and requires the page DOM to remain unchanged for 2 seconds before returning an initial snapshot. Browser actions use the same delay and stability check before returning. This check observes DOM changes, page load, scrolling, resizing, and finite animations without repeatedly capturing screenshots. Stability checks time out after 10 seconds; if the page keeps changing, the current page data is returned anyway. If content does not appear within the initial render wait, the result includes a warning. Each browser result contains a single page-content view: interactive controls replace their plain text in the flow with an explicit reference and quoted label, for example `[clickable @a1: "Search"]` and `[fillable @a2: "Email address"]`. This makes each control's own text unambiguous. Besides native controls and semantic roles, WebSearcher heuristically detects visible elements with a `tabindex`, click handler, or pointer cursor, so custom clickable icons can be exposed without site-specific selectors. It labels controls from accessible names and visible text where available; otherwise it describes them as unlabeled controls or icons and may include nearby text for context. These heuristics can expose a false positive or miss custom interactions that have no detectable DOM or style cue. References are only valid for the latest browser result. This is DOM-based, viewport-limited extraction rather than screenshot OCR, so text embedded in images, canvas, video, or embedded frames is not extracted. Only text bounds intersecting the browser viewport are included; WebSearcher does not fall back to dumping the whole page body.

WebSearcher tries to keep clicked navigation in the current tab: it changes clicked `_blank` links and form targets to `_self`, and redirects `window.open(url)` calls into the current page. This is best-effort, not a browser-level guarantee. A site that depends on a separate window (for example, a popup-based sign-in flow), uses another popup mechanism, or opens a blank popup before navigating it may not work as expected.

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

The browser is visible so you can observe the agent's actions. Use the `@` reference from a control entry with `click_control` or `fill_control`; for example, pass `@a1` to click `[clickable @a1: "Search"]`. The quoted label is the text associated with the control. Controls without a usable name are still included with a descriptive fallback label. References use lowercase letters and digits and are refreshed with each browser result. Filling a field automatically presses Enter after entering the text. There are no separate page-reading, control-inspection, or CSS-click tools; each browser action returns the updated page content with inline interactive references. `scroll_page` advances the focused or most relevant visible scrollable container (favoring dialogs/popups) by about 85% of that container's visible height, and falls back to the page when no inner container can scroll. It accepts an optional `direction` of `up` or `down`, but no pixel count. Tool errors are returned to the model so it can recover. Earlier tool results remain in chat history. The agent is instructed not to enter credentials, submit forms, make purchases, or click controls that commit consequential actions. Review the browser before allowing interaction with sensitive pages.
