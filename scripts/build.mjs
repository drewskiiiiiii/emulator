// Builds dist/: the app from src/ plus EmulatorJS (scripts + mGBA and melonDS cores) from npm,
// and a service worker that precaches all of it for offline play.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const EJS_VERSION = "4.2.3";
const CORES = ["mgba", "melonds"];
// Threaded cores need COOP/COEP headers, which GitHub Pages can't send, so only these variants are shipped.
const CORE_VARIANTS = ["-wasm.data", "-legacy-wasm.data"];

const root = path.resolve(import.meta.dirname, "..");
const dist = path.join(root, "dist");
const cache = path.join(root, ".cache");

function fetchPackage(name) {
  const dir = path.join(cache, `${name}-${EJS_VERSION}`);
  if (!fs.existsSync(path.join(dir, "package"))) {
    fs.mkdirSync(dir, { recursive: true });
    const out = execFileSync("npm", ["pack", `@emulatorjs/${name}@${EJS_VERSION}`, "--silent", "--pack-destination", dir], { encoding: "utf8" });
    const tgz = path.join(dir, out.trim().split("\n").pop());
    execFileSync("tar", ["xzf", tgz, "-C", dir]);
    fs.rmSync(tgz);
  }
  return path.join(dir, "package");
}

fs.rmSync(dist, { recursive: true, force: true });
fs.cpSync(path.join(root, "src"), dist, { recursive: true });

// EmulatorJS scripts. The npm package has no minified bundle, so concatenate the sources in the
// order loader.js would load them; loader.js then finds emulator.min.js and skips the per-file path.
const ejs = path.join(fetchPackage("emulatorjs"), "data");
const data = path.join(dist, "emulatorjs", "data");
fs.mkdirSync(path.join(data, "cores", "reports"), { recursive: true });
fs.cpSync(path.join(ejs, "loader.js"), path.join(data, "loader.js"));
fs.cpSync(path.join(ejs, "version.json"), path.join(data, "version.json"));
fs.cpSync(path.join(ejs, "compression"), path.join(data, "compression"), { recursive: true });
const loaderSrc = fs.readFileSync(path.join(ejs, "loader.js"), "utf8");
const scripts = JSON.parse(loaderSrc.match(/const scripts = (\[[^\]]*\])/)[1].replace(/,\s*\]/, "]"));
fs.writeFileSync(path.join(data, "emulator.min.js"), scripts.map(f => fs.readFileSync(path.join(ejs, "src", f), "utf8")).join("\n;\n"));
fs.cpSync(path.join(ejs, "emulator.css"), path.join(data, "emulator.min.css"));

for (const core of CORES) {
  const pkg = fetchPackage(`core-${core}`);
  for (const v of CORE_VARIANTS) fs.cpSync(path.join(pkg, core + v), path.join(data, "cores", core + v));
  fs.cpSync(path.join(pkg, "reports", `${core}.json`), path.join(data, "cores", "reports", `${core}.json`));
}

// Service worker precache list + a version that changes whenever any shipped file changes.
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name !== "sw.js") files.push(path.relative(dist, p).split(path.sep).join("/"));
  }
})(dist);
files.sort();
const hash = createHash("sha256");
for (const f of files) hash.update(f).update(fs.readFileSync(path.join(dist, f)));
const version = hash.digest("hex").slice(0, 12);
const swPath = path.join(dist, "sw.js");
fs.writeFileSync(swPath, fs.readFileSync(swPath, "utf8")
  .replace('"__VERSION__"', JSON.stringify(version))
  .replace("[/*__PRECACHE__*/]", JSON.stringify(["./", ...files], null, 1)));

console.log(`Built dist/ (${files.length} files, version ${version})`);
