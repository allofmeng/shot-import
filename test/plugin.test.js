const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const SHARE_URL = "https://decentespresso.com/shot/11610/1796724372";
const PROFILE = {
  version: "2",
  title: "HyperEx 2.1",
  steps: [{ name: "Wet", pump: "flow", flow: 3, seconds: 30, temperature: 92 }],
};

function sharePage(shot) {
  return `<html><script>var x = 1;</script>\n<script>var SHOT = ${JSON.stringify(shot)};</script>\n<script src="plotly.js"></script></html>`;
}

function loadPlugin({
  pageHtml = sharePage({ id: "s1", workflow: { profile: PROFILE } }),
  pageStatus = 200,
  pageThrows = false,
  workflowStatus = 200,
} = {}) {
  const calls = [];
  const context = vm.createContext({
    async fetch(url, options = {}) {
      calls.push({ url, method: options.method || "GET", body: options.body && JSON.parse(options.body) });
      if (url === SHARE_URL) {
        if (pageThrows) throw new Error("offline");
        return { ok: pageStatus < 300, status: pageStatus, text: async () => pageHtml };
      }
      if (url.endsWith("/profiles")) return { ok: true, status: 201, json: async () => ({ id: "profile:abc" }) };
      if (url.endsWith("/workflow")) return { ok: workflowStatus < 300, status: workflowStatus, json: async () => ({}) };
      return { ok: false, status: 404 };
    },
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "shot-import.reaplugin", "plugin.js"), "utf8");
  vm.runInContext(source, context);
  const plugin = context.createPlugin({ log() {} });
  const post = async (body) => {
    const response = await plugin.handleHttpRequest({ endpoint: "import", method: "POST", body, query: {} });
    return { status: response.status, body: JSON.parse(response.body) };
  };
  return { plugin, calls, post };
}

test("imports the shared profile and loads it when asked", async () => {
  const { calls, post } = loadPlugin();
  const response = await post({ url: `${SHARE_URL}?utm=x`, load: true });

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { title: "HyperEx 2.1", id: "profile:abc", loaded: true, source: SHARE_URL });
  assert.deepEqual(calls.map((c) => `${c.method} ${c.url}`), [
    `GET ${SHARE_URL}`,
    "POST http://localhost:8080/api/v1/profiles",
    "PUT http://localhost:8080/api/v1/workflow",
  ]);
  assert.deepEqual(calls[1].body, { profile: PROFILE });
});

test("only saves to the library when load is off", async () => {
  const { calls, post } = loadPlugin();
  const response = await post({ url: SHARE_URL });

  assert.equal(response.status, 200);
  assert.equal(response.body.loaded, false);
  assert.equal(calls.some((c) => c.url.endsWith("/workflow")), false);
});

test("rejects links that are not decentespresso.com shot pages without fetching", async () => {
  const { calls, post } = loadPlugin();
  for (const url of ["https://evil.example/shot/1/2", "http://decentespresso.com/shot/1/2", "https://decentespresso.com.evil/shot/1/2", ""]) {
    const response = await post({ url });
    assert.equal(response.status, 400, url);
    assert.equal(response.body.code, "invalid_url");
  }
  assert.equal((await post(null)).body.code, "invalid_url");
  assert.equal(calls.length, 0);
});

test("refuses pages without a usable profile and saves nothing", async () => {
  for (const pageHtml of ["<html>no data</html>", sharePage({ workflow: { profile: { title: "Empty", steps: [] } } })]) {
    const { calls, post } = loadPlugin({ pageHtml });
    const response = await post({ url: SHARE_URL });
    assert.equal(response.status, 422);
    assert.equal(response.body.code, "no_profile");
    assert.equal(calls.length, 1);
  }
});

test("reports unshared shots and network failures with stable codes", async () => {
  assert.equal((await loadPlugin({ pageStatus: 404 }).post({ url: SHARE_URL })).body.code, "shot_not_found");
  assert.equal((await loadPlugin({ pageStatus: 500 }).post({ url: SHARE_URL })).body.code, "upstream_error");
  assert.equal((await loadPlugin({ pageThrows: true }).post({ url: SHARE_URL })).body.code, "upstream_unreachable");
});

test("says the profile was saved when only loading it fails", async () => {
  const response = await loadPlugin({ workflowStatus: 409 }).post({ url: SHARE_URL, load: true });
  assert.equal(response.status, 502);
  assert.equal(response.body.code, "load_failed");
  assert.equal(response.body.id, "profile:abc");
});

test("import only accepts POST, and the ui endpoint serves the page", () => {
  const { plugin } = loadPlugin();
  const get = plugin.handleHttpRequest({ endpoint: "import", method: "GET", query: {} });
  assert.equal(get.status, 405);
  const page = plugin.handleHttpRequest({ endpoint: "ui", method: "GET", query: {} });
  assert.equal(page.status, 200);
  assert.match(page.body, /fetch\("import"/);
});
