import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const screenshotPreviewPath = join(tmpdir(), "websearcher-page.png");
let browser;
let page;
let controlReferences = new Map();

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

const describePage = async (activePage) => {
  const [title, url] = await Promise.all([
    activePage.title(),
    Promise.resolve(activePage.url()),
  ]);
  return `Title: ${title || "(untitled)"}\nURL: ${url}`;
};

const buildPageSnapshot = async (activePage) => {
  const controls = await activePage
    .locator(
      'input:not([type="hidden"]), textarea, select, button, a[href], [role="button"], [role="link"], [role="searchbox"], [contenteditable="true"]',
    )
    .evaluateAll((nodes) =>
      nodes
        .map((element) => {
          const style = window.getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return { element, style, rect };
        })
        .filter(({ style, rect }) =>
          style.visibility !== "hidden" &&
          style.display !== "none" &&
          rect.width > 0 &&
          rect.height > 0 &&
          rect.right > 0 &&
          rect.bottom > 0 &&
          rect.left < window.innerWidth &&
          rect.top < window.innerHeight,
        )
        .map(({ element }, index) => {
          const ref = `c${index + 1}`;
          element.setAttribute("data-websearcher-control-ref", ref);
          const rect = element.getBoundingClientRect();
          const left = Math.max(0, rect.left);
          const top = Math.max(0, rect.top);
          return {
            ref,
            rect: {
              left,
              top,
              width: Math.min(rect.width, window.innerWidth - left),
              height: Math.min(rect.height, window.innerHeight - top),
            },
          };
        }),
    );

  await activePage.evaluate((markedControls) => {
    document
      .querySelectorAll('[data-websearcher-overlay="true"]')
      .forEach((element) => element.remove());

    for (const control of markedControls) {
      const box = document.createElement("div");
      box.dataset.websearcherOverlay = "true";
      Object.assign(box.style, {
        position: "fixed",
        left: `${control.rect.left}px`,
        top: `${control.rect.top}px`,
        width: `${Math.max(1, control.rect.width)}px`,
        height: `${Math.max(1, control.rect.height)}px`,
        border: "2px solid #ff2d55",
        borderRadius: "3px",
        boxSizing: "border-box",
        pointerEvents: "none",
        zIndex: "2147483646",
      });

      const badge = document.createElement("div");
      badge.textContent = control.ref;
      Object.assign(badge.style, {
        position: "absolute",
        left: "-2px",
        top: control.rect.top < 21 ? "4px" : "-21px",
        minWidth: "24px",
        height: "20px",
        padding: "0 5px",
        background: "#ff2d55",
        color: "#ffffff",
        border: "1px solid #ffffff",
        borderRadius: "4px",
        font: "700 12px/18px sans-serif",
        textAlign: "center",
        boxSizing: "border-box",
      });
      box.appendChild(badge);
      document.body.appendChild(box);
    }
  }, controls);

  try {
    const screenshot = await activePage.screenshot({
      type: "png",
      animations: "disabled",
    });
    await writeFile(screenshotPreviewPath, screenshot);
    controlReferences = new Set(controls.map(({ ref }) => ref));

    return {
      type: "image",
      fileName: screenshotPreviewPath,
      mediaType: "image/png",
      data: screenshot.toString("base64"),
      description: `${await describePage(activePage)}\nScreenshot attached to the model and saved locally at: ${screenshotPreviewPath}`,
    };
  } finally {
    await activePage.evaluate(() => {
      document
        .querySelectorAll('[data-websearcher-overlay="true"]')
        .forEach((element) => element.remove());
    });
  }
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
  const snapshot = await buildPageSnapshot(activePage);
  if (response) {
    snapshot.description = `HTTP status: ${response.status()}\n${snapshot.description}`;
  }
  return snapshot;
};

const readPage = async () => buildPageSnapshot(requireOpenPage());

const inspectControls = async () => buildPageSnapshot(requireOpenPage());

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
  if ((await locator.count()) !== 1) {
    controlReferences.delete(reference);
    throw new Error(
      `Control "${reference}" is no longer available. Call inspect_controls again.`,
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
  return await buildPageSnapshot(activePage);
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
  return await buildPageSnapshot(activePage);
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
    "Open an HTTP(S) URL in the visible browser and return an annotated screenshot with IDs over actionable controls.",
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
    "Refresh and return an annotated screenshot of the currently visible browser viewport.",
    {},
    [],
    readPage,
  ),
  makeTool(
    "inspect_controls",
    "Refresh the annotated viewport screenshot and current ID-to-control mapping. Call again after using a control or when the page changes.",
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
    "scroll_page",
    "Scroll the current page up or down by a number of pixels, then return the visible page text.",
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
