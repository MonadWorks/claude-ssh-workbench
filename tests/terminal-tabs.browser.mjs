// Requires a built workbench, Chrome and Playwright. All SSH traffic uses a local test fixture.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { chromium } from "playwright-core";

test("switching between open terminals preserves the screen, draft and SSH process", { timeout: 60000 }, async (t) => {
  const stateDir = await mkdtemp(path.join(os.tmpdir(), "workbench-browser-"));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const ids = Array.from({ length: 9 }, (_, i) => "10000000-2000-4000-8000-00000000000" + i);
  const defaultCwd = "C:\\Projects";
  const history = ids.map((id, i) => ({
    id, title: "Topic " + i, cwd: "C:\\Demo\\results\\coverage", size: 100,
    lastUserAt: 100 + i, updatedAt: "2026-01-01T00:00:00Z",
  }));
  await writeFile(path.join(stateDir, "history.json"), JSON.stringify({ host: "fixture", sessions: history }));
  await writeFile(path.join(stateDir, "ssh"), [
    "#!/bin/sh",
    'if [ "$1" = "-tt" ]; then',
    '  echo "$$" >> "$WORKBENCH_STATE_DIR/pids"',
    '  i=0; while [ "$i" -lt 120 ]; do echo "history $i"; i=$((i+1)); done',
    '  echo "ready"; exec cat',
    "fi",
    "cat >/dev/null",
    "echo '" + JSON.stringify({ bindings: [], sessions: [], unchanged: ids, entries: [], path: "demo" }) + "'",
  ].join("\n"), { mode: 0o755 });
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const base = "http://127.0.0.1:" + port;
  const service = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], {
    env: { ...process.env, PORT: String(port), SSH_HOST: "fixture", REMOTE_WORKSPACE: defaultCwd, WORKBENCH_STATE_DIR: stateDir,
      PATH: stateDir + path.delimiter + process.env.PATH },
    stdio: ["ignore", "ignore", "inherit"],
  });
  let browser;
  t.after(async () => {
    await browser?.close();
    if (service.exitCode === null && service.signalCode === null) {
      const exited = once(service, "exit");
      service.kill();
      await exited;
    }
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(base + "/api/bootstrap").then((r) => r.ok, () => false)) break;
    await delay(50);
  }
  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  const sockets = [], echoes = [], errors = [], repairFrames = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("websocket", (ws) => {
    const url = new URL(ws.url());
    if (url.pathname !== "/terminal") return;
    sockets.push(url.searchParams.get("id"));
    ws.on("framereceived", ({ payload }) => {
      const frame = JSON.parse(payload);
      if (frame.type === "data") echoes.push([url.searchParams.get("id"), frame.data]);
      if (frame.type === "resize") repairFrames.push(frame.cols);
    });
  });
  await page.goto(base);
  const row = (i) => page.locator("button.session-row").filter({ has: page.getByText(history[i].title, { exact: true }) });
  const close = (i) => page.getByRole("button", { name: "Close terminal · " + history[i].title, exact: true }).click();
  const count = (n) => page.locator(".pod").filter({ hasText: "SSH connections" }).getByText(n + "/8", { exact: true }).waitFor();
  const active = page.getByRole("region", { name: "Claude Code terminal" });
  await row(0).click(); await count(1);
  await active.locator(".crawl").waitFor({ state: "detached" });
  const textarea = await active.locator("textarea").elementHandle();
  await page.keyboard.insertText("draft-A");
  repairFrames.length = 0;
  await page.getByRole("button", { name: "Redraw", exact: true }).click();
  const roundTrip = () => repairFrames.some((cols, i) => repairFrames.slice(i + 1).includes(cols + 1));
  for (let i = 0; i < 100 && !roundTrip(); i++) await delay(30);
  assert.ok(roundTrip(), "Redraw must send distinct PTY sizes and restore the requested width");
  const slider = active.locator(".scrollbar.vertical .slider");
  const scrollPosition = () => slider.evaluate((el) => parseInt(el.style.top));
  const bottom = await scrollPosition();
  await page.keyboard.press("Shift+PageUp");
  await page.waitForFunction((bottom) => parseInt(document.querySelector(
    '.terminal-panel[aria-hidden="false"] .scrollbar.vertical .slider').style.top) < bottom, bottom);
  const scrolled = await scrollPosition();
  await row(1).click(); await count(2);
  await active.locator(".crawl").waitFor({ state: "detached" });
  for (const i of [0, 1, 0]) await row(i).click();
  assert.ok(await textarea.evaluate((node) => node.isConnected && node === document.activeElement));
  assert.equal(await active.locator(".crawl").count(), 0);
  assert.equal(await scrollPosition(), scrolled);
  assert.deepEqual(sockets, ids.slice(0, 2));
  assert.equal((await readFile(path.join(stateDir, "pids"), "utf8")).trim().split("\n").length, 2);
  await page.keyboard.insertText("-still-here");
  await page.keyboard.press("Enter");
  for (let i = 0; i < 50 && !echoes.some(([, data]) => data.includes("draft-A-still-here")); i++) await delay(20);
  assert.ok(echoes.some(([id, data]) => id === ids[0] && data.includes("draft-A-still-here")));

  // Returning to A while a cold lookup is pending cancels its foreground intent.
  let hold;
  const lookup = new Promise((resolve) => { hold = resolve; });
  await page.route("**/api/sessions", (route) => hold(route), { times: 1 });
  await row(2).click();
  const held = await lookup;
  await active.getByText("Opening Topic 2…").waitFor();
  await row(0).click(); await held.continue(); await count(2);
  assert.ok(await textarea.evaluate((node) => node === document.activeElement));
  const peer = await browser.newPage({ reducedMotion: "reduce" });
  await peer.goto(base);
  await peer.locator("button.session-row").filter({ has: peer.getByText("Topic 1", { exact: true }) }).click();
  await peer.locator(".xterm textarea").waitFor({ state: "attached" });
  await peer.locator(".terminal-panel .crawl").waitFor({ state: "detached" });
  await close(1); await count(2);
  await peer.close(); await count(1);
  assert.ok(await textarea.evaluate((node) => node.isConnected));
  await row(1).click(); await count(2);
  for (let i = 2; i < 8; i++) { await row(i).click(); await count(i + 1); }
  await row(8).click(); await active.getByText(/All 8 SSH connections are in use/).waitFor();
  assert.equal(await page.locator(".open-terminal").count(), 8);
  await close(2); await count(7);
  await active.getByRole("button", { name: "Reconnect" }).click(); await count(8);
  await close(8); await count(7);
  assert.equal(await page.locator(".vb-title").innerText(), history[7].title);

  // A resumed session's working directory may have changed after launch.
  const project = page.getByLabel("Project directory", { exact: true });
  const create = page.getByRole("button", { name: "New session", exact: true });
  const launch = async (expected) => {
    const response = page.waitForResponse((res) => res.url() === base + "/api/sessions");
    await create.click();
    assert.equal((await (await response).json()).cwd, expected);
    await count(8);
    assert.equal(await page.locator(".vb-path").innerText(), expected);
    await page.getByRole("button", { name: "Disconnect", exact: true }).click();
    await count(7);
  };
  assert.equal(await page.locator(".vb-path").innerText(), history[7].cwd);
  assert.equal(await project.inputValue(), defaultCwd);
  await launch(defaultCwd);
  await project.fill("C:\\Custom");
  await launch("C:\\Custom");
  assert.equal(await project.inputValue(), defaultCwd);
  assert.equal(await page.locator(".vb-path").innerText(), history[7].cwd);
  assert.deepEqual(errors, []);
  await page.close();
  for (let i = 0; i < 50; i++) {
    if ((await (await fetch(base + "/api/bootstrap")).json()).terminalUsage.used === 0) return;
    await delay(20);
  }
  assert.fail("Closing the page must release all its terminal viewers");
});
