function createPlugin(host) {
  "use strict";

  const VERSION = "0.1.0";
  const LOCAL_API_URL = "http://localhost:8080/api/v1";
  const SHARE_URL = /^https:\/\/(?:www\.)?decentespresso\.com\/shot\/(\d+)\/(\d+)\/?(?:[?#].*)?$/;
  // ponytail: scrapes the inline `var SHOT = {...};` the share page embeds; switch to a JSON endpoint once decentespresso.com offers one.
  const SHOT_PATTERN = /<script>var SHOT = (\{[\s\S]*?\});<\/script>/;

  function log(message) {
    host.log(`[shot-import] ${message}`);
  }

  function canonicalShareUrl(raw) {
    const match = SHARE_URL.exec(String(raw || "").trim());
    return match ? `https://decentespresso.com/shot/${match[1]}/${match[2]}` : null;
  }

  function profileFromSharePage(html) {
    const match = SHOT_PATTERN.exec(html);
    if (!match) return null;
    let shot;
    try {
      shot = JSON.parse(match[1]);
    } catch (_) {
      return null;
    }
    const profile = shot && shot.workflow && shot.workflow.profile;
    const valid =
      profile &&
      typeof profile === "object" &&
      typeof profile.title === "string" &&
      Array.isArray(profile.steps) &&
      profile.steps.length > 0;
    return valid ? profile : null;
  }

  function json(status, body) {
    return {
      status,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    };
  }

  function failure(status, code, message, extra) {
    return json(status, Object.assign({ error: message, code }, extra));
  }

  async function sendJson(method, path, body) {
    const response = await fetch(`${LOCAL_API_URL}${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`${method} ${path} returned ${response.status}`);
    }
    return response.json();
  }

  async function fetchSharePage(url) {
    try {
      const page = await fetch(url);
      if (page.status === 404) return { error: failure(404, "shot_not_found", "That shot is not shared, or no longer exists") };
      if (!page.ok) return { error: failure(502, "upstream_error", `decentespresso.com returned ${page.status}`) };
      return { html: await page.text() };
    } catch (error) {
      return { error: failure(502, "upstream_unreachable", `Could not reach decentespresso.com: ${error.message}`) };
    }
  }

  async function importShared(body) {
    const url = canonicalShareUrl(body && body.url);
    if (!url) {
      return failure(400, "invalid_url", "Expected a link like https://decentespresso.com/shot/11610/1796724372");
    }

    const page = await fetchSharePage(url);
    if (page.error) return page.error;

    const profile = profileFromSharePage(page.html);
    if (!profile) {
      return failure(422, "no_profile", "No profile found on that shot page");
    }

    let record;
    try {
      record = await sendJson("POST", "/profiles", { profile });
    } catch (error) {
      log(`save failed: ${error.message}`);
      return failure(502, "save_failed", error.message);
    }
    const id = record && record.id;

    const loaded = Boolean(body.load);
    if (loaded) {
      try {
        await sendJson("PUT", "/workflow", { profile });
      } catch (error) {
        log(`load failed: ${error.message}`);
        return failure(502, "load_failed", error.message, { title: profile.title, id });
      }
    }

    log(`imported "${profile.title}" from ${url}${loaded ? " and loaded it" : ""}`);
    return json(200, { title: profile.title, id, loaded, source: url });
  }

  const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Import shared shot</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0 auto; padding: 24px 16px; max-width: 560px; background: #fff; color: #1d1d1f; }
  @media (prefers-color-scheme: dark) { body { background: #121212; color: #eee; } input { background: #1e1e1e; color: #eee; } }
  label { display: block; margin: 12px 0 6px; }
  input[type=url] { box-sizing: border-box; width: 100%; padding: 10px; font-size: 16px; border: 1px solid #888; border-radius: 6px; }
  button { margin-top: 16px; padding: 10px 18px; font-size: 16px; border-radius: 6px; border: 0; background: #2f7d4f; color: #fff; }
  button:disabled { opacity: .6; }
  #status { margin-top: 16px; min-height: 1.5em; }
</style>
</head>
<body>
<h1>Import shared shot</h1>
<form id="form">
  <label for="url">Shot link from decentespresso.com</label>
  <input id="url" type="url" required placeholder="https://decentespresso.com/shot/11610/1796724372">
  <label><input id="load" type="checkbox"> Load it onto the machine now</label>
  <button id="go" type="submit">Import profile</button>
</form>
<p id="status" role="status"></p>
<script>
  const form = document.getElementById("form");
  const status = document.getElementById("status");
  const go = document.getElementById("go");
  const fromQuery = new URLSearchParams(location.search).get("url");
  if (fromQuery) document.getElementById("url").value = fromQuery;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    go.disabled = true;
    status.textContent = "Importing...";
    try {
      const response = await fetch("import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: document.getElementById("url").value,
          load: document.getElementById("load").checked,
        }),
      });
      const result = await response.json();
      status.textContent = response.ok
        ? 'Imported "' + result.title + '"' + (result.loaded ? " and loaded it." : ".")
        : result.error;
    } catch (error) {
      status.textContent = "Import failed: " + error.message;
    } finally {
      go.disabled = false;
    }
  });
</script>
</body>
</html>`;

  return {
    id: "shot-import.reaplugin",
    version: VERSION,

    onLoad() {
      log(`loaded v${VERSION}`);
    },

    onUnload() {},

    onEvent() {},

    handleHttpRequest(request) {
      if (request.endpoint === "import") {
        return request.method === "POST"
          ? importShared(request.body)
          : failure(405, "method_not_allowed", "POST a JSON body: {\"url\": \"...\", \"load\": false}");
      }
      if (request.endpoint === "ui") {
        return { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" }, body: PAGE };
      }
      return failure(404, "unknown_endpoint", "Unknown endpoint");
    },
  };
}
