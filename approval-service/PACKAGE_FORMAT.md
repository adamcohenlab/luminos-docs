# Luminos package format (`luminos-package/1`)

A Luminos package shares a user tab, a user device, both as a pair, or a user script between rigs. Authors build it on their rig with Luminos's packaging command and publish it through the exchange at `https://approvals.luminosmicroscopy.com/exchange`. Lab members download it there and install it with Luminos's install command. The exchange and the Luminos commands both enforce the rules below.

## Archive

A package is a standard ZIP archive (stored or deflated entries, no encryption, no ZIP64, at most 25 MB, at most 3,000 entries and 100 MB uncompressed). Paths use forward slashes and are relative to the root of the Luminos checkout, so installing means extracting into that root. Directory entries are allowed and ignored.

The archive holds `luminos-package.json` at its root and the files of its components. Every file except the manifest must lie under one of these locations, where `<Device>`, `<Tab>` and `<Script>` are the names declared in `components`:

| Component | Allowed paths |
|---|---|
| Device | `src/Devices/User_Devices/<Device>/…` |
| Tab | `src/User_Interface/frontend/src/userTabs/<Tab>.tsx` or `<Tab>.jsx` (entry), `src/User_Interface/frontend/src/userTabs/<Tab>/…`, `src/User_Interface/frontend/src/userTabs/__tests__/<Tab>.test.tsx` (or `.test.ts`, `.test.jsx`) |
| Script | `src/Experimental_Scripts/User_Scripts/<Script>/…` |

Names: `<Device>` and `<Script>` match `^[A-Za-z][A-Za-z0-9_]{0,62}$`, `<Tab>` matches `^[A-Za-z][A-Za-z0-9]{0,62}$`. Each path segment matches `^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$`, a path has at most 16 segments and 240 characters, and paths are unique ignoring case. File extensions are limited to `.m .mat .json .md .txt .csv .yaml .yml .ts .tsx .js .jsx .mjs .css .html .py .png .jpg .jpeg .svg`. Compiled code (`.mex*`, `.dll`, `.exe`, `.so`, `.dylib`, `.p`) is not accepted.

## Manifest

`luminos-package.json` is UTF-8 JSON with these fields. Strings are plain text. Lists hold at most 50 strings of at most 200 characters unless stated.

| Field | Content | Set by |
|---|---|---|
| `format` | `"luminos-package/1"` | packager |
| `id` | Stable package identifier, `^[a-z][a-z0-9-]{2,59}$`, for example `live-ali` | packager (author's choice) |
| `name` | Display name, 1–80 characters | packager, editable on the exchange |
| `version` | `MAJOR.MINOR.PATCH`; each upload of an `id` must be higher than the last | packager |
| `kind` | `"tab+device"`, `"tab"`, `"device"` or `"script"`, matching `components` | packager |
| `summary` | One sentence, at most 200 characters; may be empty when packaged | editable on the exchange |
| `description` | What it does and how to use it, at most 8,000 characters; may be empty when packaged | editable on the exchange |
| `authors` | List of `{ "name": string }`, 1–10 entries | packager (git `user.name`), editable |
| `components.device` | `{ "class": "<Device>", "path": "src/Devices/User_Devices/<Device>" }` when the package has a device | packager |
| `components.tab` | `{ "name": "<Tab>", "entry": "…/userTabs/<Tab>.tsx", "path": "…/userTabs/<Tab>" or null, "tests": [paths] }` when it has a tab | packager |
| `components.script` | `{ "name": "<Script>", "path": "src/Experimental_Scripts/User_Scripts/<Script>" }` when it has a script | packager |
| `designed_for.rigs` | Rig names whose user configuration uses the device, for example `["Cokecan"]` | packager, editable |
| `designed_for.hardware` | Hardware it was designed and tested with, for example `"Hamamatsu ORCA-Fusion camera"` | editable |
| `designed_for.notes` | Free text, at most 2,000 characters | editable |
| `requires.luminos` | Minimum Luminos version, for example `"0.92"` | packager (the packaging checkout's version) |
| `requires.matlab_release` | MATLAB release it was packaged and tested with, for example `"R2025b"` | packager |
| `requires.matlab_products` | MathWorks products the MATLAB code needs, for example `["MATLAB", "Image Processing Toolbox"]` | packager (`matlab.codetools.requiredFilesAndProducts`) |
| `requires.luminos_devices` | Luminos device types the rig must provide, for example `["Camera", "DMD", "DAQ"]` | packager (detected), editable |
| `requires.npm_packages` | Packages the tab imports by bare name, with the frontend's version range, for example `["react@^18.2.0"]` | packager |
| `requires.python` | Python packages imported by included `.py` files, for example `["numpy"]` | packager, editable |
| `requires.other` | Anything else needed, for example data files, drivers or licenses | editable |
| `config_example` | The device's entry from a user configuration (`src/Users/<User>.json`, `rigs.<Rig>.devices[]`), or `null` | packager |
| `files` | Every file in the archive except the manifest: `{ "path", "size", "sha256" }` (lowercase hex) | packager |
| `packaged` | `{ "at": ISO 8601 UTC, "luminos_version", "luminos_commit", "matlab_release", "tool" }` | packager |

Unknown top-level fields are refused. Fields marked editable can be changed on the exchange before the package is submitted for review; the exchange then rewrites `luminos-package.json` inside the archive, so the downloaded archive always carries the reviewed manifest. The other fields are facts recorded by the packager and cannot be edited there.

## Publishing and review

1. Package on the rig and upload the archive on the exchange's **Publish** page. The exchange checks the archive and every file's size and SHA-256 against `files`.
2. Complete the description, hardware and requirements and add a preview screenshot (PNG, JPEG or WebP, at most 3 MB).
3. Submit for review. An administrator publishes or rejects the exact archive, identified by its SHA-256. Only published versions can be downloaded by other members.

Only the member who first published an `id`, or an administrator, can upload later versions of it.

## Installing

Luminos's install command checks the manifest, the file hashes, the Luminos version and the MATLAB products, refuses to overwrite files that differ unless told to, and extracts the files into the checkout. It then prints `config_example` and the next steps: add the device to a rig in the user configuration and rebuild the frontend so the tab is discovered.
