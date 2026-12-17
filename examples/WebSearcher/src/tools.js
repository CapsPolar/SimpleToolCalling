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
const controlCandidateSelector = "body *";
let browser;
let page;
let previousPageText;
let previousPageUrl;
let latestControlPage;
let latestControlReferences = new Map();

const isRecord = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const requireString = (value, name) => {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${name} requires a non-empty string.`);
  }
  return value.trim();
};

const installSameTabNavigation = async (activePage) => {
  await activePage.addInitScript(() => {
    window.open = (url) => {
      if (typeof url !== "string" || !url.trim() || url === "about:blank") {
        return null;
      }

      window.location.assign(url);
      return window;
    };

    document.addEventListener(
      "click",
      (event) => {
        if (!(event.target instanceof Element)) {
          return;
        }

        const link = event.target.closest("a[target], area[target]");
        if (link?.hasAttribute("target")) {
          link.setAttribute("target", "_self");
        }

        const base = document.querySelector("base[target]");
        if (base?.hasAttribute("target")) {
          base.setAttribute("target", "_self");
        }

        const submitter = event.target.closest(
          "button[formtarget], input[formtarget]",
        );
        if (submitter?.hasAttribute("formtarget")) {
          submitter.setAttribute("formtarget", "_self");
        }
      },
      true,
    );

    document.addEventListener(
      "submit",
      (event) => {
        const form = event.target;
        if (form instanceof HTMLFormElement && form.hasAttribute("target")) {
          form.setAttribute("target", "_self");
        }
      },
      true,
    );
  });
};

const getPage = async () => {
  if (!browser?.isConnected()) {
    browser = await chromium.launch({
      headless: false,
      args: ["--start-maximized"],
    });
    page = await browser.newPage({ viewport: null });
    await installSameTabNavigation(page);
  } else if (!page || page.isClosed()) {
    page = await browser.newPage({ viewport: null });
    await installSameTabNavigation(page);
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

const getViewportVisibleIndexes = (
  elements,
  includeClippedAncestors = true,
) => {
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

    if (includeClippedAncestors) {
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
    }

    return true;
  };

  return elements.flatMap((element, index) =>
    isVisible(element) ? [index] : [],
  );
};

const describePage = async (activePage) => {
  const [title, url, viewport, controls] = await Promise.all([
    activePage.title(),
    Promise.resolve(activePage.url()),
    activePage.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
      scrollX: Math.round(window.scrollX),
      scrollY: Math.round(window.scrollY),
    })),
    getVisibleControls(activePage),
  ]);
  const text = await activePage.locator("body").evaluate(
    (body, { controls, controlSelector }) => {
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

        return true;
      };

      const controlElements = Array.from(
        document.querySelectorAll(controlSelector),
      );
      const referencesByAnchor = new WeakMap();
      for (const control of controls) {
        const element = controlElements[control.index];
        if (!element) {
          continue;
        }

        const anchors =
          control.fillable && element.labels?.length
            ? Array.from(element.labels)
            : [element];
        for (const anchor of anchors) {
          const references = referencesByAnchor.get(anchor) || [];
          references.push(control);
          referencesByAnchor.set(anchor, references);
        }
      }

      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      const visibleWords = [];
      const renderedReferences = new Set();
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

        let controlReferences;
        for (let anchor = element; anchor; anchor = anchor.parentElement) {
          controlReferences = referencesByAnchor.get(anchor);
          if (controlReferences) {
            break;
          }
        }
        if (controlReferences) {
          for (const control of controlReferences) {
            if (!renderedReferences.has(control.reference)) {
              const kind = control.fillable ? "fillable" : "clickable";
              visibleWords.push(
                `[${kind} ${control.reference}: ${JSON.stringify(control.text)}]`,
              );
              renderedReferences.add(control.reference);
            }
          }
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

      const controlsWithoutVisibleText = controls.filter(
        ({ reference }) => !renderedReferences.has(reference),
      );
      if (controlsWithoutVisibleText.length > 0) {
        visibleWords.push(
          `\n${controlsWithoutVisibleText
            .map(
              ({ reference, fillable, text: label }) =>
                `[${fillable ? "fillable" : "clickable"} ${reference}: ${JSON.stringify(label)}]`,
            )
            .join(" ")}`,
        );
      }

      return visibleWords.join(" ");
    },
    {
      controls: controls.map(({ element, ...control }) => control),
      controlSelector: controlCandidateSelector,
    },
  );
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
  latestControlPage = activePage;
  latestControlReferences = new Map(
    controls.map(({ reference, text: label, fillable, element }) => [
      reference,
      { text: label, fillable, element },
    ]),
  );

  let contentDescription;
  if (isInitialSnapshot) {
    contentDescription = `Page content (initial snapshot):\n${displayedText || "(No visible page text or interactive controls.)"}`;
  } else if (!textDelta.removed && !textDelta.added) {
    contentDescription = "Page content: no changes since the previous result.";
  } else {
    const changes = [];
    if (textDelta.removed) {
      changes.push(`Removed:\n${textDelta.removed}`);
    }
    if (textDelta.added) {
      changes.push(`Added:\n${textDelta.added}`);
    }
    contentDescription = `Page content changes since the previous result:\n${changes.join("\n")}`;
  }

  return [
    `Title: ${title || "(untitled)"}`,
    `URL: ${url}`,
    `Viewport: ${viewport.width}x${viewport.height}; scroll position: ${viewport.scrollX}, ${viewport.scrollY}`,
    "",
    contentDescription,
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
        ) || Array.from(document.querySelectorAll("body *")).some((element) => {
          const style = window.getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return (
            (style.cursor === "pointer" ||
              typeof element.onclick === "function" ||
              element.hasAttribute("tabindex") ||
              [
                "button",
                "link",
                "menuitem",
                "menuitemcheckbox",
                "menuitemradio",
                "option",
                "tab",
                "switch",
                "checkbox",
                "radio",
              ].includes(element.getAttribute("role")) ||
              Array.from(element.attributes).some(({ name }) =>
                name.startsWith("on"),
              )) &&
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
        });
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
  latestControlPage = undefined;
  latestControlReferences.clear();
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
  const locator = activePage.locator(controlCandidateSelector);
  let visibleIndexes = await locator.evaluateAll(getViewportVisibleIndexes);
  if (visibleIndexes.length === 0) {
    visibleIndexes = await locator.evaluateAll(
      getViewportVisibleIndexes,
      false,
    );
  }
  const controls = await locator.evaluateAll(
    (nodes, indexes) => {
      const fillableTypes = new Set([
        "hidden",
        "button",
        "submit",
        "reset",
        "checkbox",
        "radio",
        "file",
      ]);
      const clickableRoles = new Set([
        "button",
        "link",
        "menuitem",
        "menuitemcheckbox",
        "menuitemradio",
        "option",
        "tab",
        "switch",
        "checkbox",
        "radio",
      ]);
      const isFillable = (element) => {
        const type = element.getAttribute("type")?.toLowerCase();
        return (
          element instanceof HTMLTextAreaElement ||
          element.isContentEditable ||
          element.getAttribute("role") === "searchbox" ||
          (element instanceof HTMLInputElement && !fillableTypes.has(type))
        );
      };
      const isClickable = (element) => {
        const role = element.getAttribute("role");
        return (
          element.matches(
            'button, a[href], select, input[type="button"], input[type="submit"], input[type="reset"], input[type="checkbox"], input[type="radio"]',
          ) ||
          clickableRoles.has(role) ||
          element.hasAttribute("tabindex") ||
          typeof element.onclick === "function" ||
          Array.from(element.attributes).some(({ name }) =>
            name.startsWith("on"),
          ) ||
          window.getComputedStyle(element).cursor === "pointer"
        );
      };
      const visibleElements = indexes.map((index) => ({
        index,
        element: nodes[index],
      }));
      const clickableElements = new Set(
        visibleElements
          .filter(({ element }) => isClickable(element))
          .map(({ element }) => element),
      );

      return visibleElements.flatMap(({ index, element }) => {
        const type = element.getAttribute("type")?.toLowerCase();
        const fillable = isFillable(element);
        let clickable = !fillable && clickableElements.has(element);
        for (
          let ancestor = element.parentElement;
          clickable && ancestor && ancestor !== document.body;
          ancestor = ancestor.parentElement
        ) {
          if (clickableElements.has(ancestor)) {
            clickable = false;
          }
        }
        if (!fillable && !clickable) {
          return [];
        }

        const label = [
          Array.from(element.labels || [])
            .map((item) => item.innerText.trim())
            .filter(Boolean)
            .join(" "),
          element.getAttribute("aria-label"),
          element.querySelector("svg[aria-label]")?.getAttribute("aria-label"),
          element
            .getAttribute("aria-labelledby")
            ?.split(/\s+/)
            .map((id) => document.getElementById(id)?.innerText.trim())
            .filter(Boolean)
            .join(" "),
          element.getAttribute("placeholder"),
          element.innerText,
          ["button", "submit", "reset"].includes(type) ? element.value : "",
          element.getAttribute("title"),
          element.querySelector("svg title")?.textContent,
          element.querySelector("img[alt]")?.getAttribute("alt"),
          element.getAttribute("alt"),
          element.getAttribute("name"),
        ]
          .map((candidate) => candidate?.replace(/\s+/g, " ").trim())
          .find(Boolean);

        let context = "";
        if (!label) {
          for (
            let ancestor = element.parentElement, depth = 0;
            ancestor && ancestor !== document.body && depth < 3;
            ancestor = ancestor.parentElement, depth++
          ) {
            const siblings = Array.from(ancestor.children)
              .filter((sibling) => sibling !== element)
              .map((sibling) => sibling.innerText?.replace(/\s+/g, " ").trim())
              .filter((text) => text && text.length <= 80);
            if (siblings.length > 0) {
              context = siblings[0];
              break;
            }
          }
        }
        const isIcon =
          element.matches("svg, img") ||
          element.querySelector("svg, img") !== null;
        const fallbackLabel = [
          fillable
            ? "Unlabeled fillable field"
            : isIcon
              ? "Unlabeled clickable icon"
              : "Unlabeled clickable control",
          context ? `near "${context}"` : "",
        ]
          .filter(Boolean)
          .join(" ");

        return [
          {
            index,
            fillable,
            text: (label || fallbackLabel).slice(0, 200),
          },
        ];
      });
    },
    visibleIndexes,
  );
  const elements = await Promise.all(
    controls.map(({ index }) => locator.nth(index).elementHandle()),
  );
  return controls.map((control, visibleIndex) => {
    const element = elements[visibleIndex];
    if (!element) {
      throw new Error(
        "The page changed while capturing its controls. Use the latest browser result and try again.",
      );
    }

    return {
      ...control,
      reference: `@a${(visibleIndex + 1).toString(36)}`,
      element,
    };
  });
};

const findControl = async (activePage, reference, action) => {
  const controlReference = requireString(reference, `${action}_control`);
  const previousControl = latestControlReferences.get(controlReference);
  if (
    latestControlPage !== activePage ||
    !/^@a[a-z0-9]+$/.test(controlReference) ||
    !previousControl
  ) {
    throw new Error(
      `No current control matches reference "${controlReference}". Use a reference from the latest browser result.`,
    );
  }

  const shouldBeFillable = action === "fill";
  if (previousControl.fillable !== shouldBeFillable) {
    throw new Error(
      `Reference "${controlReference}" is not a ${shouldBeFillable ? "fillable" : "clickable"} control.`,
    );
  }

  return previousControl.element;
};

const clickControl = async ({ reference }) => {
  const activePage = requireOpenPage();
  const element = await findControl(activePage, reference, "click");
  await element.click({ timeout: 10_000 });

  await waitForVisualStability(activePage);
  return await describePage(activePage);
};

const fillControl = async ({ reference, value }) => {
  if (typeof value !== "string") {
    throw new Error("fill_control requires a string value.");
  }
  const activePage = requireOpenPage();
  const element = await findControl(activePage, reference, "fill");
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
    "Open an HTTP(S) URL in the visible browser and return the page title, URL, status, and a single page-content view with inline references for visible interactive controls. Use the site or page URL the user asked to visit; do not construct search-result URLs or invent URLs to perform page actions. Navigate and search by using the controls exposed in the browser results.",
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
    "Click a currently visible clickable control using the exact @ reference from the latest browser result. Copy only the token shown in a [clickable @...] entry (for example, \"@a1\"); never add a label, guess, explanation, or parenthetical text. If the reference is stale or rejected, use the references from the latest result rather than retrying it. Inspect the returned page result before making another control call. Links and scripted navigations that normally open a new tab are redirected into the current tab when possible. Returns the updated page-content view with inline interactive references.",
    {
      reference: {
        type: "string",
        pattern: "^@a[a-z0-9]+$",
        description:
          "Copy only the exact @ reference token from a [clickable @...] entry in the latest browser result, e.g. @a1. Do not append a label or explanation.",
      },
    },
    ["reference"],
    clickControl,
  ),
  makeTool(
    "fill_control",
    "Fill a currently visible text field using the exact @ reference from the latest browser result, then press Enter. Copy only the token shown in a [fillable @...] entry (for example, \"@a1\"); never add a label, guess, explanation, or parenthetical text. Use only a fillable reference, never a clickable one. If the field is not visible yet (for example, behind a search icon), click the relevant [clickable @...] control first, inspect the updated page result, and then fill the newly shown field. If the reference is stale or rejected, use the references from the latest result rather than retrying it. Returns the updated page-content view with inline interactive references.",
    {
      reference: {
        type: "string",
        pattern: "^@a[a-z0-9]+$",
        description:
          "Copy only the exact @ reference token from a [fillable @...] entry in the latest browser result, e.g. @a1. Do not append a label or explanation.",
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
    "Scroll the focused or most relevant visible scrollable container (such as a modal or popup) by about 85% of its visible height, then return the updated page-content view with inline interactive references. Falls back to the page when no inner container can scroll. Direction defaults to down; use up to revisit the previous area.",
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
