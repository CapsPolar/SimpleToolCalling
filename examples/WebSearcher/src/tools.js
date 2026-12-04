import { chromium } from "playwright";

const maxPageTextLength = 12_000;
let browser;
let page;
let controlReferences = new Map();
let nextControlReference = 1;
let previousPageText;
let previousPageUrl;
let previousControls;
let previousControlsUrl;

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

const getTextDelta = (previousText, currentText) => {
  const previousWords = previousText ? previousText.split(/\s+/) : [];
  const currentWords = currentText ? currentText.split(/\s+/) : [];
  let prefixLength = 0;
  while (
    prefixLength < previousWords.length &&
    prefixLength < currentWords.length &&
    previousWords[prefixLength] === currentWords[prefixLength]
  ) {
    prefixLength++;
  }

  let suffixLength = 0;
  while (
    suffixLength < previousWords.length - prefixLength &&
    suffixLength < currentWords.length - prefixLength &&
    previousWords[previousWords.length - suffixLength - 1] ===
      currentWords[currentWords.length - suffixLength - 1]
  ) {
    suffixLength++;
  }

  return {
    removed: previousWords
      .slice(prefixLength, previousWords.length - suffixLength)
      .join(" "),
    added: currentWords
      .slice(prefixLength, currentWords.length - suffixLength)
      .join(" "),
  };
};

const getControlDelta = (previous, current) => {
  if (previous === undefined) {
    return current.length
      ? `Visible controls (initial snapshot):\n${JSON.stringify(current, null, 2)}`
      : "No visible interactive controls found.";
  }

  const previousByRef = new Map(previous.map((control) => [control.ref, control]));
  const currentByRef = new Map(current.map((control) => [control.ref, control]));
  const added = current.filter((control) => !previousByRef.has(control.ref));
  const removed = previous.filter((control) => !currentByRef.has(control.ref));
  const changed = [];

  for (const control of current) {
    const oldControl = previousByRef.get(control.ref);
    if (!oldControl) {
      continue;
    }

    const changes = {};
    for (const key of new Set([
      ...Object.keys(oldControl),
      ...Object.keys(control),
    ])) {
      if (key !== "ref" && oldControl[key] !== control[key]) {
        changes[key] = { from: oldControl[key], to: control[key] };
      }
    }
    if (Object.keys(changes).length) {
      changed.push({ ref: control.ref, changes });
    }
  }

  const sections = [];
  if (added.length) {
    sections.push(`Added:\n${JSON.stringify(added, null, 2)}`);
  }
  if (removed.length) {
    sections.push(`Removed:\n${JSON.stringify(removed, null, 2)}`);
  }
  if (changed.length) {
    sections.push(`Changed:\n${JSON.stringify(changed, null, 2)}`);
  }
  return sections.length
    ? `Visible control changes since the previous inspection:\n${sections.join("\n")}`
    : "No visible control changes since the previous inspection.";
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
  const isInitialSnapshot = previousPageUrl !== url || previousPageText === undefined;
  const textDelta = isInitialSnapshot
    ? null
    : getTextDelta(previousPageText, displayedText);
  previousPageUrl = url;
  previousPageText = displayedText;

  let textDescription;
  if (isInitialSnapshot) {
    textDescription = `Visible page text (initial snapshot):\n${displayedText || "(No visible page text.)"}`;
  } else if (!textDelta.removed && !textDelta.added) {
    textDescription = "Visible page text: no changes since the previous page result.";
  } else {
    const changes = [];
    if (textDelta.removed) {
      changes.push(`Removed:\n${textDelta.removed}`);
    }
    if (textDelta.added) {
      changes.push(`Added:\n${textDelta.added}`);
    }
    textDescription = `Visible page text changes since the previous page result:\n${changes.join("\n")}`;
  }

  return [
    `Title: ${title || "(untitled)"}`,
    `URL: ${url}`,
    `Viewport: ${viewport.width}x${viewport.height}; scroll position: ${viewport.scrollX}, ${viewport.scrollY}`,
    "",
    textDescription,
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
  previousPageText = undefined;
  previousPageUrl = undefined;
  previousControls = undefined;
  previousControlsUrl = undefined;
  const pageDetails = await describePage(activePage);
  return `${response ? `HTTP status: ${response.status()}\n` : ""}${pageDetails}`;
};

const readPage = async () => describePage(requireOpenPage());

const inspectControls = async () => {
  const activePage = requireOpenPage();
  const currentUrl = activePage.url();
  if (previousControlsUrl !== currentUrl) {
    controlReferences.clear();
    previousControls = undefined;
    previousControlsUrl = currentUrl;
  }

  const locator = activePage.locator(
    'input:not([type="hidden"]), textarea, select, button, a[href], [role="button"], [role="link"], [role="searchbox"], [contenteditable="true"]',
  );
  const visibleIndexes = await locator.evaluateAll(getViewportVisibleIndexes);
  const { controls, nextReferenceNumber } = await locator.evaluateAll(
    (nodes, { indexes, firstReferenceNumber, knownReferences }) => {
      let nextRefNumber = firstReferenceNumber;
      const assignedReferences = new Set();
      const currentControls = indexes.map((nodeIndex) => {
        const element = nodes[nodeIndex];
        const existingRef = element.getAttribute("data-websearcher-control-ref");
        const canReuseReference =
          knownReferences.includes(existingRef) &&
          !assignedReferences.has(existingRef);
        const ref = canReuseReference
          ? existingRef
          : `c${nextRefNumber++}`;
        assignedReferences.add(ref);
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
      });
      return {
        controls: currentControls,
        nextReferenceNumber: nextRefNumber,
      };
    },
    {
      indexes: visibleIndexes,
      firstReferenceNumber: nextControlReference,
      knownReferences: [...controlReferences.keys()],
    },
  );
  nextControlReference = nextReferenceNumber;

  const currentReferences = new Map();
  for (const { ref, details } of controls) {
    currentReferences.set(ref, details);
  }
  const currentControls = controls.map(({ ref, details }) => ({
    ref,
    ...details,
  }));
  const description = getControlDelta(previousControls, currentControls);
  controlReferences = currentReferences;
  previousControls = currentControls;

  return description;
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
    "Open an HTTP(S) URL in the visible browser and return the page title, URL, status, and an initial snapshot of visible viewport text. Later page results contain only text changes.",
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
    "Read the title, current URL, and changes to text currently visible in the viewport since the previous page result.",
    {},
    [],
    readPage,
  ),
  makeTool(
    "inspect_controls",
    "Report the initial list or changes to interactive controls currently visible in the viewport, including stable references, labels, types, placeholders, names, current values, and disabled states. References remain valid across actions while the same controls stay visible. Call again after an action or when the page changes.",
    {},
    [],
    inspectControls,
  ),
  makeTool(
    "use_control",
    "Act on a control reference returned by inspect_controls: click it, fill a text field, or press a keyboard key such as Enter. References stay stable while their controls remain visible; reinspect to learn about control changes.",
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
    "Click the first currently visible page element matching a CSS selector, then return only changes to the resulting viewport text.",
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
    "Scroll the current page up or down by a number of pixels, then return only changes to viewport text.",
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
