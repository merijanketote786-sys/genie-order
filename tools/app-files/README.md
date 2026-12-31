# App downloads

The Worker `hb-pos-files` serves the Windows and Android app files behind the download buttons. It costs nothing on Cloudflare's free plan: static files are free, and each download uses one or two Worker requests.

New version: put the file somewhere it can be fetched from, add it to `files.json` with its size and sha256, push, and change the address in `src/assets/*.asset.json`.
