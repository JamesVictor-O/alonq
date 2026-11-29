// `pnpm indexer`: runs `ponder dev` and keeps it running, like a production host would.
// - If Ponder exits (a fatal RPC failure; the public Robinhood RPC times out under load), it starts it again.
// - If a build fails ("Build failed", e.g. the network dropped and an RPC couldn't be reached), `ponder dev` doesn't
//   exit: it waits for a file save. So once the RPC hosts resolve again, this touches ponder.config.ts to reload it.
// Its RPC cache makes restarts and reloads cheap. Ctrl+C stops it for good.
import { spawn } from "node:child_process";
import { lookup } from "node:dns/promises";
import { utimesSync } from "node:fs";
import { fileURLToPath } from "node:url";

const CONFIG = fileURLToPath(new URL("../ponder.config.ts", import.meta.url));
const host = (url, fallback) => {
  try {
    return new URL(url).hostname;
  } catch {
    return fallback;
  }
};
// The hosts Ponder needs at startup (first URL of each chain's RPC).
const HOSTS = [
  host(process.env.PONDER_RPC_URL_4663?.split(",")[0], "rpc.mainnet.chain.robinhood.com"),
  host(process.env.PONDER_RPC_URL_84532?.split(",")[0], "sepolia.base.org"),
  host(process.env.PONDER_RPC_URL_5318007, "lasna-rpc.rnk.dev"),
];

let stopping = false;
let restarts = 0;
let recovering = false;
let failures = 0; // build failures since Ponder last served; backs the reloads off
let child;

const log = (msg) => process.stderr.write(`\n[indexer] ${msg}\n`);
const online = async () => (await Promise.allSettled(HOSTS.map((h) => lookup(h)))).every((r) => r.status === "fulfilled");

/** After "Build failed": wait until the network is back, then reload Ponder by touching its config. */
async function recover() {
  if (recovering) return;
  recovering = true;
  log("build failed; reloading once the RPC hosts are reachable again");
  failures++;
  while (!stopping && !(await online())) await new Promise((r) => setTimeout(r, 10_000));
  // Reachable DNS doesn't mean a healthy provider: back off so a down RPC isn't hammered (15s, 30s, … 5 min).
  await new Promise((r) => setTimeout(r, Math.min(300, 15 * failures) * 1000));
  if (stopping) return;
  const now = new Date();
  utimesSync(CONFIG, now, now);
  log("network is back; reloading");
  recovering = false;
}

function pipe(from, to) {
  let tail = "";
  from.on("data", (chunk) => {
    to.write(chunk);
    // Lines can split across chunks: keep the last partial line for the match.
    const text = tail + chunk.toString();
    if (/Started returning 200 responses|Completed backfill/.test(text)) failures = 0;
    if (/Build failed/.test(text)) {
      void recover();
      tail = ""; // don't match the same line again on the next chunk
    } else tail = text.slice(-200);
  });
}

function start() {
  child = spawn("pnpm", ["exec", "ponder", "dev", ...process.argv.slice(2)], {
    stdio: ["inherit", "pipe", "pipe"],
    env: { ...process.env, FORCE_COLOR: process.env.FORCE_COLOR ?? "1" },
  });
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on("exit", (code, signal) => {
    if (stopping) return process.exit(code ?? 0);
    restarts++;
    const wait = Math.min(60, 5 * restarts);
    log(`ponder exited (${signal ?? `code ${code}`}); restarting in ${wait}s (restart #${restarts})`);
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
