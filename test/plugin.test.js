const assert = require("node:assert/strict");
const crypto = require("node:crypto");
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

test("declares the shot-history menu item that opens the import overlay", () => {
  const { plugin } = loadPlugin();
  const response = plugin.handleHttpRequest({ endpoint: "skin", method: "GET", query: {} });

  assert.equal(response.status, 200);
  const body = JSON.parse(response.body);
  assert.equal(body.version, 1);
  assert.deepEqual(body.surfaces, [{
    id: "import-decent",
    kind: "menu-item",
    menu: "shot-history",
    label: "Import shared profiles from Decent",
    action: { type: "open", view: "import", presentation: "overlay", fit: true, closeButton: false },
  }]);
  assert.equal(plugin.handleHttpRequest({ endpoint: "skin", method: "POST", query: {} }).status, 405);
});

test("import only accepts POST, and the ui endpoint serves the page", () => {
  const { plugin } = loadPlugin();
  const get = plugin.handleHttpRequest({ endpoint: "import", method: "GET", query: {} });
  assert.equal(get.status, 405);
  const page = plugin.handleHttpRequest({ endpoint: "ui", method: "GET", query: {} });
  assert.equal(page.status, 200);
  assert.equal(page.headers["Content-Security-Policy"], "frame-ancestors 'self'");
  const framed = plugin.handleHttpRequest({
    endpoint: "ui", method: "GET", query: {}, headers: { Origin: "http://localhost:8044" },
  });
  assert.equal(framed.headers["Content-Security-Policy"], "frame-ancestors 'self' http://localhost:8044");
  const csp = (headers) => plugin.handleHttpRequest({ endpoint: "ui", method: "GET", query: {}, headers })
    .headers["Content-Security-Policy"];
  assert.equal(csp({ Host: "192.168.1.111:8080", Referer: "http://192.168.1.111:8044/index.html" }),
    "frame-ancestors 'self' http://192.168.1.111:8044");
  // A foreign page framing the ui must not get itself allowed.
  assert.equal(csp({ Host: "192.168.1.111:8080", Referer: "https://evil.example/x" }), "frame-ancestors 'self'");
  assert.equal(csp({ Origin: "http://localhost.evil.example" }), "frame-ancestors 'self'");
  assert.match(page.body, /fetch\("import"/);
  assert.match(page.body, /streamline:ready/);
  assert.match(page.body, /streamline:size/);
  assert.match(page.body, /streamline:close/);
});

// Run the ui page's own script with just enough DOM to reach its helpers. The page
// is a template string in the plugin, so the only way to test the QR code and the
// phone address is the code the browser actually receives.
function runPage(locationOverrides = {}) {
  const { plugin } = loadPlugin();
  const page = plugin.handleHttpRequest({ endpoint: "ui", method: "GET", query: {} });
  const scripts = [...page.body.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const source = scripts[scripts.length - 1][1];
  const nodes = new Map();
  const node = (id) => {
    if (!nodes.has(id)) {
      nodes.set(id, {
        id, value: "", checked: false, textContent: "", className: "", innerHTML: "",
        hidden: true, disabled: false, type: "submit", onclick: null,
        addEventListener() {}, querySelectorAll() { return []; },
        getBoundingClientRect() { return { width: 420, height: 330 }; },
      });
    }
    return nodes.get(id);
  };
  const context = vm.createContext({
    document: { getElementById: node },
    location: {
      search: "?embed=1", hostname: "localhost", port: "8080", protocol: "http:",
      pathname: "/api/v1/plugins/shot-import.reaplugin/ui", ...locationOverrides,
    },
    URLSearchParams, TextEncoder,
  });
  // post() needs window.parent === window to stay quiet while embedded.
  context.window = context;
  context.parent = context;
  context.addEventListener = () => {};
  vm.runInContext(`${source}\n;globalThis.qrMatrix = qrMatrix; globalThis.qrSvg = qrSvg; globalThis.phoneUrl = phoneUrl;`, context);
  return { context, nodes };
}

test("the page draws a QR code for the phone's copy of the url", () => {
  const { context } = runPage();
  const matrix = context.qrMatrix("hello");
  assert.equal(matrix.length, 21);
  const rows = matrix.map((row) => row.map((dark) => dark ? "1" : "0").join("")).join("\n");
  // Pinned against Streamline's vendored qrcodegen (ECC M, automatic mask).
  assert.equal(crypto.createHash("sha256").update(rows).digest("hex"),
    "52a7aa67e7296ede539d6be86579c7180e3b6d417445712ae8bd314c1818458a");
  const svg = context.qrSvg([[true, false], [false, true]]);
  assert.match(svg, /^<svg [^>]*viewBox="0 0 10 10"/);
  assert.match(svg, /fill="#000"/);
});

test("the phone url prefers the machine's Wi-Fi address over loopback", () => {
  const { context } = runPage();
  const path = "/api/v1/plugins/shot-import.reaplugin/ui";
  assert.equal(context.phoneUrl("192.168.1.111"), `http://192.168.1.111:8080${path}`);
  assert.equal(context.phoneUrl(" 192.168.1.111 "), `http://192.168.1.111:8080${path}`);
  assert.equal(context.phoneUrl("fe80::1"), `http://[fe80::1]:8080${path}`);
  assert.equal(context.phoneUrl("127.0.0.1"), "");
  assert.equal(context.phoneUrl("localhost"), "");
  assert.equal(context.phoneUrl(""), "");

  // A page already opened by its network name uses that name, and its protocol.
  const remote = runPage({ hostname: "decaid.local", port: "", protocol: "https:" }).context;
  assert.equal(remote.phoneUrl("::1"), `https://decaid.local${path}`);
});
