import { chromium } from "playwright";

const maxPageTextLength = 12_000;
const pageStabilityDelayMs = 1_000;
const pageStabilityIntervalMs = 2_000;
const pageStabilityPollIntervalMs = 250;
const pageStabilityTimeoutMs = 60_000;
const interactiveControlSelector =
  'input:not([type="hidden"]), textarea, select, button, a[href], [role="button"], [role="link"], [role="searchbox"], [contenteditable="true"]';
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
    ? `Visible control changes since the previous browser result:\n${sections.join("\n")}`
    : "No visible control changes since the previous browser result.";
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
  const controlDescription = await describeControls(activePage);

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
    "",
    controlDescription,
  ].join("\n");
};

const waitForRenderedPage = async (activePage) => {
  try {
    await activePage.waitForFunction(
      (controlSelector) => {
        if (document.body?.innerText.trim()) {
          return true;
        }

        return Array.from(document.querySelectorAll(controlSelector)).some(
          (element) => {
            const style = window.getComputedStyle(element);
            const rect = element.getBoundingClientRect();
            return (
              style.display !== "none" &&
              style.visibility !== "hidden" &&
              style.visibility !== "collapse" &&
              rect.width > 0 &&
              rect.height > 0 &&
              rect.right > 0 &&
              rect.bottom > 0 &&
              rect.left < window.innerWidth &&
              rect.top < window.innerHeight
            );
          },
        );
      },
      interactiveControlSelector,
      { timeout: 10_000 },
    );
    return true;
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      return false;
    }
    throw error;
  }
};

const waitForVisualStability = async (activePage) => {
  await activePage.waitForTimeout(pageStabilityDelayMs);

  await activePage.evaluate(
    ({ stabilityInterval, pollInterval, timeout }) =>
      new Promise((resolve, reject) => {
        let stableSince = performance.now();
        let pollTimer;
        let timeoutTimer;
        const observer = new MutationObserver(() => {
          stableSince = performance.now();
        });

        const cleanup = () => {
          observer.disconnect();
          window.removeEventListener("load", resetStability, true);
          window.removeEventListener("resize", resetStability);
          window.removeEventListener("scroll", resetStability, true);
          clearInterval(pollTimer);
          clearTimeout(timeoutTimer);
        };
        const resetStability = () => {
          stableSince = performance.now();
        };

        observer.observe(document.documentElement, {
          attributes: true,
          childList: true,
          characterData: true,
          subtree: true,
        });
        window.addEventListener("load", resetStability, true);
        window.addEventListener("resize", resetStability);
        window.addEventListener("scroll", resetStability, true);

        pollTimer = setInterval(() => {
          const hasRunningFiniteAnimation = document
            .getAnimations()
            .some(
              (animation) =>
                animation.playState === "running" &&
                animation.effect?.getTiming().iterations !== Infinity,
            );
          if (hasRunningFiniteAnimation) {
            resetStability();
          } else if (performance.now() - stableSince >= stabilityInterval) {
            cleanup();
            resolve();
          }
        }, pollInterval);

        timeoutTimer = setTimeout(() => {
          cleanup();
          reject(
            new Error(
              `Page did not remain visually stable for ${stabilityInterval} ms within ${timeout} ms.`,
            ),
          );
        }, timeout);
      }),
    {
      stabilityInterval: pageStabilityIntervalMs,
      pollInterval: pageStabilityPollIntervalMs,
      timeout: pageStabilityTimeoutMs,
    },
  );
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
  const renderedPageReady = await waitForRenderedPage(activePage);
  controlReferences.clear();
  previousPageText = undefined;
  previousPageUrl = undefined;
  previousControls = undefined;
  previousControlsUrl = undefined;
  await waitForVisualStability(activePage);
  const pageDetails = await describePage(activePage);
  const readinessWarning = renderedPageReady
    ? ""
    : "\nWarning: No rendered page text or visible controls appeared within 10 seconds; the page snapshot may be incomplete.";
  return `${response ? `HTTP status: ${response.status()}\n` : ""}${pageDetails}${readinessWarning}`;
};

const describeControls = async (activePage) => {
  const currentUrl = activePage.url();
  if (previousControlsUrl !== currentUrl) {
    controlReferences.clear();
    previousControls = undefined;
    previousControlsUrl = currentUrl;
  }

  const locator = activePage.locator(interactiveControlSelector);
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
      `Unknown or stale control reference "${reference}". Use scroll_page to refresh the visible controls and their references.`,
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
      `Control "${reference}" is no longer visible in the viewport. Call scroll_page to refresh visible controls.`,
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

  await waitForVisualStability(activePage);
  return await describePage(activePage);
};

const scrollPage = async ({ direction = "down" }) => {
  if (!["up", "down"].includes(direction)) {
    throw new Error('scroll_page direction must be "up" or "down".');
  }

  const activePage = requireOpenPage();
  const scrollTarget = await activePage.evaluate((scrollDirection) => {
    const root = document.scrollingElement;
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const activeElement = document.activeElement;
    const modalSelector = 'dialog[open], [role="dialog"], [aria-modal="true"]';
    const visibleRect = (element) => {
      const style = window.getComputedStyle(element);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        style.visibility === "collapse" ||
        Number(style.opacity) === 0
      ) {
        return null;
      }

      const rect = element.getBoundingClientRect();
      const left = Math.max(0, rect.left);
      const top = Math.max(0, rect.top);
      const right = Math.min(viewport.width, rect.right);
      const bottom = Math.min(viewport.height, rect.bottom);
      if (right <= left || bottom <= top) {
        return null;
      }

      for (
        let ancestor = element.parentElement;
        ancestor;
        ancestor = ancestor.parentElement
      ) {
        const ancestorStyle = window.getComputedStyle(ancestor);
        if (
          ancestorStyle.display === "none" ||
          ancestorStyle.visibility === "hidden" ||
          ancestorStyle.visibility === "collapse" ||
          Number(ancestorStyle.opacity) === 0
        ) {
          return null;
        }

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
        if (clipsX) {
          if (right <= clipLeft || left >= clipRight) {
            return null;
          }
        }
        if (clipsY) {
          if (bottom <= clipTop || top >= clipBottom) {
            return null;
          }
        }
      }

      return {
        left,
        top,
        right,
        bottom,
        area: (right - left) * (bottom - top),
      };
    };

    const modal = Array.from(document.querySelectorAll(modalSelector)).find(
      (element) => visibleRect(element),
    );
    const modalIsVisible = Boolean(modal);
    const candidates = Array.from(document.querySelectorAll("*"))
      .filter((element) => element !== document.body && element !== root)
      .flatMap((element) => {
        const style = window.getComputedStyle(element);
        if (!["auto", "scroll", "overlay"].includes(style.overflowY)) {
          return [];
        }

        const maxScroll = element.scrollHeight - element.clientHeight;
        if (maxScroll <= 1) {
          return [];
        }

        const rect = visibleRect(element);
        if (!rect) {
          return [];
        }
        const canScroll =
          scrollDirection === "down"
            ? element.scrollTop < maxScroll - 1
            : element.scrollTop > 1;
        if (!canScroll) {
          return [];
        }

        let focusDistance = -1;
        for (
          let ancestor = activeElement;
          ancestor;
          ancestor = ancestor.parentElement
        ) {
          if (ancestor === element) {
            focusDistance = 0;
            break;
          }
          focusDistance++;
        }

        const isInsideModal = Boolean(modalIsVisible && modal.contains(element));
        let isFixedLayer = false;
        for (
          let ancestor = element;
          ancestor;
          ancestor = ancestor.parentElement
        ) {
          if (window.getComputedStyle(ancestor).position === "fixed") {
            isFixedLayer = true;
            break;
          }
        }
        const category = isInsideModal
          ? focusDistance >= 0
            ? 5
            : 4
          : modalIsVisible
            ? 1
            : focusDistance >= 0
              ? 3
              : isFixedLayer
                ? 2
                : 1;
        let depthWithinModal = 0;
        if (isInsideModal) {
          for (
            let ancestor = element;
            ancestor && ancestor !== modal;
            ancestor = ancestor.parentElement
          ) {
            depthWithinModal++;
          }
        }

        return [
          {
            element,
            rect,
            maxScroll,
            category,
            focusDistance,
            depthWithinModal,
          },
        ];
      })
      .sort(
        (left, right) =>
          right.category - left.category ||
          (left.category === 5 || left.category === 3
            ? left.focusDistance - right.focusDistance
            : right.depthWithinModal - left.depthWithinModal) ||
          right.rect.area - left.rect.area,
      );

    const candidate = candidates[0];
    if (candidate) {
      const { element, maxScroll } = candidate;
      const distance = Math.max(1, Math.round(element.clientHeight * 0.85));
      const previousScrollTop = element.scrollTop;
      element.scrollTop =
        scrollDirection === "down"
          ? Math.min(maxScroll, previousScrollTop + distance)
          : Math.max(0, previousScrollTop - distance);
      return {
        name:
          element.getAttribute("aria-label") ||
          element.getAttribute("role") ||
          element.tagName.toLowerCase(),
        moved: element.scrollTop !== previousScrollTop,
        position: element.scrollTop,
      };
    }

    if (modalIsVisible) {
      return {
        name: "modal",
        moved: false,
        position: null,
      };
    }

    const maxRootScroll = root.scrollHeight - root.clientHeight;
    const previousRootScroll = root.scrollTop;
    const rootDistance = Math.max(1, Math.round(viewport.height * 0.85));
    root.scrollTop =
      scrollDirection === "down"
        ? Math.min(maxRootScroll, previousRootScroll + rootDistance)
        : Math.max(0, previousRootScroll - rootDistance);
    return {
      name: "page",
      moved: root.scrollTop !== previousRootScroll,
      position: root.scrollTop,
    };
  }, direction);

  await waitForVisualStability(activePage);
  const pageResult = await describePage(activePage);
  return [
    `Scroll target: ${scrollTarget.name}${scrollTarget.moved ? `; scroll position: ${scrollTarget.position}` : "; already at the boundary"}`,
    pageResult,
  ].join("\n");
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
    "Open an HTTP(S) URL in the visible browser. After rendered content appears, wait for the viewport to remain visually unchanged before returning the page title, URL, status, visible text, and controls. Later browser actions also wait for visual stability before returning changes.",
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
    "use_control",
    "Act on a currently visible control reference returned by open_url or a previous browser action: click it, fill a text field, or press a keyboard key such as Enter. Wait for the viewport to remain visually unchanged before returning page text and control changes. References stay stable while their controls remain visible.",
    {
      ref: {
        type: "string",
        description: "Control reference returned by open_url or a previous browser action.",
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
    "scroll_page",
    "Scroll the focused or most relevant visible scrollable container (such as a modal or popup) by about 85% of its visible height, then wait for the viewport to remain visually unchanged before returning text and control changes. Falls back to the page when no inner container can scroll. Direction defaults to down; use up to revisit the previous area.",
    {
      direction: {
        type: "string",
        enum: ["up", "down"],
      },
    },
    [],
    scrollPage,
  ),
];
