import { expect, test as base } from "@playwright/test";
import { providerReasonMessages } from "../src/lib/generation-diagnostics";
import { DEMO_EXPERIMENTS } from "../src/lib/demo-data";

const test = base.extend<{ checkBrowser: void; expectedAnalysis502: boolean; expectedRate429: boolean; expectedValidation400: boolean }>({
  expectedAnalysis502: [false, { option: true }],
  expectedRate429: [false, { option: true }],
  expectedValidation400: [false, { option: true }],
  checkBrowser: [async ({ page, expectedAnalysis502, expectedRate429, expectedValidation400 }, use) => {
    const diagnostics: string[] = [];
    const expectedErrors: string[] = [];
    page.on("pageerror", (error) => diagnostics.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" || message.type() === "warning") {
        if (message.location().url.endsWith("/api/generate") && (
          (expectedAnalysis502 && message.text() === "Failed to load resource: the server responded with a status of 502 (Bad Gateway)")
          || (expectedRate429 && message.text() === "Failed to load resource: the server responded with a status of 429 (Too Many Requests)")
          || (expectedValidation400 && message.text() === "Failed to load resource: the server responded with a status of 400 (Bad Request)"))) {
          expectedErrors.push(message.text());
          return;
        }
        diagnostics.push(`${message.location().url}: ${message.text()}`);
      }
    });
    await use();
    expect(diagnostics).toEqual([]);
    expect(expectedErrors).toHaveLength(Number(expectedAnalysis502) + Number(expectedRate429) + Number(expectedValidation400));
    await expect(page.locator("nextjs-portal [data-has-issues='true']")).toHaveCount(0);
  }, { auto: true }],
});

test("uses the same tab and Open Graph title across pages and locales", async ({ page }) => {
  for (const path of ["/", "/simulator", "/compare"]) {
    await page.goto(path);
    for (const toggle of ["Switch to English", "切換至繁體中文"]) {
      await expect(page).toHaveTitle("Rumor Simulator");
      await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", "Rumor Simulator");
      await page.getByRole("button", { name: toggle }).click();
    }
  }
});

test("network shows edge and node samples, localized details, and one terminal list per column", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  const document = await page.goto("/");
  expect(await document?.text()).not.toContain("data-feedly-mini");
  await expect(page).toHaveTitle("Rumor Simulator");
  await page.getByRole("link", { name: "DEMO" }).click();
  await page.getByRole("combobox", { name: "選擇資料" }).selectOption("demo-network");
  const canvas = page.locator(".canvas");
  await expect(canvas.locator(".react-flow")).toHaveCSS("color-scheme", "light");
  await expect(canvas.locator(".react-flow")).toHaveCSS("background-color", "rgb(245, 240, 230)");
  await expect(canvas.locator(".react-flow__background circle")).toHaveCSS("fill", "rgb(213, 203, 189)");
  await expect(canvas.locator(".react-flow__controls-button").first()).toHaveCSS("background-color", "rgb(255, 253, 248)");
  await expect(canvas.locator(".node-card:not(.node-selected) .react-flow__handle").first()).toHaveCSS("background-color", "rgb(255, 253, 248)");
  await expect(canvas.locator(".node-selected")).toHaveCSS("outline-color", "rgb(231, 121, 101)");
  await expect(canvas.locator(".react-flow__edge:not(.rumor-edge-highlighted) .react-flow__edge-path").first()).toHaveCSS("stroke", "rgb(41, 41, 35)");
  await expect(canvas.locator(".react-flow__arrowhead .arrowclosed").first()).toHaveCSS("fill", "rgb(41, 41, 35)");
  const cautious = canvas.locator('.node-card[data-node-role="cautious"]');
  const roleFill = await cautious.evaluate((node) => getComputedStyle(node).backgroundColor);
  await page.getByRole("button", { name: "開始" }).click();
  await expect(canvas.locator(".react-flow__edge.animated .react-flow__edge-path").first()).toHaveCSS("stroke", "rgb(231, 121, 101)");
  await expect(cautious.locator(".status-dot")).toHaveClass("status-dot running");
  await expect(cautious).toHaveCSS("background-color", roleFill);
  await expect(cautious).toHaveCSS("border-top-color", "rgb(231, 121, 101)");
  await expect(cautious).toHaveCSS("outline-style", "dashed");
  await expect(page.getByRole("status")).toContainText("預錄重播完成");
  await expect(cautious.locator(".status-dot")).toHaveClass("status-dot complete");
  await expect(cautious).toHaveCSS("background-color", roleFill);
  await expect(cautious).toHaveCSS("box-shadow", "rgb(40, 113, 79) 4px 4px 0px 0px");
  await expect(page.getByRole("row", { name: /D2/ })).toContainText("3/3 條連線");
  await expect(page.getByRole("row", { name: /D3/ })).toContainText("4/4 條連線");
  await expect(page.getByRole("row", { name: /D3/ })).toContainText("2/2 個節點");
  await expect(page.locator(".react-flow__edge-path[marker-end]").first()).toBeVisible();
  await page.getByRole("button", { name: "Switch to English" }).click();
  await page.locator('.react-flow__node[data-id="agent-5"]').focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Source cosine", { exact: true })).toBeVisible();
  const sourceCosine = DEMO_EXPERIMENTS.find(({ id }) => id === "demo-network")!.nodes
    .find(({ id }) => id === "agent-5")!.sourceSimilarity!.toFixed(3);
  await expect(page.locator(".detail-block").filter({ hasText: "Source cosine" })).toContainText(sourceCosine);
  await page.getByRole("link", { name: "Compare" }).click();
  await page.getByRole("combobox", { name: "Experiment B" }).selectOption("demo-network");
  await expect(page.getByRole("heading", { name: "Original message" })).toHaveCount(2);
  await expect(page.getByRole("heading", { name: /Terminal messages/ })).toHaveCount(2);
  await expect(page.getByRole("heading", { name: /Terminal comparison/ })).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Conditions that differ" })).toContainText("Topology");
  await expect(page.locator(".experiment-column").nth(1)).toContainText(sourceCosine);
});

test("role colors, legend, drag and zoom work across topology and language changes", async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.goto("/simulator");
  const canvas = page.locator(".canvas");
  const cards = canvas.locator(".node-card");
  const agent = canvas.locator('.react-flow__node[data-id="agent-1"]');
  const card = agent.locator(".node-card");
  const source = canvas.locator('.node-card[data-node-role="source"]');
  await expect(source).toHaveCSS("background-color", "rgb(242, 203, 114)");
  await page.getByRole("combobox", { name: "個別角色" }).selectOption("exaggerating");
  await expect(card).toHaveCSS("background-color", "rgb(248, 216, 208)");
  const legend = canvas.locator("details");
  await expect(legend).not.toHaveAttribute("open", "");
  await legend.locator("summary").click();
  await expect(legend.getByRole("listitem")).toHaveCount(9);
  await expect(legend.getByText("誇大", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Switch to English" }).click();
  await expect(legend.getByText("Exaggerating", { exact: true })).toBeVisible();
  await expect(card.getByText("Exaggerating", { exact: true })).toBeVisible();
  await expect(card).toHaveCSS("background-color", "rgb(248, 216, 208)");
  await legend.locator("summary").click();

  await page.getByRole("combobox", { name: "Individual role" }).selectOption("custom");
  await expect(card).toHaveAttribute("data-node-role", "custom");
  await page.getByRole("button", { name: "Random", exact: true }).click();
  await expect(canvas.locator('.node-card[data-node-role="custom"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Uniform", exact: true }).click();
  const structure = page.getByRole("combobox", { name: "Structure" });
  for (const [topology, agents, edges] of [["chain", 4, 4], ["broadcast", 4, 4], ["tree", 6, 6], ["network", 6, 9]] as const) {
    await structure.selectOption(topology);
    await expect(cards).toHaveCount(agents + 1);
    await expect(canvas.locator('.node-card[data-node-role="neutral"]')).toHaveCount(agents);
    await expect(canvas.locator(".react-flow__edge-path[marker-end]")).toHaveCount(edges);
    await expect(source).toHaveCSS("background-color", "rgb(242, 203, 114)");
    await expect(card).toHaveCSS("background-color", "rgb(255, 253, 248)");
  }
  await structure.selectOption("chain");
  const secondAgent = canvas.locator('.react-flow__node[data-id="agent-2"]');
  await secondAgent.click();
  await expect(secondAgent.locator(".node-selected")).toBeVisible();
  const beforeDrag = await secondAgent.evaluate((node) => getComputedStyle(node).transform);
  const box = await secondAgent.boundingBox();
  if (!box) throw new Error("Selected node has no drag target.");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 28, y + 37, { steps: 8 });
  await page.mouse.up();
  await expect(secondAgent).not.toHaveCSS("transform", beforeDrag);
  const viewport = canvas.locator(".react-flow__viewport");
  const beforeZoom = await viewport.evaluate((node) => getComputedStyle(node).transform);
  await canvas.getByRole("button", { name: "Zoom in" }).click();
  await expect(viewport).not.toHaveCSS("transform", beforeZoom);
});

test("initial fit keeps all nodes inside the canvas at narrow widths and on topology changes", async ({ page }) => {
  const fits = () => page.locator(".canvas").evaluate((element) => {
    const box = element.getBoundingClientRect();
    const nodes = [...element.querySelectorAll(".node-card")];
    return nodes.length > 1 && nodes.every((node) => {
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.left >= box.left + 5 && rect.right <= box.right - 5
        && rect.top >= box.top + 40 && rect.bottom <= box.bottom - 12;
    });
  });
  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/simulator");
    await expect.poll(fits).toBe(true);
    await page.getByRole("slider").press("End");
    await expect(page.locator(".node-card")).toHaveCount(13);
    await expect.poll(fits).toBe(true);
    const structure = page.getByRole("combobox", { name: "結構" });
    for (const topology of ["broadcast", "tree", "network"]) {
      await structure.selectOption(topology);
      await expect.poll(fits).toBe(true);
    }
  }
});

test("evidence cards identify fact summaries and the two evidence sources", async ({ page }) => {
  await page.goto("/simulator?mode=demo");
  await page.getByRole("combobox", { name: "選擇資料" }).selectOption("demo-exaggerating-chain");
  await expect(page.locator(".evidence-card").filter({ hasText: "原始事實" }).first()).toContainText("轉述證據");
  await expect(page.locator(".evidence-card").filter({ hasText: "原文證據" }).first()).toContainText("轉述證據");
  await page.getByRole("button", { name: "Switch to English" }).click();
  await expect(page.locator(".evidence-card").filter({ hasText: "Original-text evidence" }).first()).toContainText("Retelling evidence");
});

base("a pre-hydration DOM injection reproduces the logged issue signature", async ({ page }) => {
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (!document.body) return;
      document.body.setAttribute("data-feedly-mini", "yes");
      observer.disconnect();
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  const hydrationWarning = page.waitForEvent("console", {
    predicate: (event) => event.type() === "error" && event.text().includes("hydrated") && event.text().includes("data-feedly-mini"),
  });
  await page.goto("/");
  await hydrationWarning;
  await expect(page.locator("body")).toHaveAttribute("data-feedly-mini", "yes");
});

test.describe("Live analysis retry", () => {
test.use({ expectedAnalysis502: true });
test("mock Live runs stay in memory, compare distinct settings, and handle zero distortion", async ({ page }) => {
  const fixture = DEMO_EXPERIMENTS[0];
  let retells = 0;
  let extractions = 0;
  let analyses = 0;
  let recoveredNode: string | undefined;
  const schemaRetryPayloads: unknown[] = [];
  let tree = false;
  let treeFirstWave = 0;
  let holdFacts = false;
  let releaseFacts = () => {};
  const waitForNavigation = new Promise<void>((resolve) => { releaseFacts = resolve; });
  await page.route("**/api/generate", async (route) => {
    const request = route.request().postDataJSON();
    if (request.action === "retell") retells++;
    if (request.action === "facts") extractions++;
    if (request.action === "analyze") analyses++;
    if (request.action === "analyze" && analyses === 5) {
      recoveredNode = request.node.id;
    }
    if (request.action === "analyze" && (analyses === 6 || analyses === 10)) {
      const { provider, model, temperature, source, facts, node } = request;
      schemaRetryPayloads.push({ provider, model, temperature, source, facts, node });
    }
    if (request.action === "analyze" && analyses === 6) {
      await route.fulfill({ status: 502, json: {
        error: "The provider rejected the structured analysis response.",
        diagnostic: { stage: "analyze", provider: "groq", code: "provider_schema_rejected", providerStatus: 400,
          providerCode: "json_validate_failed", requestId: "req_mock_retry", attempt: 2 },
      } });
      return;
    }
    if (request.action === "facts" && holdFacts) await waitForNavigation;
    const fragmentRetell = request.action === "retell" && tree && request.received[0].parentId === "source" && ++treeFirstWave === 2;
    const responses: Record<string, unknown> = {
      validate: { ok: request.apiKey === "test-byok-key" },
      retell: { text: fragmentRetell ? "因" : `The registration stays valid. (${retells})` },
      facts: { facts: [{ id: "f1", text: "Registration remains valid." }] },
      analyze: { analysis: {
        nodeId: request.node?.id,
        facts: [{ id: "f1", status: "retained", evidence: tree || analyses === 2 ? "Invalid quote." : "The registration stays valid.", reason: "Same meaning." }],
        distortions: [], retentionRate: 1,
      } },
    };
    await route.fulfill({ json: responses[request.action] });
  });
  await page.route("https://huggingface.co/**", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: "{",
  }));
  await page.goto("/simulator");
  await page.getByRole("button", { name: "Switch to English" }).click();
  await page.getByRole("combobox", { name: "Structure" }).selectOption("network");
  await expect(page.getByText(/Fixed at 6 agents/)).toBeVisible();
  await page.getByRole("combobox", { name: "Structure" }).selectOption("chain");
  await page.getByRole("combobox", { name: "Individual role" }).selectOption("cautious");
  const cautious = page.locator('.node-card[data-node-role="cautious"]');
  const fill = await cautious.evaluate((node) => getComputedStyle(node).backgroundColor);
  await page.getByRole("button", { name: "Set key" }).click();
  await page.getByLabel("API Key", { exact: true }).fill("test-bad-key");
  await page.getByRole("button", { name: "Validate", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
  await page.getByLabel("API Key", { exact: true }).fill("test-byok-key");
  await page.getByRole("button", { name: "Validate", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Validated and held in memory.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Key in memory" })).toBeVisible();
  await page.getByRole("textbox", { name: "Source message" }).fill("Registration remains valid.");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Node analysis failed." })).toContainText("analyze/invalid_evidence");
  await expect(page.getByLabel("Distortion counts by type")).toHaveCount(0);
  await expect(page.getByText("Validated nodes only (3/4).")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Analysis failed. Retellings preserved." })).toBeVisible();
  await expect(cautious.locator(".status-dot")).toHaveClass("status-dot complete");
  await expect(cautious).toHaveCSS("background-color", fill);
  await expect(page.getByRole("button", { name: "Retry analysis" })).toBeVisible();
  await page.getByRole("button", { name: "Retry analysis" }).click();
  await expect(page.getByText("No distortions detected in 4 analyzed nodes.")).toBeVisible({ timeout: 20_000 });
  const zeroCounts = page.getByLabel("Distortion counts by type");
  await expect(zeroCounts.locator("dt")).toHaveText(["Omission", "Addition", "Exaggeration", "Alteration"]);
  await expect(zeroCounts.locator("dd")).toHaveText(["0", "0", "0", "0"]);
  await expect(page.getByText("Complete and saved for this session")).toBeVisible();
  expect([retells, extractions, analyses]).toEqual([4, 1, 5]);
  expect(recoveredNode).toBe("agent-2");
  await expect(page.getByText("The semantic similarity model is unavailable.", { exact: false })).toBeVisible();
  await page.getByRole("textbox", { name: "Source message" }).fill("Original registration remains valid.");
  await page.getByRole("button", { name: "Run again" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Analysis failed. Retellings preserved." })).toBeVisible();
  const diagnostics = page.getByRole("alert").filter({ hasText: "Node analysis failed." });
  await expect(diagnostics).toContainText("analyze/provider_schema_rejected");
  await expect(diagnostics).toContainText("HTTP 400");
  await expect(diagnostics).toContainText("json_validate_failed");
  await expect(diagnostics).toContainText("req_mock_retry");
  await expect(page.getByText("Validated nodes only (3/4).")).toBeVisible();
  await page.getByRole("button", { name: "Retry analysis" }).click();
  await expect(page.getByText("Complete and saved for this session")).toBeVisible();
  await expect(diagnostics).toHaveCount(0);
  expect([retells, extractions, analyses]).toEqual([8, 2, 10]);
  expect(schemaRetryPayloads).toHaveLength(2);
  expect(schemaRetryPayloads[1]).toEqual(schemaRetryPayloads[0]);
  expect(schemaRetryPayloads[1]).toMatchObject({ node: { id: "agent-1" } });
  await page.getByRole("combobox", { name: "Structure" }).selectOption("tree");
  await page.getByRole("button", { name: "Uniform", exact: true }).click();
  await page.getByRole("textbox", { name: "Source message" }).fill("The tree source.");
  tree = true;
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Analysis failed. Retellings preserved." })).toBeVisible();
  await expect(page.getByText("3/6", { exact: true })).toBeVisible();
  await expect(page.getByText(/Agent 2 · Failed · The model returned an incomplete retelling fragment/)).toBeVisible();
  await expect(page.getByText(/Agent 5 · Blocked/)).toBeVisible();
  const failed = page.locator('.node-card[data-node-status="failed"]');
  await expect(failed).toHaveCSS("border-top-color", "rgb(179, 51, 37)");
  await expect(failed).toHaveAttribute("title", "The model returned an incomplete retelling fragment.");
  await expect(page.locator('.node-card[data-node-status="blocked"] .status-dot').first())
    .toHaveCSS("background-color", "rgb(144, 142, 136)");
  await page.getByRole("button", { name: "DEMO", exact: true }).click();
  await page.getByRole("button", { name: "LIVE", exact: true }).click();
  await page.getByRole("link", { name: "Compare" }).click();
  const a = page.getByRole("combobox", { name: "Experiment A" });
  const b = page.getByRole("combobox", { name: "Experiment B" });
  await expect(a).toHaveValue("live-3");
  await expect(b).toHaveValue("live-2");
  await expect(a.locator("option").filter({ hasText: /Live #/ })).toHaveCount(3);
  await expect(a.locator("option").filter({ hasText: /Live #3 .*Tree .*6 agents .*Neutral .*Partially complete .*Analysis failed/ })).toHaveCount(1);
  await expect(a.locator("option").filter({ hasText: /Live #2 .*Chain .*4 agents .*Cautious/ })).toHaveCount(1);
  await expect(a.locator("option").filter({ hasText: /Live #1/ })).toHaveCount(1);
  await expect(page.getByText("The tree source.", { exact: true })).toBeVisible();
  await expect(page.getByText("Original registration remains valid.", { exact: true })).toBeVisible();
  await a.selectOption("live-1");
  await expect(page.getByRole("paragraph").filter({ hasText: /^Registration remains valid\.$/ })).toBeVisible();
  await a.selectOption("live-2");
  await expect(b).not.toHaveValue("live-2");
  await a.selectOption("live-1");
  await expect(page.getByRole("status").filter({ hasText: "Conditions that differ" })).toContainText("Original message");
  await b.selectOption(fixture.id);
  await expect(page.getByRole("status").filter({ hasText: "Conditions that differ" })).toContainText("Provider / model");

  // Navigation while analysis is still pending must preserve the fourth snapshot.
  await page.getByRole("link", { name: "Simulator", exact: true }).click();
  await page.getByRole("textbox", { name: "Source message" }).fill("Stopped while analyzing.");
  tree = false;
  holdFacts = true;
  try {
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("Extracting source fact units");
    await page.getByRole("link", { name: "Compare" }).click();
    await expect(a).toHaveValue("live-4");
    await expect(a.locator("option").filter({ hasText: /Live #4 .*Analysis stopped/ })).toHaveCount(1);
    await expect(a.locator("option").filter({ hasText: /Live #/ })).toHaveCount(4);
  } finally {
    releaseFacts();
  }
  await page.reload();
  await expect(page.getByRole("combobox", { name: "實驗 A" }).locator("option").filter({ hasText: /Live #/ })).toHaveCount(0);
});
});

test("home hero keeps the Chinese title on one line and presents localized supporting copy", async ({ page }) => {
  await page.goto("/");
  const hero = page.locator(".hero");
  const title = hero.getByRole("heading", { level: 1 });
  await expect(hero.getByText("多代理人 × 生成式 AI", { exact: true })).toBeVisible();
  await expect(hero.locator(".hero-subtitle")).toHaveText("RUMOR SIMULATOR");
  await expect(hero.locator(".hero-intro")).toHaveText("當同一則訊息經過不同角色與傳播路徑，會變成什麼樣子？透過生成式 AI，探索訊息如何被保留、簡化或扭曲。");
  const footer = page.getByRole("contentinfo");
  const disclaimerZh = "這是教育模擬，並非事實查核，也不代表真實人類行為。";
  await expect(footer).toHaveText(disclaimerZh);
  await expect(page.getByText(disclaimerZh, { exact: true })).toHaveCount(1);
  await expect(title).toHaveCSS("color", "rgb(41, 41, 35)");
  await expect(title.locator("span")).toHaveCSS("color", "rgb(231, 121, 101)");
  await expect(title.locator("span")).toHaveCSS("-webkit-text-stroke-width", "2px");
  await expect(title.locator("span")).toHaveCSS("text-shadow", "rgb(242, 203, 114) 4px 4px 0px");
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const bounds = await title.evaluate((heading) => {
      const first = document.createRange();
      first.selectNodeContents(heading.firstChild!);
      const last = document.createRange();
      last.selectNodeContents(heading.querySelector("span")!);
      const ink = first.getBoundingClientRect();
      const coral = last.getBoundingClientRect();
      return { firstTop: ink.top, lastTop: coral.top, left: ink.left, right: coral.right };
    });
    expect(Math.abs(bounds.firstTop - bounds.lastTop)).toBeLessThan(1);
    expect(bounds.left).toBeGreaterThanOrEqual(0);
    expect(bounds.right + 5).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.getByRole("button", { name: "Switch to English" }).click();
  await expect(hero.getByText("MULTI-AGENT × GENERATIVE AI", { exact: true })).toBeVisible();
  await expect(hero.locator(".hero-subtitle")).toHaveCount(0);
  await expect(hero.locator(".hero-intro")).toContainText("different roles and paths");
  const disclaimerEn = "For educational simulation only. The results do not verify facts or represent real human behavior.";
  await expect(footer).toHaveText(disclaimerEn);
  await expect(page.getByText(disclaimerEn, { exact: true })).toHaveCount(1);
  await page.setViewportSize({ width: 320, height: 900 });
  await expect(title).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole("button", { name: "切換至繁體中文" }).click();
  await expect(hero.locator(".hero-subtitle")).toBeVisible();
});

test("navbar links are centered in both languages from mobile to desktop", async ({ page }) => {
  await page.goto("/");
  const banner = page.getByRole("banner");
  const nav = banner.getByRole("navigation");
  for (const width of [320, 375, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const locale of ["zh-Hant", "en"]) {
      const brandLink = banner.getByRole("link", { name: "Rumor Simulator", exact: true });
      await expect(brandLink).toHaveText("Rumor Simulator");
      const headerBox = await banner.boundingBox();
      const navBox = await nav.boundingBox();
      expect(headerBox && navBox).toBeTruthy();
      expect(Math.abs(navBox!.x + navBox!.width / 2 - headerBox!.x - headerBox!.width / 2)).toBeLessThan(1);
      const [brand, localeButton] = await Promise.all([brandLink.boundingBox(), banner.getByRole("button").boundingBox()]);
      expect(brand!.x + brand!.width).toBeLessThanOrEqual(navBox!.x);
      expect(localeButton!.x).toBeGreaterThanOrEqual(navBox!.x + navBox!.width);
      await banner.getByRole("button").click();
      await expect(page.locator("html")).toHaveAttribute("lang", locale === "zh-Hant" ? "en" : "zh-Hant");
    }
  }
});

test.describe("Provider cooldown", () => {
  test.use({ expectedRate429: true });
  test("cancels a retelling cooldown and resumes without replaying completed nodes", async ({ page }) => {
    let retell = 0;
    let extraction = 0;
    let analyzed = 0;
    const message = "報名資格保留。";
    await page.route("https://huggingface.co/**", (route) => route.fulfill({
      status: 200, contentType: "application/json", body: "{",
    }));
    await page.route("**/api/generate", async (route) => {
      const request = route.request().postDataJSON();
      if (request.action === "retell" && ++retell === 2) {
        return route.fulfill({ status: 429, headers: { "Retry-After": "8" }, json: {
          diagnostic: { provider: "groq", stage: "retell", code: "rate_limited", providerStatus: 429 },
        } });
      }
      if (request.action === "facts") extraction++;
      if (request.action === "analyze") analyzed++;
      const data = request.action === "validate" ? { ok: true } : request.action === "retell" ? { text: message }
        : request.action === "facts" ? { facts: [{ id: "f1", text: message }] }
          : { analysis: { nodeId: request.node.id, facts: [{ id: "f1", status: "retained", evidence: message, reason: "相同意思。" }], distortions: [] } };
      await route.fulfill({ json: data, headers: request.action === "analyze" ? { "X-Rumor-Trace": JSON.stringify({
        usage: { inputTokens: 80, outputTokens: 43, reasoningTokens: 18, cachedTokens: 0 },
        limits: [{ kind: "tokens", remaining: 9000, resetInMs: 1200 }],
      }) } : undefined });
    });
    await page.goto("/simulator");
    await page.getByRole("button", { name: "Switch to English" }).click();
    await page.getByRole("button", { name: "Set key" }).click();
    await page.getByLabel("API Key", { exact: true }).fill("test-byok-key");
    await page.getByRole("button", { name: "Validate", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("textbox", { name: "Source message" }).fill(message);
    await page.clock.install();
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: /Retelling rate limited. Resuming in [1-8]s/ })).toBeVisible();
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    const resume = page.getByRole("button", { name: "Resume propagation" });
    await expect(resume).toBeDisabled();
    expect(retell).toBe(2);
    await page.clock.fastForward(9000);
    await expect(resume).toBeEnabled();
    expect(retell).toBe(2);
    await resume.click();
    await expect(page.getByText("Complete and saved for this session")).toBeVisible({ timeout: 20_000 });
    expect(retell).toBe(5);
    expect(extraction).toBe(1);
    expect(analyzed).toBe(1);
    await page.getByText("API request diagnostics", { exact: true }).click();
    const summary = await page.getByRole("textbox", { name: "Diagnostic summary" }).inputValue();
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByRole("button", { name: "Copy diagnostic summary" }).click();
    await expect(page.getByRole("status").filter({ hasText: /^Copied$/ })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(summary);
    expect(summary).not.toContain("test-byok-key");
    expect(summary).not.toContain(message);
    const events = JSON.parse(summary).events;
    expect(events.filter((event: { event: string }) => event.event === "reused")).toHaveLength(3);
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ event: "cancelled" }),
      expect.objectContaining({ event: "response", stage: "retell", status: 429, retryAfterSeconds: 8 }),
      expect.objectContaining({ stage: "analyze", providerReported: expect.objectContaining({ usage: expect.objectContaining({ reasoningTokens: 18 }) }) }),
    ]));
    await page.getByRole("link", { name: "Compare" }).click();
    await expect(page.getByRole("combobox", { name: "Experiment A" }).locator("option").filter({ hasText: /Live #/ })).toHaveCount(1);
  });
});

test("shares the first verified Live fact basis across settings, and warns when the basis differs", async ({ page }) => {
  const source = "Registration remains valid.";
  const extractionRequests: string[] = [];
  await page.route("https://huggingface.co/**", (route) => route.fulfill({ contentType: "application/json", body: "{" }));
  await page.route("**/api/generate", (route) => {
    const request = route.request().postDataJSON();
    if (request.action === "facts") extractionRequests.push(request.source);
    const data = request.action === "validate" ? { ok: true } : request.action === "retell" ? { text: source }
      : request.action === "facts" ? { facts: [{ id: "f1", text: source }] }
        : { analysis: { nodeId: request.node.id, facts: [{ id: "f1", status: "retained", evidence: source, reason: "Same claim." }], distortions: [] } };
    return route.fulfill({ json: data });
  });
  await page.goto("/simulator");
  await page.getByRole("button", { name: "Switch to English" }).click();
  const validate = async () => {
    await page.getByRole("button", { name: "Set key" }).click();
    await page.getByLabel("API Key", { exact: true }).fill("test-byok-key");
    await page.getByRole("button", { name: "Validate", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };
  const run = async (text: string, button: string) => {
    await page.getByRole("textbox", { name: "Source message" }).fill(text);
    await page.getByRole("button", { name: button, exact: true }).click();
    await expect(page.getByText("Complete and saved for this session")).toBeVisible();
  };
  await validate();
  await run(source, "Start");
  await page.getByRole("link", { name: "Compare" }).click();
  await page.getByRole("link", { name: "Simulator", exact: true }).click();
  await page.locator('select:has(option[value="gemini"])').selectOption("gemini");
  await page.getByRole("combobox", { name: "Structure" }).selectOption("broadcast");
  await page.getByRole("combobox", { name: "Individual role" }).selectOption("cautious");
  await validate();
  await run(source, "Start");
  expect(extractionRequests).toEqual([source]);
  await page.getByRole("link", { name: "Compare" }).click();
  const columns = page.locator(".experiment-column");
  for (const column of await columns.all()) {
    await expect(column.getByRole("row").filter({ hasText: "Fact basis" })).toHaveText("Fact basisLive #1");
    await expect(column.getByRole("row").filter({ hasText: "Fact extraction model" })).toContainText("groq · openai/gpt-oss-20b");
    await expect(column.getByRole("row").filter({ hasText: "Retention denominator" })).toHaveText("Retention denominator1");
  }
  await expect(page.getByText(/The fact bases differ/)).toHaveCount(0);
  await page.getByRole("combobox", { name: "Experiment B" }).selectOption(DEMO_EXPERIMENTS[0].id);
  await expect(page.getByText(/The fact bases differ/)).toBeVisible();
  await expect(columns.nth(1).getByRole("row").filter({ hasText: "Retention denominator" })).toHaveText("Retention denominator7");
  await page.getByRole("link", { name: "Simulator", exact: true }).click();
  await run("Registration remains valid!", "Start");
  expect(extractionRequests).toEqual([source, "Registration remains valid!"]);
});

test.describe("Provider key validation", () => {
  test.use({ expectedValidation400: true });
  test("shows a safe localized validation error and records the corrected OpenAI estimate", async ({ page }) => {
    await page.route("**/api/generate", async (route) => {
      const { action, provider } = route.request().postDataJSON();
      expect(action).toBe("validate");
      if (provider === "anthropic") {
        return route.fulfill({ status: 400, json: { error: providerReasonMessages.workspace_header, diagnostic: {
          stage: "validate", provider, code: "provider_error", providerReason: "workspace_header", providerStatus: 400,
        } } });
      }
      expect(provider).toBe("openai");
      return route.fulfill({ json: { ok: true } });
    });

    await page.goto("/simulator");
    const providers = page.locator('select:has(option[value="anthropic"])');
    await providers.selectOption("anthropic");
    await page.getByRole("button", { name: "設定金鑰" }).click();
    await page.getByLabel("API 金鑰", { exact: true }).fill("test-byok-key");
    await page.getByRole("button", { name: "驗證", exact: true }).click();
    const modal = page.getByRole("dialog");
    await expect(modal.getByRole("alert")).toContainText("限定單一工作區的金鑰");
    await modal.getByRole("button", { name: "關閉" }).click();
    await page.getByText("API 請求診斷", { exact: true }).click();
    await expect(page.getByRole("textbox", { name: "診斷摘要" })).toHaveValue(/"providerReason": "workspace_header"/);

    await providers.selectOption("openai");
    await page.getByRole("button", { name: "設定金鑰" }).click();
    await page.getByLabel("API 金鑰", { exact: true }).fill("test-byok-key");
    await page.getByRole("button", { name: "驗證", exact: true }).click();
    await expect(modal).toHaveCount(0);
    await expect(page.getByRole("button", { name: "金鑰已存於記憶體" })).toBeVisible();
    await page.getByText("API 請求診斷", { exact: true }).click();
    await expect(page.getByRole("textbox", { name: "診斷摘要" })).toHaveValue(/"outputAllowance": 16/);
  });
});
