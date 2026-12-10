import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const STUDIO_PORT = String(process.env.STUDIO_PORT || "4180");
const forwardArgs = process.argv.slice(2);
let vite = null;
let stopping = false;

const backend = spawn(process.execPath, [path.join(ROOT, "vfx-studio", "server.mjs")], {
  cwd: ROOT,
  env: { ...process.env, PORT: STUDIO_PORT },
  stdio: "inherit",
  windowsHide: true
});

function stopChild(child) {
  if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
}

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  stopChild(vite);
  stopChild(backend);
  setTimeout(() => process.exit(code), 80).unref();
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
backend.on("error", error => {
  console.error("[dev] Failed to start VFX Studio backend:", error.message);
  shutdown(1);
});

// Wait until API routes are ready before serving the UI, preventing the first
// settings refresh from incorrectly reporting every CLI as missing.
let backendReady = false;
for (let attempt = 0; attempt < 60; attempt++) {
  if (backend.exitCode !== null) break;
  try {
    const response = await fetch(`http://127.0.0.1:${STUDIO_PORT}/api/ai/config`, {
      signal: AbortSignal.timeout(500)
    });
    if (response.ok) {
      backendReady = true;
      break;
    }
  } catch {}
  await new Promise(resolve => setTimeout(resolve, 100));
}
if (!backendReady) {
  console.error(`[dev] VFX Studio backend did not become ready on port ${STUDIO_PORT}`);
  shutdown(1);
} else {
  const viteEntry = path.join(ROOT, "node_modules", "vite", "bin", "vite.js");
  vite = spawn(process.execPath, [viteEntry, ...forwardArgs], {
    cwd: ROOT,
    env: { ...process.env, STUDIO_PORT },
    stdio: "inherit",
    windowsHide: true
  });
  vite.on("error", error => {
    console.error("[dev] Failed to start Vite:", error.message);
    shutdown(1);
  });
  vite.on("exit", code => shutdown(code ?? 0));
  backend.on("exit", code => {
    if (!stopping) {
      console.error(`[dev] VFX Studio backend exited (${code ?? 0}); stopping Vite`);
      shutdown(code || 1);
    }
  });
}
