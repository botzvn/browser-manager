import ts from "typescript";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { cp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";

const packageDir = fileURLToPath(new URL("../", import.meta.url));
const excludedDirectories = new Set(["__tests__", "tests", "scripts"]);
const sourceExtensions = new Set([".js", ".mjs", ".cjs", ".ts", ".mts", ".cts"]);


function isRuntimeArtifactFile(fileName) {
  if (fileName === ".build-ready.json" || fileName.endsWith(".map")) return false;
  if (fileName.endsWith(".d.ts") || fileName.endsWith(".d.mts") || fileName.endsWith(".d.cts")) return false;
  return true;
}


function appendDirRuntimeHash(hash, prefix, rootDir, currentDir = rootDir) {
  if (!existsSync(currentDir)) return;

  const entries = readdirSync(currentDir, { withFileTypes: true }).sort((left, right) =>
    left.name.localeCompare(right.name),
  );

  for (const entry of entries) {
    if (entry.name.startsWith(".") && entry.name !== ".botzvn-plugin") continue;
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      appendDirRuntimeHash(hash, prefix, rootDir, fullPath);
    } else if (entry.isFile() && isRuntimeArtifactFile(entry.name)) {
      const relPosix = path.relative(rootDir, fullPath).split(path.sep).join("/");
      hash.update(`${prefix}:${relPosix}\0`);
      hash.update(readFileSync(fullPath));
      hash.update("\0");
    }
  }
}


function computeRuntimeArtifactHash(stageDir) {
  const hash = crypto.createHash("sha256");
  appendDirRuntimeHash(hash, "core", stageDir);
  return hash.digest("hex");
}


async function copyResources(sourceDir, outputDir) {
  for (const entry of await readdir(sourceDir, { withFileTypes: true })) {
    const source = path.join(sourceDir, entry.name);
    const output = path.join(outputDir, entry.name);
    if (entry.isDirectory()) {
      if (!excludedDirectories.has(entry.name)) await copyResources(source, output);
    } else if (entry.isFile()) {
      const extension = path.extname(entry.name);
      const shouldCopyMissingJavaScript = extension === ".js" && !existsSync(output);
      if (shouldCopyMissingJavaScript || !sourceExtensions.has(extension)) {
        await mkdir(outputDir, { recursive: true });
        await cp(source, output);
      }
    }
  }
}


function formatDiagnostics(diagnostics) {
  return ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: (fileName) => fileName,
    getCurrentDirectory: () => packageDir,
    getNewLine: () => "\n",
  });
}


async function buildBackend() {
  const workDir = path.join(packageDir, ".test-artifacts/typescript-build");
  const stageDir = path.join(workDir, "staging");
  const previousDir = path.join(workDir, "previous");
  const distDir = path.join(packageDir, "dist");
  const lockDir = path.join(workDir, "lock");

  await mkdir(workDir, { recursive: true });
  if (existsSync(lockDir)) {
    let owner;
    try {
      owner = JSON.parse(readFileSync(path.join(lockDir, "owner.json"), "utf8"));
    } catch {
      throw new Error("Backend build lock has no valid owner; inspect and remove the lock after confirming no build is running.");
    }
    if (!Number.isInteger(owner.pid) || owner.pid <= 0) throw new Error("Invalid backend build lock owner.");
    try {
      process.kill(owner.pid, 0);
      throw new Error("Backend build already running; retry when it finishes.");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
    rmSync(lockDir, { recursive: true, force: true });
  }

  mkdirSync(lockDir);
  writeFileSync(path.join(lockDir, "owner.json"), JSON.stringify({ pid: process.pid }));

  try {
    await rm(stageDir, { recursive: true, force: true });
    const configPath = path.join(packageDir, "tsconfig.build.json");
    const config = ts.readConfigFile(configPath, ts.sys.readFile);
    if (config.error) throw new Error(`TypeScript configuration failed:\n${formatDiagnostics([config.error])}`);

    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, packageDir, { outDir: stageDir }, configPath);
    if (parsed.errors.length > 0) throw new Error(`TypeScript configuration failed:\n${formatDiagnostics(parsed.errors)}`);

    const program = ts.createProgram(parsed.fileNames, parsed.options);
    const diagnostics = ts.getPreEmitDiagnostics(program);
    if (diagnostics.length > 0) throw new Error(`TypeScript compilation failed:\n${formatDiagnostics(diagnostics)}`);

    const emitted = program.emit();
    if (emitted.emitSkipped) throw new Error("TypeScript compilation failed: emit skipped.");

    await copyResources(path.join(packageDir, "src"), stageDir);

    const existingReadyPath = path.join(distDir, ".build-ready.json");
    let previousReadyRaw = null;
    let previousReadyStat = null;
    let previousRuntimeHash = null;
    if (existsSync(existingReadyPath)) {
      try {
        previousReadyStat = statSync(existingReadyPath);
        previousReadyRaw = readFileSync(existingReadyPath, "utf8");
        const parsedReady = JSON.parse(previousReadyRaw);
        if (parsedReady && typeof parsedReady.runtimeHash === "string") {
          previousRuntimeHash = parsedReady.runtimeHash;
        }
      } catch {
        previousReadyRaw = null;
        previousReadyStat = null;
        previousRuntimeHash = null;
      }
    }

    const nextRuntimeHash = computeRuntimeArtifactHash(stageDir);
    const stageReadyPath = path.join(stageDir, ".build-ready.json");

    const runtimeUnchanged = Boolean(
      previousRuntimeHash &&
        previousRuntimeHash === nextRuntimeHash &&
        previousReadyRaw !== null &&
        previousReadyStat !== null,
    );

    if (runtimeUnchanged) {
      writeFileSync(stageReadyPath, previousReadyRaw, "utf8");
      utimesSync(stageReadyPath, previousReadyStat.atime, previousReadyStat.mtime);
    } else {
      await writeFile(
        stageReadyPath,
        JSON.stringify({ completedAt: new Date().toISOString(), runtimeHash: nextRuntimeHash }),
      );
    }

    rmSync(previousDir, { recursive: true, force: true });
    let hadPrevious = false;
    try {
      renameSync(distDir, previousDir);
      hadPrevious = true;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }

    try {
      renameSync(stageDir, distDir);
    } catch (error) {
      if (hadPrevious) renameSync(previousDir, distDir);
      throw error;
    }

    rmSync(previousDir, { recursive: true, force: true });
    process.stdout.write(`[backend] Built ${parsed.fileNames.length} source files into ${distDir}\n`);
  } finally {
    rmSync(stageDir, { recursive: true, force: true });
    rmSync(lockDir, { recursive: true, force: true });
  }
}


if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildBackend().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
