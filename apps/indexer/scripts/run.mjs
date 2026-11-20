// `pnpm indexer`: runs `ponder dev` and starts it again if it exits, like a production host would. Ponder shuts
// down on a fatal RPC failure (the public Robinhood RPC times out under load); its RPC cache makes restarts cheap.
// Ctrl+C stops it for good.
import { spawn } from "node:child_process";

let stopping = false;
let restarts = 0;
let child;

function start() {
  child = spawn("pnpm", ["exec", "ponder", "dev", ...process.argv.slice(2)], { stdio: "inherit" });
  child.on("exit", (code, signal) => {
    if (stopping) return process.exit(code ?? 0);
    restarts++;
    const wait = Math.min(60, 5 * restarts);
    console.error(`\n[indexer] ponder exited (${signal ?? `code ${code}`}); restarting in ${wait}s (restart #${restarts})\n`);
    setTimeout(start, wait * 1000);
  });
}

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    stopping = true;
    child?.kill(sig);
  });
}

start();
