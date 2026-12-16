import { chromium } from "playwright";

const maxPageTextLength = 12_000;
const pageStabilityDelayMs = 1_000;
const pageStabilityIntervalMs = 2_000;
const pageStabilityPollIntervalMs = 250;
const pageStabilityTimeoutMs = 5_000;
const clickableControlSelector =
  'button, a[href], select, input[type="button"], input[type="submit"], input[type="reset"], input[type="checkbox"], input[type="radio"], [role="button"], [role="link"]';
const fillableControlSelector =
  'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]), textarea, [role="searchbox"], [contenteditable="true"]';
const interactiveControlSelector = `${clickableControlSelector}, ${fillableControlSelector}`;
let browser;
let page;
let previousPageText;
let previousPageUrl;
let nextControlReference = 0;
let currentControlReferences = new Map();

const isRecord = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const requireString = (value, name) => {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${name} requires a non-empty string.`);
  }
  return value.trim();
};

const clearControlReferences = async () => {
  const references = currentControlReferences;
  currentControlReferences = new Map();
  for (const { element } of references.values()) {
    await element.dispose();
  }
};

const getPage = async () => {
  if (!browser?.isConnected()) {
    currentControlReferences.clear();
    browser = await chromium.launch({ headless: false });
    page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  } else if (!page || page.isClosed()) {
    currentControlReferences.clear();
    page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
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
  const [title, url, viewport, pageText] = await Promise.all([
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
  const controls = await describeControls(activePage);
  const text = addControlReferences(pageText, controls);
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

const addControlReferences = (text, controls) => {
  let cursor = 0;
  const annotations = [];
  const unplacedControls = [];
  for (const { index, text: label, reference } of controls) {
    const labelIndex = text.indexOf(label, cursor);
    if (labelIndex === -1) {
      unplacedControls.push({ index, label, reference });
      continue;
    }
    annotations.push({
      position: labelIndex + label.length,
      index,
      text: ` @${reference}`,
    });
    cursor = labelIndex + label.length;
  }

  for (const control of unplacedControls) {
    const nextControl = annotations.find(
      ({ index }) => index > control.index,
    );
    const previousControl = annotations
      .filter(({ index }) => index < control.index)
      .at(-1);
    annotations.push({
      position:
        nextControl?.position ??
        previousControl?.position ??
        text.length,
      index: control.index,
      text: ` ${control.label} @${control.reference}`,
    });
  }

  annotations.sort(
    (left, right) => left.position - right.position || left.index - right.index,
  );
  const chunks = [];
  for (const annotation of annotations) {
    chunks.push(text.slice(cursor, annotation.position), annotation.text);
    cursor = annotation.position;
  }
  chunks.push(text.slice(cursor));
  return chunks.join("");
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
          resolve();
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
  await clearControlReferences();
  const response = await activePage.goto(parsedUrl.href, {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });
  const renderedPageReady = await waitForRenderedPage(activePage);
  previousPageText = undefined;
  previousPageUrl = undefined;
  await waitForVisualStability(activePage);
  const pageDetails = await describePage(activePage);
  const readinessWarning = renderedPageReady
    ? ""
    : "\nWarning: No rendered page text or visible controls appeared within 10 seconds; the page snapshot may be incomplete.";
  return `${response ? `HTTP status: ${response.status()}\n` : ""}${pageDetails}${readinessWarning}`;
};

const getVisibleControls = async (activePage) => {
  const locator = activePage.locator(interactiveControlSelector);
  const visibleIndexes = await locator.evaluateAll(getViewportVisibleIndexes);
  const controls = await locator.evaluateAll(
    (nodes, indexes) =>
      indexes.map((index) => {
        const element = nodes[index];
        const type = element.getAttribute("type")?.toLowerCase();
        const label =
          Array.from(element.labels || [])
            .map((item) => item.innerText.trim())
            .filter(Boolean)
            .join(" ") ||
          element.getAttribute("aria-label") ||
          element.getAttribute("placeholder") ||
          element.innerText?.trim() ||
          (["button", "submit", "reset"].includes(type)
            ? element.value
            : "") ||
          element.getAttribute("title") ||
          element.getAttribute("name") ||
          "(unlabeled)";
        return {
          index,
          fillable:
            element instanceof HTMLTextAreaElement ||
            element.isContentEditable ||
            element.getAttribute("role") === "searchbox" ||
            (element instanceof HTMLInputElement &&
              ![
                "hidden",
                "button",
                "submit",
                "reset",
                "checkbox",
                "radio",
                "file",
              ].includes(type)),
          text: label.replace(/\s+/g, " ").slice(0, 200),
        };
      }),
    visibleIndexes,
  );
  return controls;
};

const describeControls = async (activePage) => {
  const controls = await getVisibleControls(activePage);
  await clearControlReferences();

  const locator = activePage.locator(interactiveControlSelector);
  const describedControls = [];
  for (const { index, text, fillable } of controls) {
    const reference = (nextControlReference++).toString(36);
    const element = await locator.nth(index).elementHandle();
    if (!element) {
      throw new Error("A visible control disappeared while building the page snapshot.");
    }
    currentControlReferences.set(reference, { element, text, fillable });
    describedControls.push({ index, text, reference });
  }
  return describedControls;
};

const findControl = async (activePage, reference, action) => {
  const control = currentControlReferences.get(reference);
  if (!control) {
    throw new Error(
      `No current control matches reference "@${reference}". Use the latest browser result for a current reference.`,
    );
  }
  if (control.fillable !== (action === "fill")) {
    throw new Error(
      `Control "@${reference}" (${JSON.stringify(control.text)}) is ${control.fillable ? "fillable" : "clickable"}; use ${control.fillable ? "fill_control" : "click_control"} instead.`,
    );
  }
  const index = await control.element.evaluate((element, selector) => {
    if (!element.isConnected) {
      return -1;
    }
    return Array.prototype.indexOf.call(
      document.querySelectorAll(selector),
      element,
    );
  }, interactiveControlSelector);
  const currentControl = (await getVisibleControls(activePage)).find(
    ({ index: currentIndex }) => currentIndex === index,
  );
  if (
    !currentControl ||
    currentControl.text !== control.text ||
    currentControl.fillable !== control.fillable
  ) {
    throw new Error(
      `Control "@${reference}" is no longer available as shown. Use the latest browser result for a current reference.`,
    );
  }
  return control.element;
};

const clickControl = async ({ reference }) => {
  const controlReference = requireString(reference, "click_control");
  if (!/^[a-z0-9]+$/.test(controlReference)) {
    throw new Error("click_control requires a lowercase alphanumeric reference.");
  }
  const activePage = requireOpenPage();
  const element = await findControl(activePage, controlReference, "click");
  await element.click({ timeout: 10_000 });

  await waitForVisualStability(activePage);
  return await describePage(activePage);
};

const fillControl = async ({ reference, value }) => {
  const controlReference = requireString(reference, "fill_control");
  if (!/^[a-z0-9]+$/.test(controlReference)) {
    throw new Error("fill_control requires a lowercase alphanumeric reference.");
  }
  const activePage = requireOpenPage();
  const element = await findControl(activePage, controlReference, "fill");
  if (typeof value !== "string") {
    throw new Error("fill_control requires a string value.");
  }
  await element.fill(value, { timeout: 10_000 });
  await element.press("Enter", { timeout: 10_000 });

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
    "Open an HTTP(S) URL in the visible browser and return the page title, URL, status, visible text, and interactive controls with unique @references.",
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
    "click_control",
    "Click a currently visible control using its @reference from the latest browser result. Returns updated page text and current controls. If the reference is fillable, the tool reports that fill_control should be used instead.",
    {
      reference: {
        type: "string",
        description: "Lowercase alphanumeric reference shown after @ in the latest browser result.",
      },
    },
    ["reference"],
    clickControl,
  ),
  makeTool(
    "fill_control",
    "Fill a currently visible text field using its @reference from the latest browser result, then press Enter. Returns updated page text and current controls. If the reference is clickable, the tool reports that click_control should be used instead.",
    {
      reference: {
        type: "string",
        description: "Lowercase alphanumeric reference shown after @ in the latest browser result.",
      },
      value: {
        type: "string",
        description: "Text to enter in the field.",
      },
    },
    ["reference", "value"],
    fillControl,
  ),
  makeTool(
    "scroll_page",
    "Scroll the focused or most relevant visible scrollable container (such as a modal or popup) by about 85% of its visible height, then return page text changes and current interactive controls with unique @references. Falls back to the page when no inner container can scroll. Direction defaults to down; use up to revisit the previous area.",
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
