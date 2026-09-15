import { cpSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const pdfjsRoot = path.dirname(require.resolve("pdfjs-dist/package.json"));
const publicRoot = path.join(process.cwd(), "public");

for (const folder of ["standard_fonts", "cmaps", "wasm"]) {
  const from = path.join(pdfjsRoot, folder);
  const to = path.join(publicRoot, folder);
  mkdirSync(path.dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true });
}
