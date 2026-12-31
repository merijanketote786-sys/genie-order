// Serves each app file as one download, joined from its parts. Supports resuming a broken download.
import list from "./files.json";

const { partBytes, files } = list;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const name = url.pathname.slice(1);
    const f = Object.hasOwn(files, name) ? files[name] : null;
    if (!f) return new Response("Not found", { status: 404 });
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });

    const etag = `"${f.sha256.slice(0, 32)}"`;
    const headers = new Headers({
      "content-type": f.type,
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "public, max-age=86400",
      "accept-ranges": "bytes",
      "x-content-type-options": "nosniff",
      etag,
    });
    let start = 0;
    let end = f.size - 1;
    let status = 200;
    const ifRange = request.headers.get("if-range");
    const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
    if (m && (m[1] || m[2]) && (!ifRange || ifRange === etag)) {
      if (m[1]) {
        start = Number(m[1]);
        if (m[2]) end = Math.min(end, Number(m[2]));
      } else start = Math.max(0, f.size - Number(m[2]));
      if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${f.size}` } });
      status = 206;
      headers.set("content-range", `bytes ${start}-${end}/${f.size}`);
    }
    const length = end - start + 1;
    headers.set("content-length", String(length));
    if (request.method === "HEAD") return new Response(null, { status, headers });

    const { readable, writable } = new FixedLengthStream(length);
    const send = async () => {
      for (let i = Math.floor(start / partBytes); i * partBytes <= end; i++) {
        const base = i * partBytes;
        const size = Math.min(partBytes, f.size - base);
        const res = await env.ASSETS.fetch(new URL(`/${name}.${i}.part`, url.origin));
        if (!res.ok || !res.body) throw new Error(`part ${i} of ${name}: ${res.status}`);
        const from = Math.max(0, start - base);
        const to = Math.min(size, end - base + 1);
        if (from === 0 && to === size) await res.body.pipeTo(writable, { preventClose: true });
        else {
          const w = writable.getWriter();
          await w.write(new Uint8Array(await res.arrayBuffer(), from, to - from));
          w.releaseLock();
        }
      }
      await writable.close();
    };
    send().catch((e) => writable.abort(e).catch(() => {}));
    return new Response(readable, { status, headers });
  },
};
