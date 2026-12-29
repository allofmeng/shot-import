# Shared Shot Import for Decaid

`shot-import.reaplugin` adds a profile from a shared decentespresso.com shot link to
your Decaid profile library. For example, a friend sends you
`https://decentespresso.com/shot/11610/1796724372`; you paste it in, and their profile
appears in your library, ready to use.

- Works with any shot that its owner has shared from decentespresso.com.
- Adds **Import Decent Profiles** to Streamline's shot-history long-press menu,
  and also serves a standalone page at the plugin's `ui` URL, with a QR code for
  opening that page on your phone.
- Needs no Decent account and never sees one. Permissions: `log` and `api` only.
- Imports the profile only. The shot's measurements, beans and notes are not copied.

| Paste a link | Imported |
|---|---|
| ![Import page with a field for the shot link and a QR code for opening the page on a phone](docs/import-page.png) | ![Import page in dark mode after importing the HyperEx 2.1 profile](docs/imported.png) |

## Contents

- [Install](#install)
- [Import a shot](#import-a-shot)
- [When an import fails](#when-an-import-fails)
- [For skin developers](#for-skin-developers)
- [How it works](#how-it-works)
- [Development and releases](#development-and-releases)
- [License](#license)

## Install

### From the Decaid app

1. Open **Settings → Plugins**.
2. Tap the cogwheel, choose **Install plugin**, then **GitHub Release**.
3. Enter the repository `allofmeng/shot-import`.
4. Approve the plugin's permissions when asked.
5. Make sure the plugin is loaded. If it is not running, open its three-dot menu and
   choose **Load**.

A release install is tracked: **Check for updates** on the Plugins page picks up new
versions.

### From the REST API

```bash
curl -X POST http://<decaid-host>:8080/api/v1/plugins/install/github-release \
  -H 'Content-Type: application/json' \
  -d '{"repo": "allofmeng/shot-import"}'

curl -X POST http://<decaid-host>:8080/api/v1/plugins/shot-import.reaplugin/enable
```

`enable` loads the plugin and keeps it loading on every start. When extension
management protection is on, both calls need an `extensions:manage` bearer token; see
Decaid's `doc/Plugins.md`, section "Authorization".

## Import a shot

### From the dashboard

1. Long-press the shot history panel.
2. Choose **Import Decent Profiles**.
3. Paste the shot link in the dialog and choose **Import profile**.

The dialog stays over the dashboard and closes when you tap outside it or when you
are done. Tick **Load it onto the machine now** in the dialog if you want to brew
with it straight away.

### From the plugin page

1. Open `http://<decaid-host>:8080/api/v1/plugins/shot-import.reaplugin/ui` in a
   browser on the tablet or on any device on the same network.
2. Paste the shot link.
3. Tick **Load it onto the machine now** if you want to brew with it straight away.
   Leave it unticked to only add it to your library.
4. Choose **Import profile**.

The page also shows a QR code for its own address on your Wi-Fi network. Scan it with
a phone camera to open the same page on the phone, so you can paste a link sent to
you there. The QR is left out when the page has no reachable network address, such as
when Decaid reports only `localhost`.

Importing the same profile again is harmless: you get the existing copy, not a
duplicate.

## When an import fails

| Message | What to do |
|---------|-----------|
| Expected a link like `https://decentespresso.com/shot/...` | Copy the full link from the shared page. Only decentespresso.com shot links work. |
| That shot is not shared, or no longer exists | Ask the owner to share the shot again. Unshared or trashed shots cannot be read. |
| No profile found on that shot page | The page did not carry a usable profile. Report the link as an issue. |
| Could not reach decentespresso.com | Check the tablet's internet connection and try again. |
| decentespresso.com returned an error | The website had a problem. Try again later. |
| Saved, but loading failed | The profile is in your library. Select it from your skin's profile list. |

An imported profile you hid or deleted earlier stays hidden when you import it again.
Show it again from your skin's profile management, or with
`PUT /api/v1/profiles/{id}/visibility`.

## For skin developers

A skin imports a shared shot with one request. The plugin fetches the page from
decentespresso.com, so the skin never makes a cross-site request to it, and Decaid's
API already answers cross-origin requests from skins.

### Check the plugin is available

```js
async function shotImportAvailable(apiBase) {
  const plugins = await (await fetch(`${apiBase}/api/v1/plugins`)).json();
  return plugins.some((p) => p.id === "shot-import.reaplugin" && p.loaded);
}
```

Hide the import feature, or link to this repository, when it returns `false`.

Streamline users do not need a skin change: the plugin answers a `skin` endpoint with
a `menu-item` surface for the `shot-history` long-press menu. The item opens the
plugin's `ui` page as an overlay (`?embed=1`) so the form appears over the dashboard,
with no close button: a tap outside the dialog or Escape closes it.

### Request

```
POST http://<decaid-host>:8080/api/v1/plugins/shot-import.reaplugin/import
Content-Type: application/json

{"url": "https://decentespresso.com/shot/11610/1796724372", "load": false}
```

| Field  | Type    | Required | Meaning |
|--------|---------|----------|---------|
| `url`  | string  | yes      | A `https://decentespresso.com/shot/<machine>/<shot>` link. Query strings and fragments are ignored. Any other host or scheme is refused before any network request. |
| `load` | boolean | no       | `true` also makes the profile the active workflow profile (`PUT /api/v1/workflow`). Default `false`: save to the library only. |

### Success: `200`

```json
{
  "title": "HyperEx 2.1",
  "id": "profile:802cfd3fc3e5c5bcce57",
  "loaded": false,
  "source": "https://decentespresso.com/shot/11610/1796724372"
}
```

`id` is the Decaid profile record id; read the full record with
`GET /api/v1/profiles/{id}`. Profile ids are content-based, so importing the same
profile twice returns the existing record with the same id. A record the user hid or
deleted earlier is returned unchanged and stays hidden; check its `visibility` and
call `PUT /api/v1/profiles/{id}/visibility` if your skin should show it.

### Errors

Every error body is `{"error": "<message>", "code": "<code>"}`. Branch on `code`.
`error` is English text for logs and may change between versions; `code` will not
change within a major version.

| Status | `code`                 | Meaning | Profile saved? |
|--------|------------------------|---------|----------------|
| 400    | `invalid_url`          | Not a decentespresso.com shot link, or no `url` given. | No |
| 404    | `shot_not_found`       | The shot is not shared, was unshared, or does not exist. | No |
| 422    | `no_profile`           | The page loaded but held no usable profile. | No |
| 502    | `upstream_unreachable` | decentespresso.com could not be reached. | No |
| 502    | `upstream_error`       | decentespresso.com answered with another error status. | No |
| 502    | `save_failed`          | Decaid refused the profile (`POST /api/v1/profiles`). | No |
| 502    | `load_failed`          | Saved, but could not be loaded. The body also carries `title` and `id`. | Yes |
| 405    | `method_not_allowed`   | `import` only accepts `POST`. | No |
| 404    | (no `code`)            | The plugin is not installed or not loaded. | No |

### Example

```js
async function importSharedShot(apiBase, url, load = false) {
  const response = await fetch(`${apiBase}/api/v1/plugins/shot-import.reaplugin/import`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, load }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = result.code || (response.status === 404 ? "plugin_unavailable" : "unknown");
    throw Object.assign(new Error(result.error || `HTTP ${response.status}`), { code, result });
  }
  return result;
}

try {
  const { title, id } = await importSharedShot("http://tablet.local:8080", link);
  showToast(`Imported ${title}`);
} catch (error) {
  if (error.code === "load_failed") showToast("Saved to your library, but not loaded");
  else showToast(messageFor(error.code));
}
```

```bash
curl -s -X POST http://localhost:8080/api/v1/plugins/shot-import.reaplugin/import \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://decentespresso.com/shot/11610/1796724372","load":false}'
```

### Use the plugin's own page instead

A skin can send the user to the plugin's page with the link already filled in:

```js
location.href = `${apiBase}/api/v1/plugins/shot-import.reaplugin/ui?url=${encodeURIComponent(link)}`;
```

The user confirms the import there.

## How it works

1. The plugin checks the link is a decentespresso.com shot link and rebuilds it, so
   it never fetches any other address.
2. It downloads the shared shot page. The page embeds the shot as
   `<script>var SHOT = {...};</script>`.
3. It reads `SHOT.workflow.profile` and checks the profile has a title and at least
   one step.
4. It saves the profile with `POST /api/v1/profiles`, where Decaid validates it again,
   and, when asked, loads it with `PUT /api/v1/workflow`.

The page layout is not a published format, so a change on decentespresso.com can break
import. The tests pin the expected layout, and a `no_profile` error is the symptom.
Please open an issue if you see one on a link that opens fine in a browser.

## Development and releases

Requires Node.js 22 for the tests. There are no dependencies to install.

```bash
node --test test/*.test.js
```

The `Validate and release plugin` workflow runs the tests and manifest checks on every
pull request and push to `main`.

To release version `X.Y.Z`:

1. Set `"version": "X.Y.Z"` in `shot-import.reaplugin/manifest.json`.
2. Set `const VERSION = "X.Y.Z";` in `shot-import.reaplugin/plugin.js`.
3. Add a `## [X.Y.Z] - YYYY-MM-DD` entry at the top of `CHANGELOG.md`.
4. Commit, then tag and push:

   ```bash
   git tag -a vX.Y.Z -m "vX.Y.Z"
   git push origin main vX.Y.Z
   ```

The workflow refuses a tag that does not match the manifest version. On a matching
tag it creates the GitHub release and attaches one asset,
`shot-import.reaplugin-vX.Y.Z.zip`, which is what Decaid's **GitHub Release** install
downloads. Decaid rejects a lower version as an update, so never reuse or lower a
version number.

## License

GNU General Public License v3.0; see [LICENSE](LICENSE). The QR code encoder in
`plugin.js` is derived from Project Nayuki's QR Code generator, used under the MIT
license; its notice is kept in the source.
