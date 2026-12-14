# Bundled third-party software

The ready-to-run Windows archive includes the following upstream software.
Its license and copyright files remain in the corresponding `.runtime/` or
`node_modules/` directories; these notices do not replace their license terms.

| Component | Pinned distribution | Upstream source and license information |
| --- | --- | --- |
| Node.js | 22.24.0, Windows x64 | https://github.com/nodejs/node/tree/v22.24.0 — includes Node.js and third-party notices |
| CPython | 3.13.18, Astral build 20261211 | https://github.com/astral-sh/python-build-standalone/releases/tag/20261211 — includes Python and dependency license texts |
| Git for Windows / MinGit | 2.56.1.2 | https://github.com/git-for-windows/git/tree/v2.56.1.windows.2 — GPLv2 and included component licenses; corresponding source is available at this tag |
| pnpm | 11.25.0 | https://github.com/pnpm/pnpm/tree/v11.25.0 — MIT and included dependency notices |
| App JavaScript/Python dependencies | As pinned by `pnpm-lock.yaml` and `backend/requirements.txt` | License and metadata files are retained in the distributed package directories |

Download URLs and verified archive hashes are recorded in
`runtime-manifest.json`. The app's own source remains under the license in
`LICENSE`.
