// Builds dist/StremioSync.plugin.js from src/ and assets/: npm ci once, then node build.mjs [--version X.Y.Z]
// The same input gives the same bytes on every system.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { buildSync } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));

// in this order, inside the plugin's function
export const MODULES = [
    "base", "settings", "state", "links", "auth", "clock", "nostr", "player", "host-file", "start", "mpv-shell",
    "controller", "sync", "gap", "card", "away", "speed", "ui", "button", "prefs", "servers", "phone", "tv", "panel",
];

const read = (path) => readFileSync(join(ROOT, path), "utf8").replace(/\r\n?/g, "\n");

// invite lines: a list of short lines
export function inviteLines(path) {
    const list = JSON.parse(read(path));
    const seen = new Set();
    for (const l of list) {
        if (typeof l !== "string" || !l.trim() || l !== l.trim()) throw new Error(`${path}: not a trimmed line: ${JSON.stringify(l)}`);
        if (l.length > 100) throw new Error(`${path}: longer than 100 characters: ${l}`);
        if (/[—·✓]/.test(l)) throw new Error(`${path}: no em dashes, middle dots or checkmarks: ${l}`);
        const k = l.toLowerCase();
        if (seen.has(k)) throw new Error(`${path}: repeated: ${l}`);
        seen.add(k);
    }
    return list;
}

// addons' notice videos: every entry needs its SHA-256, length and size; other fields are kept for later
export function noticeVideos(path) {
    const list = JSON.parse(read(path));
    for (const v of list) {
        if (!/^[0-9a-f]{64}$/.test(v.sha256) || !(v.seconds > 0) || !Number.isInteger(v.bytes) || v.bytes <= 0)
            throw new Error(`${path}: needs sha256, seconds and bytes: ${JSON.stringify(v)}`);
    }
    return list;
}

// a module's source with its assets filled in; INCLUDE_JSON("path", "a b") takes only the fields named
const ASSETS = { "assets/invite-lines.json": inviteLines, "assets/notice-videos.json": noticeVideos };
export function source(name) {
    return read(`src/${name}.js`).replace(/INCLUDE_JSON\("([^"]+)"(?:, "([^"]+)")?\)/g, (_, path, fields) => {
        if (!ASSETS[path]) throw new Error(`no checks for ${path}`);
        const list = ASSETS[path](path);
        return JSON.stringify(fields ? list.map((v) => fields.split(" ").map((f) => v[f])) : list);
    });
}

// all modules in one function, as written (unit tests take parts of it); src/imports.js stays out
export const joined = () => "(function () {\n" + MODULES.map(source).join("") + "})();\n";

export function build(version = "0.0.0") {
    if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error("not a version: " + version);
    const header = read("src/header.js");
    if (!/^ \* @version 0\.0\.0$/m.test(header)) throw new Error("src/header.js needs a ` * @version 0.0.0` line");
    // the libraries src/imports.js names are bundled in, with their license notices at the end
    const out = buildSync({
        stdin: { contents: read("src/imports.js") + joined(), resolveDir: ROOT, sourcefile: "plugin.js" },
        bundle: true, format: "iife", platform: "browser", target: "chrome120", minify: false,
        legalComments: "eof", charset: "utf8", write: false, logLevel: "silent",
    }).outputFiles[0].text;
    // Stremio Enhanced reads the header, so it stays as written
    return header.replace(/^ \* @version 0\.0\.0$/m, " * @version " + version) + out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const i = process.argv.indexOf("--version");
    const version = i > 0 ? process.argv[i + 1] : "0.0.0";
    mkdirSync(join(ROOT, "dist"), { recursive: true });
    writeFileSync(join(ROOT, "dist/StremioSync.plugin.js"), build(version));
    console.log("dist/StremioSync.plugin.js " + version);
}
