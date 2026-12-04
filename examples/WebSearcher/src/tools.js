import { chromium } from "playwright";

const maxPageTextLength = 12_000;
let browser;
let page;
let controlReferences = new Map();
let nextControlReference = 1;

const isRecord = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const requireString = (value, name) => {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${name} requires a non-empty string.`);
  }
  return value.trim();
};

const getPage = async () => {
  if (!browser?.isConnected()) {
    browser = await chromium.launch({ headless: false });
    page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  } else if (!page || page.isClosed()) {
    page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  }
  return page;
};

const requireOpenPage = () => {
  if (!browser?.isConnected() || !page || page.isClosed()) {
    throw new Error("No browser page is open. Call open_url first.");
  }
  return page;
};

const getViewportVisibleIndexes = (elements) => {
  const isVisible = (element) => {
    const style = window.getComputedStyle(element);
    if (
      style.visibility === "hidden" ||
      style.visibility === "collapse" ||
      style.display === "none" ||
      style.pointerEvents === "none"
    ) {
      return false;
    }

    for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
      const ancestorStyle = window.getComputedStyle(ancestor);
      if (
        ancestorStyle.display === "none" ||
        ancestorStyle.visibility === "hidden" ||
        ancestorStyle.visibility === "collapse" ||
        Number(ancestorStyle.opacity) === 0
      ) {
        return false;
      }
    }

    const rect = element.getBoundingClientRect();
    if (
      rect.width <= 0 ||
      rect.height <= 0 ||
      rect.right <= 0 ||
      rect.bottom <= 0 ||
      rect.left >= window.innerWidth ||
      rect.top >= window.innerHeight
    ) {
      return false;
    }

    for (
      let ancestor = element.parentElement;
      ancestor;
      ancestor = ancestor.parentElement
    ) {
      const ancestorStyle = window.getComputedStyle(ancestor);
      const clipsX = ["hidden", "clip", "scroll", "auto"].includes(
        ancestorStyle.overflowX,
      );
      const clipsY = ["hidden", "clip", "scroll", "auto"].includes(
        ancestorStyle.overflowY,
      );
      if (!clipsX && !clipsY) {
        continue;
      }

      const ancestorRect = ancestor.getBoundingClientRect();
      const clipLeft = ancestorRect.left + ancestor.clientLeft;
      const clipTop = ancestorRect.top + ancestor.clientTop;
      const clipRight = clipLeft + ancestor.clientWidth;
      const clipBottom = clipTop + ancestor.clientHeight;
      if (
        (clipsX && (rect.right <= clipLeft || rect.left >= clipRight)) ||
        (clipsY && (rect.bottom <= clipTop || rect.top >= clipBottom))
      ) {
        return false;
      }
    }

    return true;
  };

  return elements.flatMap((element, index) =>
    isVisible(element) ? [index] : [],
  );
};

const describePage = async (activePage) => {
  const [title, url, viewport, text] = await Promise.all([
    activePage.title(),
    Promise.resolve(activePage.url()),
    activePage.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
      scrollX: Math.round(window.scrollX),
      scrollY: Math.round(window.scrollY),
    })),
    activePage.locator("body").evaluate((body) => {
      const isVisibleTextRect = (rect, element) => {
        if (
          rect.width <= 0 ||
          rect.height <= 0 ||
          rect.right <= 0 ||
          rect.bottom <= 0 ||
          rect.left >= window.innerWidth ||
          rect.top >= window.innerHeight
        ) {
          return false;
        }

        for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
          const style = window.getComputedStyle(ancestor);
          if (
            style.visibility === "hidden" ||
            style.visibility === "collapse" ||
            style.display === "none" ||
            Number(style.opacity) === 0
          ) {
            return false;
          }
        }

        for (
          let ancestor = element;
          ancestor;
          ancestor = ancestor.parentElement
        ) {
          const style = window.getComputedStyle(ancestor);
          const clipsX = ["hidden", "clip", "scroll", "auto"].includes(
            style.overflowX,
          );
          const clipsY = ["hidden", "clip", "scroll", "auto"].includes(
            style.overflowY,
          );
          if (!clipsX && !clipsY) {
            continue;
          }

          const ancestorRect = ancestor.getBoundingClientRect();
          const clipLeft = ancestorRect.left + ancestor.clientLeft;
          const clipTop = ancestorRect.top + ancestor.clientTop;
          const clipRight = clipLeft + ancestor.clientWidth;
          const clipBottom = clipTop + ancestor.clientHeight;
          if (
            (clipsX && (rect.right <= clipLeft || rect.left >= clipRight)) ||
            (clipsY && (rect.bottom <= clipTop || rect.top >= clipBottom))
          ) {
            return false;
          }
        }

        return true;
      };

      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      const visibleWords = [];
      let node;
      while ((node = walker.nextNode())) {
        const element = node.parentElement;
        if (
          !element ||
          element.closest("script, style, noscript, template")
        ) {
          continue;
        }

        const text = node.textContent || "";
        const nodeRange = document.createRange();
        nodeRange.selectNodeContents(node);
        const nodeIsVisible = Array.from(nodeRange.getClientRects()).some(
          (rect) => isVisibleTextRect(rect, element),
        );
        nodeRange.detach();
        if (!nodeIsVisible) {
          continue;
        }

        const wordPattern = /\S+/g;
        let match;
        while ((match = wordPattern.exec(text))) {
          const range = document.createRange();
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          const isVisible = Array.from(range.getClientRects()).some((rect) =>
            isVisibleTextRect(rect, element),
          );
          range.detach();
          if (isVisible) {
            visibleWords.push(match[0]);
          }
        }
      }

      return visibleWords.join(" ");
    }),
  ]);
  const clipped = text.length > maxPageTextLength;
  const displayedText = clipped
    ? `${text.slice(0, maxPageTextLength)}\n\n[Visible page text truncated.]`
    : text;
  return [
    `Title: ${title || "(untitled)"}`,
    `URL: ${url}`,
    `Viewport: ${viewport.width}x${viewport.height}; scroll position: ${viewport.scrollX}, ${viewport.scrollY}`,
    "",
    displayedText || "(No visible page text.)",
  ].join("\n");
};

const openUrl = async ({ url }) => {
  const input = requireString(url, "open_url");
  let parsedUrl;
  try {
    parsedUrl = new URL(input);
  } catch {
    throw new Error("open_url requires a valid absolute URL.");
  }
  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    throw new Error("open_url only supports HTTP and HTTPS URLs.");
  }
  if (parsedUrl.username || parsedUrl.password) {
    throw new Error("open_url does not accept URLs containing credentials.");
  }

  const activePage = await getPage();
  const response = await activePage.goto(parsedUrl.href, {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });
  controlReferences.clear();
  const pageDetails = await describePage(activePage);
  return `${response ? `HTTP status: ${response.status()}\n` : ""}${pageDetails}`;
};

const readPage = async () => describePage(requireOpenPage());

const inspectControls = async () => {
  const activePage = requireOpenPage();
  const locator = activePage.locator(
    'input:not([type="hidden"]), textarea, select, button, a[href], [role="button"], [role="link"], [role="searchbox"], [contenteditable="true"]',
  );
  const visibleIndexes = await locator.evaluateAll(getViewportVisibleIndexes);
  const controls = await locator.evaluateAll(
    (nodes, { indexes, firstReferenceNumber }) =>
      indexes.map((nodeIndex, index) => {
        const element = nodes[nodeIndex];
        const ref = `c${firstReferenceNumber + index}`;
        element.setAttribute("data-websearcher-control-ref", ref);
        const label = element.labels?.[0]?.innerText?.trim();
        return {
          ref,
          details: {
            tag: element.tagName.toLowerCase(),
            type: element.getAttribute("type") || undefined,
            role: element.getAttribute("role") || undefined,
            text: element.innerText?.trim().slice(0, 200) || undefined,
            label: label || undefined,
            ariaLabel: element.getAttribute("aria-label") || undefined,
            placeholder: element.getAttribute("placeholder") || undefined,
            name: element.getAttribute("name") || undefined,
            value:
              element instanceof HTMLInputElement ||
              element instanceof HTMLTextAreaElement ||
              element instanceof HTMLSelectElement
                ? element.value
                : undefined,
            disabled:
              "disabled" in element ? Boolean(element.disabled) : undefined,
          },
        };
      }),
    { indexes: visibleIndexes, firstReferenceNumber: nextControlReference },
  );

  controlReferences = new Map();
  for (const { ref, details } of controls) {
    nextControlReference++;
    controlReferences.set(ref, details);
  }

  return controls.length
    ? JSON.stringify(
        controls.map(({ ref, details }) => ({ ref, ...details })),
        null,
        2,
      )
    : "No visible interactive controls found.";
};

const useControl = async ({ ref, action, value, key }) => {
  const reference = requireString(ref, "use_control");
  if (!controlReferences.has(reference)) {
    throw new Error(
      `Unknown or stale control reference "${reference}". Call inspect_controls first.`,
    );
  }
  if (!["click", "fill", "press"].includes(action)) {
    throw new Error('use_control action must be "click", "fill", or "press".');
  }

  const activePage = requireOpenPage();
  const locator = activePage.locator(
    `[data-websearcher-control-ref="${reference}"]`,
  );
  const visibleIndexes = await locator.evaluateAll(getViewportVisibleIndexes);
  if ((await locator.count()) !== 1 || visibleIndexes[0] !== 0) {
    controlReferences.delete(reference);
    throw new Error(
      `Control "${reference}" is no longer visible in the viewport. Call inspect_controls again.`,
    );
  }

  if (action === "click") {
    await locator.click({ timeout: 10_000 });
  } else if (action === "fill") {
    if (typeof value !== "string") {
      throw new Error('use_control action "fill" requires a string value.');
    }
    await locator.fill(value, { timeout: 10_000 });
  } else {
    const keyToPress = requireString(key, "use_control press");
    await locator.press(keyToPress, { timeout: 10_000 });
  }

  controlReferences.clear();
  await activePage.waitForTimeout(250);
  return await describePage(activePage);
};

const clickElement = async ({ selector }) => {
  const input = requireString(selector, "click_element");
  const activePage = requireOpenPage();
  const locator = activePage.locator(input);
  const visibleIndexes = await locator.evaluateAll(getViewportVisibleIndexes);
  if (visibleIndexes.length === 0) {
    throw new Error("click_element did not match an element in the viewport.");
  }
  await locator.nth(visibleIndexes[0]).click({ timeout: 10_000 });
  controlReferences.clear();
  return await describePage(activePage);
};

const scrollPage = async ({ direction, pixels = 600 }) => {
  if (!["up", "down"].includes(direction)) {
    throw new Error('scroll_page direction must be "up" or "down".');
  }
  if (
    typeof pixels !== "number" ||
    !Number.isInteger(pixels) ||
    pixels < 1 ||
    pixels > 2_000
  ) {
    throw new Error("scroll_page pixels must be an integer from 1 to 2000.");
  }

  const activePage = requireOpenPage();
  await activePage.mouse.wheel(
    0,
    direction === "down" ? pixels : -pixels,
  );
  await activePage.waitForTimeout(100);
  controlReferences.clear();
  return await describePage(activePage);
};

const makeTool = (name, description, properties, required, executor) => ({
  definition: {
    type: "function",
    function: {
      name,
      description,
      parameters: {
        type: "object",
        properties,
        ...(required.length > 0 ? { required } : {}),
      },
    },
  },
  executor: async (args) => {
    try {
      if (!isRecord(args)) {
        throw new Error(`${name} requires an object of arguments.`);
      }
      return await executor(args);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return `Tool error: ${detail}\nUse this error to correct the tool call or explain why the requested action could not be completed.`;
    }
  },
});

export const tools = [
  makeTool(
    "open_url",
    "Open an HTTP(S) URL in the visible browser and return the page title, URL, status, and text currently visible in the viewport.",
    {
      url: {
        type: "string",
        description: "Absolute HTTP(S) URL to open.",
      },
    },
    ["url"],
    openUrl,
  ),
  makeTool(
    "read_page",
    "Read the title, current URL, and text currently visible in the viewport.",
    {},
    [],
    readPage,
  ),
  makeTool(
    "inspect_controls",
    "List interactive page controls currently visible in the viewport, with stable references, labels, types, placeholders, names, current values, and disabled states. Call again after using a control or when the page changes.",
    {},
    [],
    inspectControls,
  ),
  makeTool(
    "use_control",
    "Act on a control reference returned by inspect_controls: click it, fill a text field, or press a keyboard key such as Enter. Reinspect controls after any action because references are refreshed.",
    {
      ref: {
        type: "string",
        description: "Control reference returned by inspect_controls.",
      },
      action: {
        type: "string",
        enum: ["click", "fill", "press"],
      },
      value: {
        type: "string",
        description: "Text to enter when action is fill.",
      },
      key: {
        type: "string",
        description: "Keyboard key to press when action is press, such as Enter.",
      },
    },
    ["ref", "action"],
    useControl,
  ),
  makeTool(
    "click_element",
    "Click the first currently visible page element matching a CSS selector, then return the resulting page title, URL, and viewport text.",
    {
      selector: {
        type: "string",
        description: "CSS selector for the element to click.",
      },
    },
    ["selector"],
    clickElement,
  ),
  makeTool(
    "scroll_page",
    "Scroll the current page up or down by a number of pixels, then return the text currently visible in the viewport.",
    {
      direction: {
        type: "string",
        enum: ["up", "down"],
      },
      pixels: {
        type: "integer",
        description: "Scroll distance from 1 to 2000 pixels; defaults to 600.",
      },
    },
    ["direction"],
    scrollPage,
  ),
];
