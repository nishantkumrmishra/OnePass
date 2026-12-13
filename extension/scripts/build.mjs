import { build as esbuild, context as esbuildContext } from "esbuild";
import { build as viteBuild } from "vite";
import fs from "node:fs";
import path from "node:path";

const rootDir = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const watchMode = args.includes("--watch");
const targetArg = args.find((a) => a.startsWith("--target="))?.split("=")[1];

const targets =
  targetArg === "chrome" || targetArg === "firefox"
    ? [targetArg]
    : ["chrome", "firefox"];

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, dstPath);
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function buildManifest(target) {
  const basePath = path.join(rootDir, "manifest.base.json");
  const base = JSON.parse(fs.readFileSync(basePath, "utf8"));

  if (target === "chrome") {
    return {
      ...base,
      background: {
        service_worker: "background.js",
      },
      minimum_chrome_version: "114",
    };
  }

  return {
    ...base,
    background: {
      scripts: ["background.js"],
    },
    browser_specific_settings: {
      gecko: {
        id: "onepass-vault@nishantkumrmishra.github.io",
        strict_min_version: "109.0",
        data_collection_permissions: {
          required: ["none"],
        },
      },
    },
  };
}

async function bundleScripts(target, outDir) {
  const common = {
    bundle: true,
    minify: !watchMode,
    sourcemap: watchMode ? "inline" : false,
    target: target === "chrome" ? ["chrome114"] : ["firefox109"],
    format: "iife",
    define: {
      __EXT_TARGET__: JSON.stringify(target),
    },
  };

  if (watchMode) {
    const bgCtx = await esbuildContext({
      ...common,
      entryPoints: [path.join(rootDir, "src/background/index.ts")],
      outfile: path.join(outDir, "background.js"),
    });
    const csCtx = await esbuildContext({
      ...common,
      entryPoints: [path.join(rootDir, "src/content/index.ts")],
      outfile: path.join(outDir, "content.js"),
    });
    const fidoContentCtx = await esbuildContext({
      ...common,
      entryPoints: [path.join(rootDir, "src/content/fido2-content.ts")],
      outfile: path.join(outDir, "fido2-content.js"),
    });
    const fidoPageCtx = await esbuildContext({
      ...common,
      entryPoints: [path.join(rootDir, "src/content/fido2-page.ts")],
      outfile: path.join(outDir, "fido2-page.js"),
    });
    await Promise.all([
      bgCtx.watch(),
      csCtx.watch(),
      fidoContentCtx.watch(),
      fidoPageCtx.watch(),
    ]);
    return;
  }

  await Promise.all([
    esbuild({
      ...common,
      entryPoints: [path.join(rootDir, "src/background/index.ts")],
      outfile: path.join(outDir, "background.js"),
    }),
    esbuild({
      ...common,
      entryPoints: [path.join(rootDir, "src/content/index.ts")],
      outfile: path.join(outDir, "content.js"),
    }),
    esbuild({
      ...common,
      entryPoints: [path.join(rootDir, "src/content/fido2-content.ts")],
      outfile: path.join(outDir, "fido2-content.js"),
    }),
    esbuild({
      ...common,
      entryPoints: [path.join(rootDir, "src/content/fido2-page.ts")],
      outfile: path.join(outDir, "fido2-page.js"),
    }),
  ]);
}

async function buildTarget(target) {
  const outDir = path.join(rootDir, "dist", target);
  if (!watchMode && fs.existsSync(outDir)) {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
  fs.mkdirSync(outDir, { recursive: true });

  // 1. Copy public assets (icons)
  const publicDir = path.join(rootDir, "public");
  if (fs.existsSync(publicDir)) {
    copyDir(publicDir, outDir);
  }

  // 2. Write browser-specific manifest.json
  const manifest = buildManifest(target);
  fs.writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
    "utf8",
  );

  // 3. Build popup via Vite
  process.env.ONEPASS_EXT_TARGET = target;
  await viteBuild({
    configFile: path.join(rootDir, "vite.config.ts"),
    mode: watchMode ? "development" : "production",
    logLevel: "warn",
  });

  // 4. Bundle background & content scripts as self-contained IIFE files
  await bundleScripts(target, outDir);

  console.log(`[OnePass Extension] Built ${target} -> ${path.relative(rootDir, outDir)}`);
}

async function main() {
  for (const target of targets) {
    await buildTarget(target);
  }
  if (watchMode) {
    console.log("[OnePass Extension] Watching background & content scripts (popup built once).");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
