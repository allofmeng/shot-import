function createPlugin(host) {
  "use strict";

  const VERSION = "0.1.3";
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

  // Streamline reads this to add an entry to the shot-history long-press menu.
  // The entry opens this plugin's own page in an overlay, so the user can paste a
  // link without leaving the dashboard.
  function skinAnswer() {
    return {
      version: 1,
      surfaces: [
        {
          id: "import-decent",
          kind: "menu-item",
          menu: "shot-history",
          label: "Import Decent Profiles",
          action: { type: "open", view: "import", presentation: "overlay", fit: true, closeButton: false },
        },
      ],
    };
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

  // A plugin page sits on Decaid's origin. When the skin is served from another
  // origin (a dev skin, or a separate skin server), frame-ancestors names that
  // origin so the overlay is allowed through Decaid's default SAMEORIGIN header.
  // Only origins on Decaid's own host or loopback are named: Origin and Referer
  // come from whoever frames the page, so echoing any value would let every site
  // frame (and clickjack) the import form.
  // ponytail: a skin server on another LAN machine is refused; add an allowlist setting if one appears.
  function frameAncestors(request) {
    const headers = request.headers || {};
    const pick = (name) => {
      for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === name) return Array.isArray(headers[key]) ? headers[key][0] : headers[key];
      }
      return "";
    };
    const hostOf = (value) => String(value || "").replace(/:\d+$/, "").toLowerCase();
    const source = String(pick("origin") || pick("referer") || "");
    const match = source.match(/^(https?:\/\/([A-Za-z0-9.\-]+|\[[0-9A-Fa-f:.]+\])(?::\d+)?)(?:\/|$)/);
    if (!match) return "frame-ancestors 'self'";
    const host = match[2].toLowerCase();
    const trusted = ["localhost", "127.0.0.1", "[::1]"].includes(host) || host === hostOf(pick("host"));
    return trusted ? `frame-ancestors 'self' ${match[1]}` : "frame-ancestors 'self'";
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
<title>Import profile from Decent</title>
<script>
  (function () {
    var query = new URLSearchParams(location.search);
    if (query.get("embed") === "1") {
      document.documentElement.setAttribute("data-embed", "1");
      document.documentElement.setAttribute("data-theme", query.get("theme") === "light" ? "light" : "dark");
    }
  })();
</script>
<style>
  :root {
    --bg: #fff;
    --fg: #1d1d1f;
    --muted: #666;
    --field: #fff;
    --border: #888;
    --card: #fff;
    --accent: #2f7d4f;
    --accent-fg: #fff;
    --error: #b3261e;
    --ok: #2f7d4f;
  }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #121212; --fg: #eee; --muted: #a0a0a0; --field: #1e1e1e; --border: #666; --card: #121212; --error: #ff8a80; --ok: #7bd39b; }
  }
  :root[data-theme="light"] { --bg: #fff; --fg: #1d1d1f; --muted: #666; --field: #fff; --border: #888; --card: #fff; --error: #b3261e; --ok: #2f7d4f; }
  :root[data-theme="dark"] { --bg: #121212; --fg: #eee; --muted: #a0a0a0; --field: #1e1e1e; --border: #666; --card: #121212; --error: #ff8a80; --ok: #7bd39b; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: var(--bg); color: var(--fg); }
  body { font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; padding: 24px 16px; }
  main { max-width: 560px; margin: 0 auto; }
  html[data-embed="1"], html[data-embed="1"] body { background: transparent; }
  html[data-embed="1"] body { padding: 0; display: flex; align-items: flex-start; justify-content: center; }
  html[data-embed="1"] main {
    width: 420px;
    max-width: 100%;
    margin: 0;
    padding: 20px;
    border: 1px solid var(--border);
    border-radius: 16px;
    background: var(--card);
  }
  h1 { margin: 0 0 4px; font-size: 22px; line-height: 1.2; }
  p.lede { margin: 0; color: var(--muted); font-size: 14px; }
  label { display: block; margin: 12px 0 6px; }
  input[type=url] { width: 100%; padding: 10px; font-size: 16px; border: 1px solid var(--border); border-radius: 6px; background: var(--field); color: var(--fg); }
  label.check { display: flex; align-items: center; gap: 8px; margin-top: 14px; }
  button { margin-top: 16px; padding: 10px 18px; font-size: 16px; border-radius: 6px; border: 0; background: var(--accent); color: var(--accent-fg); }
  button:disabled { opacity: .6; }
  #status { margin-top: 14px; min-height: 1.5em; }
  #status.error { color: var(--error); }
  #status.ok { color: var(--ok); }
  #phone { margin-top: 18px; padding-top: 16px; border-top: 1px solid var(--border); text-align: center; }
  #phone[hidden] { display: none; }
  #phone h2 { margin: 0 0 4px; font-size: 16px; line-height: 1.2; }
  #phone p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.35; }
  #qr { width: 168px; max-width: 100%; margin: 10px auto 6px; line-height: 0; }
  #qr svg { display: block; width: 100%; height: auto; border-radius: 6px; }
  #phone-url { word-break: break-all; font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 11px; }
</style>
</head>
<body>
<main id="card">
<h1>Import profile from Decent</h1>
<p class="lede">Paste a shared Decent shot link to add its profile to your library.</p>
<form id="form">
  <label for="url">Profile link from decentespresso.com</label>
  <input id="url" type="url" required placeholder="https://decentespresso.com/shot/11610/1796724372">
  <label class="check"><input id="load" type="checkbox"> Load it onto the machine now</label>
  <button id="go" type="submit">Import profile</button>
</form>
<p id="status" role="status"></p>
<section id="phone" hidden aria-label="Open on your phone">
  <h2>Open on your phone</h2>
  <p>Scan this with your phone camera to open this page on the same Wi-Fi.</p>
  <div id="qr"></div>
  <p id="phone-url"></p>
</section>
</main>
<script>
  var embedded = new URLSearchParams(location.search).get("embed") === "1";
  var form = document.getElementById("form");
  var statusLine = document.getElementById("status");
  var go = document.getElementById("go");
  var card = document.getElementById("card");
  var fromQuery = new URLSearchParams(location.search).get("url");
  if (fromQuery) document.getElementById("url").value = fromQuery;

  function post(message) {
    if (embedded && window.parent !== window) window.parent.postMessage(message, "*");
  }
  function reportSize() {
    if (!embedded) return;
    var rect = card.getBoundingClientRect();
    post({ type: "streamline:size", width: Math.ceil(rect.width), height: Math.ceil(rect.height) });
  }
  function closeOverlay() {
    post({ type: "streamline:close" });
  }
  function setStatus(message, kind) {
    statusLine.textContent = message;
    statusLine.className = kind || "";
    reportSize();
  }

  function isLoopback(host) {
    return !host || host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  }

  // Build the address a phone on the same network can reach. A loopback host is
  // useless there, so prefer Decaid's reported Wi-Fi address, then this page's
  // own host when it is already a network address.
  function phoneUrl(localIp) {
    var ip = typeof localIp === "string" ? localIp.trim() : "";
    var usingIp = !isLoopback(ip);
    var host = usingIp ? ip : (!isLoopback(location.hostname) ? location.hostname : "");
    if (!host) return "";
    if (host.indexOf(":") !== -1 && host.charAt(0) !== "[") host = "[" + host + "]";
    var protocol = usingIp ? "http:" : location.protocol;
    return protocol + "//" + host + (location.port ? ":" + location.port : "") + location.pathname;
  }

  // Draw a QR matrix as a compact SVG. Dark modules are one path, so the page
  // carries no image request and the code stays sharp at any size.
  function qrSvg(matrix) {
    var border = 4;
    var n = matrix.length + border * 2;
    var d = "";
    for (var y = 0; y < matrix.length; y++) {
      for (var x = 0; x < matrix.length; x++) {
        if (matrix[y][x]) d += "M" + (x + border) + " " + (y + border) + "h1v1h-1z";
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + n + " " + n + '" shape-rendering="crispEdges" role="img" aria-label="QR code for this page">'
      + '<rect width="' + n + '" height="' + n + '" fill="#fff"/>'
      + '<path d="' + d + '" fill="#000"/></svg>';
  }

  // Compact QR encoder: byte mode, error correction level M, versions 1-6, best
  // mask. Derived from Nayuki's QR Code generator (MIT). It returns a 2D array
  // of booleans (true = dark). The code is kept free of template-literal syntax
  // so it can sit inside this page string.
  //
  // Copyright (c) 2026 Project Nayuki. (MIT License)
  // https://www.nayuki.io/page/qr-code-generator-library
  //
  // Permission is hereby granted, free of charge, to any person obtaining a copy of
  // this software and associated documentation files (the "Software"), to deal in
  // the Software without restriction, including without limitation the rights to
  // use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
  // the Software, and to permit persons to whom the Software is furnished to do so,
  // subject to the following conditions:
  // - The above copyright notice and this permission notice shall be included in
  //   all copies or substantial portions of the Software.
  // - The Software is provided "as is", without warranty of any kind, express or
  //   implied, including but not limited to the warranties of merchantability,
  //   fitness for a particular purpose and noninfringement. In no event shall the
  //   authors or copyright holders be liable for any claim, damages or other
  //   liability, whether in an action of contract, tort or otherwise, arising from,
  //   out of or in connection with the Software or the use or other dealings in the
  //   Software.
  function qrMatrix(text) {
    var ECC = [0, 10, 16, 26, 18, 24, 16];
    var BLOCKS = [0, 1, 1, 1, 2, 2, 4];

    function bytesOf(str) {
      if (typeof TextEncoder !== "undefined") return Array.prototype.slice.call(new TextEncoder().encode(str));
      var out = [], i, c;
      for (i = 0; i < str.length; i++) {
        c = str.charCodeAt(i);
        if (c < 0x80) out.push(c);
        else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
        else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      }
      return out;
    }

    function rawModules(ver) {
      var r = (16 * ver + 128) * ver + 64;
      if (ver >= 2) {
        var n = Math.floor(ver / 7) + 2;
        r -= (25 * n - 10) * n - 55;
        if (ver >= 7) r -= 36;
      }
      return r;
    }

    function dataCodewords(ver) {
      return Math.floor(rawModules(ver) / 8) - ECC[ver] * BLOCKS[ver];
    }

    function appendBits(val, len, bb) {
      for (var i = len - 1; i >= 0; i--) bb.push((val >>> i) & 1);
    }

    function rsMul(x, y) {
      var z = 0;
      for (var i = 7; i >= 0; i--) {
        z = (z << 1) ^ ((z >>> 7) * 0x11d);
        z ^= ((y >>> i) & 1) * x;
      }
      return z;
    }

    function rsDivisor(degree) {
      var result = [], i, j;
      for (i = 0; i < degree - 1; i++) result.push(0);
      result.push(1);
      var root = 1;
      for (i = 0; i < degree; i++) {
        for (j = 0; j < result.length; j++) {
          result[j] = rsMul(result[j], root);
          if (j + 1 < result.length) result[j] ^= result[j + 1];
        }
        root = rsMul(root, 0x02);
      }
      return result;
    }

    function rsRemainder(data, divisor) {
      var result = divisor.map(function () { return 0; });
      for (var k = 0; k < data.length; k++) {
        var factor = data[k] ^ result.shift();
        result.push(0);
        for (var i = 0; i < divisor.length; i++) result[i] ^= rsMul(divisor[i], factor);
      }
      return result;
    }

    var bytes = bytesOf(text);
    var ver = 0;
    for (var v = 1; v <= 6; v++) {
      if (4 + 8 + bytes.length * 8 <= dataCodewords(v) * 8) { ver = v; break; }
    }
    if (!ver) throw new RangeError("Text too long for QR version 6");

    var bb = [];
    appendBits(4, 4, bb);
    appendBits(bytes.length, 8, bb);
    for (var i = 0; i < bytes.length; i++) appendBits(bytes[i], 8, bb);
    var cap = dataCodewords(ver) * 8;
    appendBits(0, Math.min(4, cap - bb.length), bb);
    appendBits(0, (8 - bb.length % 8) % 8, bb);
    for (var pad = 0xec; bb.length < cap; pad ^= 0xec ^ 0x11) appendBits(pad, 8, bb);
    var data = [];
    while (data.length * 8 < bb.length) data.push(0);
    for (i = 0; i < bb.length; i++) data[i >>> 3] |= bb[i] << (7 - (i & 7));

    var numBlocks = BLOCKS[ver], eccLen = ECC[ver];
    var raw = Math.floor(rawModules(ver) / 8);
    var numShort = numBlocks - raw % numBlocks;
    var shortLen = Math.floor(raw / numBlocks);
    var rs = rsDivisor(eccLen);
    var blocks = [], k = 0;
    for (i = 0; i < numBlocks; i++) {
      var dat = data.slice(k, k + shortLen - eccLen + (i < numShort ? 0 : 1));
      k += dat.length;
      var ecc = rsRemainder(dat, rs);
      if (i < numShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    var codewords = [];
    for (i = 0; i < blocks[0].length; i++) {
      for (var j = 0; j < blocks.length; j++) {
        if (i !== shortLen - eccLen || j >= numShort) codewords.push(blocks[j][i]);
      }
    }

    var size = ver * 4 + 17;
    var modules = [], isFunction = [];
    for (i = 0; i < size; i++) {
      modules.push(new Array(size).fill(false));
      isFunction.push(new Array(size).fill(false));
    }

    function setFunction(x, y, dark) {
      modules[y][x] = dark;
      isFunction[y][x] = true;
    }

    function drawFinder(cx, cy) {
      for (var dy = -4; dy <= 4; dy++) {
        for (var dx = -4; dx <= 4; dx++) {
          var dist = Math.max(Math.abs(dx), Math.abs(dy));
          var xx = cx + dx, yy = cy + dy;
          if (xx >= 0 && xx < size && yy >= 0 && yy < size) setFunction(xx, yy, dist !== 2 && dist !== 4);
        }
      }
    }

    function drawAlignment(cx, cy) {
      for (var dy = -2; dy <= 2; dy++) {
        for (var dx = -2; dx <= 2; dx++) {
          setFunction(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }

    function alignmentPositions() {
      if (ver === 1) return [];
      var num = Math.floor(ver / 7) + 2;
      var step = Math.floor((ver * 8 + num * 3 + 5) / (num * 4 - 4)) * 2;
      var result = [6];
      for (var pos = size - 7; result.length < num; pos -= step) result.splice(1, 0, pos);
      return result;
    }

    function drawFormatBits(mask) {
      var d = mask;
      var rem = d;
      for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      var bits = (d << 10 | rem) ^ 0x5412;
      for (i = 0; i <= 5; i++) setFunction(8, i, ((bits >>> i) & 1) !== 0);
      setFunction(8, 7, ((bits >>> 6) & 1) !== 0);
      setFunction(8, 8, ((bits >>> 7) & 1) !== 0);
      setFunction(7, 8, ((bits >>> 8) & 1) !== 0);
      for (i = 9; i < 15; i++) setFunction(14 - i, 8, ((bits >>> i) & 1) !== 0);
      for (i = 0; i < 8; i++) setFunction(size - 1 - i, 8, ((bits >>> i) & 1) !== 0);
      for (i = 8; i < 15; i++) setFunction(8, size - 15 + i, ((bits >>> i) & 1) !== 0);
      setFunction(8, size - 8, true);
    }

    for (i = 0; i < size; i++) {
      setFunction(6, i, i % 2 === 0);
      setFunction(i, 6, i % 2 === 0);
    }
    drawFinder(3, 3);
    drawFinder(size - 4, 3);
    drawFinder(3, size - 4);
    var ap = alignmentPositions();
    for (i = 0; i < ap.length; i++) {
      for (j = 0; j < ap.length; j++) {
        if (!(i === 0 && j === 0 || i === 0 && j === ap.length - 1 || i === ap.length - 1 && j === 0)) {
          drawAlignment(ap[i], ap[j]);
        }
      }
    }
    drawFormatBits(0);

    var bit = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) {
        for (j = 0; j < 2; j++) {
          var x = right - j;
          var upward = ((right + 1) & 2) === 0;
          var y = upward ? size - 1 - vert : vert;
          if (!isFunction[y][x] && bit < codewords.length * 8) {
            modules[y][x] = ((codewords[bit >>> 3] >>> (7 - (bit & 7))) & 1) !== 0;
            bit++;
          }
        }
      }
    }

    function applyMask(mask) {
      for (var y = 0; y < size; y++) {
        for (var x = 0; x < size; x++) {
          var invert;
          switch (mask) {
            case 0: invert = (x + y) % 2 === 0; break;
            case 1: invert = y % 2 === 0; break;
            case 2: invert = x % 3 === 0; break;
            case 3: invert = (x + y) % 3 === 0; break;
            case 4: invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
            case 5: invert = (x * y) % 2 + (x * y) % 3 === 0; break;
            case 6: invert = ((x * y) % 2 + (x * y) % 3) % 2 === 0; break;
            default: invert = ((x + y) % 2 + (x * y) % 3) % 2 === 0; break;
          }
          if (!isFunction[y][x] && invert) modules[y][x] = !modules[y][x];
        }
      }
    }

    function addHistory(len, hist) {
      if (hist[0] === 0) len += size;
      hist.pop();
      hist.unshift(len);
    }

    function countPatterns(hist) {
      var n = hist[1];
      var core = n > 0 && hist[2] === n && hist[3] === n * 3 && hist[4] === n && hist[5] === n;
      return (core && hist[0] >= n * 4 && hist[6] >= n ? 1 : 0) + (core && hist[6] >= n * 4 && hist[0] >= n ? 1 : 0);
    }

    function terminateAndCount(color, len, hist) {
      if (color) { addHistory(len, hist); len = 0; }
      len += size;
      addHistory(len, hist);
      return countPatterns(hist);
    }

    function penaltyScore() {
      var result = 0, x, y, runColor, runLen, hist, dark = 0;
      for (y = 0; y < size; y++) {
        runColor = false; runLen = 0; hist = [0, 0, 0, 0, 0, 0, 0];
        for (x = 0; x < size; x++) {
          if (modules[y][x] === runColor) {
            runLen++;
            if (runLen === 5) result += 3; else if (runLen > 5) result++;
          } else {
            addHistory(runLen, hist);
            if (!runColor) result += countPatterns(hist) * 40;
            runColor = modules[y][x]; runLen = 1;
          }
        }
        result += terminateAndCount(runColor, runLen, hist) * 40;
      }
      for (x = 0; x < size; x++) {
        runColor = false; runLen = 0; hist = [0, 0, 0, 0, 0, 0, 0];
        for (y = 0; y < size; y++) {
          if (modules[y][x] === runColor) {
            runLen++;
            if (runLen === 5) result += 3; else if (runLen > 5) result++;
          } else {
            addHistory(runLen, hist);
            if (!runColor) result += countPatterns(hist) * 40;
            runColor = modules[y][x]; runLen = 1;
          }
        }
        result += terminateAndCount(runColor, runLen, hist) * 40;
      }
      for (y = 0; y < size - 1; y++) {
        for (x = 0; x < size - 1; x++) {
          var c = modules[y][x];
          if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) result += 3;
        }
      }
      for (y = 0; y < size; y++) for (x = 0; x < size; x++) if (modules[y][x]) dark++;
      var total = size * size;
      var kk = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
      return result + kk * 10;
    }

    var bestMask = 0, minPenalty = Infinity;
    for (var mask = 0; mask < 8; mask++) {
      applyMask(mask);
      drawFormatBits(mask);
      var p = penaltyScore();
      if (p < minPenalty) { minPenalty = p; bestMask = mask; }
      applyMask(mask);
    }
    applyMask(bestMask);
    drawFormatBits(bestMask);

    return modules;
  }

  // The tablet usually reaches Decaid at localhost, which a phone cannot use.
  // Ask Decaid for the Wi-Fi address and encode that instead.
  async function showPhoneQr() {
    var section = document.getElementById("phone");
    var info = null;
    try {
      var response = await fetch("/api/v1/info", { cache: "no-store" });
      if (response.ok) info = await response.json();
    } catch (error) {
      info = null;
    }
    var ip = info && typeof info.localIp === "string" ? info.localIp.trim() : "";
    var url = phoneUrl(ip);
    if (!url) return;
    var svg;
    try {
      svg = qrSvg(qrMatrix(url));
    } catch (error) {
      return;
    }
    document.getElementById("qr").innerHTML = svg;
    document.getElementById("phone-url").textContent = url;
    section.hidden = false;
    reportSize();
  }

  if (embedded) {
    post({ type: "streamline:ready" });
    reportSize();
    window.addEventListener("load", reportSize);
    if (window.ResizeObserver) new ResizeObserver(reportSize).observe(card);
  }
  // Both the overlay and the standalone page offer the QR, so the link can be
  // pasted on a phone instead of typed on the tablet.
  showPhoneQr();

  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    go.disabled = true;
    setStatus("Importing...", "");
    try {
      var response = await fetch("import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: document.getElementById("url").value,
          load: document.getElementById("load").checked,
        }),
      });
      var result = await response.json();
      if (!response.ok) {
        setStatus(result.error, "error");
        go.disabled = false;
        return;
      }
      var message = 'Imported "' + result.title + '"' + (result.loaded ? " and loaded it." : ".");
      if (embedded) {
        form.querySelectorAll("input").forEach(function (input) { input.disabled = true; });
        go.type = "button";
        go.textContent = "Close";
        go.disabled = false;
        go.onclick = closeOverlay;
      } else {
        go.disabled = false;
      }
      setStatus(message, "ok");
    } catch (error) {
      setStatus("Import failed: " + error.message, "error");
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
      if (request.endpoint === "skin") {
        return request.method === "GET"
          ? json(200, skinAnswer())
          : failure(405, "method_not_allowed", "GET only");
      }
      if (request.endpoint === "import") {
        return request.method === "POST"
          ? importShared(request.body)
          : failure(405, "method_not_allowed", "POST a JSON body: {\"url\": \"...\", \"load\": false}");
      }
      if (request.endpoint === "ui") {
        return {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Security-Policy": frameAncestors(request),
          },
          body: PAGE,
        };
      }
      return failure(404, "unknown_endpoint", "Unknown endpoint");
    },
  };
}
