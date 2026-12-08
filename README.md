# shot-import

A Decaid plugin that imports the profile from a shared decentespresso.com shot link,
such as `https://decentespresso.com/shot/11610/1796724372`, into the profile library.
It can also load the profile onto the machine.

Permissions: `log` and `api` only. It needs no Decent account and never sees one.

## For users

1. Install `shot-import.reaplugin` in Decaid.
2. Open `http://<decaid-host>:8080/api/v1/plugins/shot-import.reaplugin/ui`.
3. Paste the shot link, tick "Load it onto the machine now" if you want, and choose
   **Import profile**.

## For skins

A skin imports a shared shot with one request. The skin never contacts
decentespresso.com itself; the plugin fetches the page, so there is no CORS problem
on that side, and Decaid's API already answers cross-origin requests from skins.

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
  "id": "<profile id from POST /api/v1/profiles>",
  "loaded": false,
  "source": "https://decentespresso.com/shot/11610/1796724372"
}
```

`id` is the profile record id. Decaid profile ids are content-based, so importing the
same profile twice returns the existing record with the same id. If the user had hidden
or deleted that profile earlier, the import returns the existing record unchanged and
does not unhide it; use `PUT /api/v1/profiles/{id}/visibility` to show it again.

### Errors

Every error body is `{"error": "<human-readable message>", "code": "<code>"}`. Branch
on `code`; `error` is English text for logs and may change.

| Status | `code`                 | Meaning | Saved? |
|--------|------------------------|---------|--------|
| 400    | `invalid_url`          | Not a decentespresso.com shot link, or no `url` given. | No |
| 404    | `shot_not_found`       | The shot is not shared, was unshared, or does not exist. | No |
| 422    | `no_profile`           | The page loaded but held no usable profile. | No |
| 502    | `upstream_unreachable` | decentespresso.com could not be reached (offline, DNS). | No |
| 502    | `upstream_error`       | decentespresso.com answered with another error status. | No |
| 502    | `save_failed`          | Decaid refused the profile (`POST /api/v1/profiles`). | No |
| 502    | `load_failed`          | The profile was saved but could not be loaded. The body also carries `title` and `id`. | Yes |
| 405    | `method_not_allowed`   | `import` only accepts `POST`. | No |
| 404    | (Decaid's own body)    | The plugin is not installed or is disabled. | No |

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
    throw Object.assign(new Error(result.error || `HTTP ${response.status}`), {
      code: result.code || (response.status === 404 ? "plugin_missing" : "unknown"),
    });
  }
  return result;
}
```

```bash
curl -s -X POST http://localhost:8080/api/v1/plugins/shot-import.reaplugin/import \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://decentespresso.com/shot/11610/1796724372","load":false}'
```

A skin that wants the plugin's own page instead can open
`/api/v1/plugins/shot-import.reaplugin/ui?url=<encoded shot link>`; the link is
pre-filled and the user confirms.

## How it reads the page

The share page embeds the shot record as `<script>var SHOT = {...};</script>`. The
plugin reads `SHOT.workflow.profile`, checks it has a `title` and at least one step,
and sends it to Decaid, which validates it again on save. The page format is not a
published contract, so a site change can break import; the tests pin the expected
shape. A profile-only JSON endpoint on decentespresso.com would remove the scraping.

## Test

```bash
node --test test/*.test.js
```
