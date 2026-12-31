// Collects the app files and cuts them into parts, because one static file on Cloudflare may be 25 MiB at most.
// It takes a file from this Worker's own address when it is already there, so a rebuild needs no other host.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const SELF = "https://hb-pos-files.merijanketote786.workers.dev/";
const { partBytes, files } = JSON.parse(readFileSync(new URL("files.json", import.meta.url), "utf8"));
const out = new URL("parts/", import.meta.url);
rmSync(out, { recursive: true, force: true });
mkdirSync(out);

for (const [name, f] of Object.entries(files)) {
  let data = null;
  for (const url of [SELF + name, f.from]) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = Buffer.from(await res.arrayBuffer());
      const sum = createHash("sha256").update(body).digest("hex");
      if (body.length !== f.size || sum !== f.sha256) throw new Error("not the expected file");
      data = body;
      console.log(`${name}: taken from ${new URL(url).host}`);
      break;
    } catch (e) {
      console.log(`${name}: ${new URL(url).host}: ${e.message}`);
    }
  }
  if (!data) throw new Error(`${name} could not be collected; the published files stay as they are`);
  for (let i = 0; i * partBytes < data.length; i++) writeFileSync(new URL(`${name}.${i}.part`, out), data.subarray(i * partBytes, (i + 1) * partBytes));
}
