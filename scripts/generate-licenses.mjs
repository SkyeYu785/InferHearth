// Regenerates the dependency sections of THIRD_PARTY_LICENSES.md.
// Requires cargo-about: `cargo install cargo-about --locked --features cli`.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const documentPath = path.join(root, "THIRD_PARTY_LICENSES.md");
const workDir = mkdtempSync(path.join(tmpdir(), "inferhearth-licenses-"));

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} exited with code ${result.status}`);
  }
}

function splice(document, marker, content) {
  const pattern = new RegExp(
    `(<!-- BEGIN GENERATED ${marker} -->)[\\s\\S]*?(<!-- END GENERATED ${marker} -->)`,
  );
  if (!pattern.test(document)) {
    throw new Error(`Missing generated block "${marker}" in THIRD_PARTY_LICENSES.md`);
  }
  return document.replace(
    pattern,
    (_match, begin, end) => `${begin}\n${content.trim()}\n${end}`,
  );
}

try {
  const rustOutput = path.join(workDir, "rust.md");
  run("cargo", [
    "about",
    "generate",
    "--manifest-path",
    "src-tauri/Cargo.toml",
    "--output-file",
    rustOutput,
    "--fail",
    "src-tauri/about.hbs",
  ]);

  const javascriptOutput = path.join(workDir, "javascript.txt");
  run(process.execPath, [
    path.join(root, "node_modules", "generate-license-file", "bin", "generate-license-file"),
    "--config",
    ".glf.json",
    "--output",
    javascriptOutput,
    "--overwrite",
    "--ci",
  ]);

  let document = readFileSync(documentPath, "utf8").replace(/\r\n/g, "\n");
  document = splice(document, "RUST DEPENDENCIES", readFileSync(rustOutput, "utf8"));
  document = splice(
    document,
    "JAVASCRIPT DEPENDENCIES",
    readFileSync(javascriptOutput, "utf8"),
  );
  writeFileSync(documentPath, `${document.trimEnd()}\n`);
  console.log("Updated THIRD_PARTY_LICENSES.md");
} finally {
  rmSync(workDir, { force: true, recursive: true });
}
