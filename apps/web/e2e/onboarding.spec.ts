import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/**
 * A fresh wallet (test ETH for gas only) from "connect" to "vault live", then a real leader trade copied by the
 * vault, then pause and withdraw. Base Sepolia + Reactive Lasna, with the dev-only test wallet (lib/e2e-wallet.ts)
 * standing in for a browser extension. Every wallet prompt is counted on window.__alonqPrompts.
 *
 * Env: LEADER (the dev leader's address), CONTRACTS_DIR (for the leader's trade via forge), E2E_SHOTS.
 */
const SHOTS = process.env.E2E_SHOTS ?? "./e2e/shots";
const LEADER = process.env.LEADER!;
const CONTRACTS = process.env.CONTRACTS_DIR ?? "../../contracts";
mkdirSync(SHOTS, { recursive: true });

let n = 0;
const shot = async (page: Page, name: string) => {
  n++;
  await page.screenshot({ path: `${SHOTS}/${String(n).padStart(2, "0")}-${name}.png`, fullPage: false });
};
const times: Record<string, number> = {};
const mark = (k: string) => (times[k] = Date.now());

test("fresh wallet → vault live → copied → pause → withdraw", async ({ page }) => {
  mark("start");
  await page.goto("/app");
  await expect(page.getByRole("heading", { name: "Connect your wallet" })).toBeVisible();
  await shot(page, "not-connected");

  // Connect
  await page.getByRole("button", { name: "Connect wallet" }).first().click();
  await page.getByText("E2E test wallet").click({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Add funds to start" })).toBeVisible();
  mark("connected");
  await shot(page, "connected-needs-funds");

  // Fund (testnet: mint test USDG)
  await page.getByRole("button", { name: "Add funds", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Add funds", exact: true })).toBeVisible();
  await shot(page, "fund-sheet");
  await page.getByRole("button", { name: /Get \$500\.00 test USDG/ }).click();
  await expect(page.getByText(/Arrived:/)).toBeVisible({ timeout: 120_000 });
  await shot(page, "funds-arrived");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Add funds" })).toBeHidden();
  mark("funded");

  // Find the trader (paste their address in the top bar search)
  const search = page.getByLabel("Find a trader by address, ENS name or handle");
  await search.fill(LEADER);
  await search.press("Enter");
  await expect(page.getByRole("button", { name: "Copy this trader" })).toBeEnabled({ timeout: 90_000 });
  await shot(page, "trader-profile");
  await page.getByRole("button", { name: "Copy this trader" }).click();

  // Eligibility (once per wallet)
  await page.getByLabel("Country you live in").selectOption("DE");
  await page.getByText(/I.m not a U\.S\. person/).click();
  await page.getByText(/read the/).click();
  await shot(page, "eligibility");
  await page.getByRole("button", { name: "Sign and continue" }).click();

  // Amount
  await page.locator("#vault-amount").fill("20");
  await shot(page, "amount");
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  // Rules
  await expect(page.getByText("Set your rules")).toBeVisible();
  await shot(page, "rules");
  await page.getByRole("button", { name: "Review", exact: true }).click();

  // Review → one confirmation (or two, without batching)
  const confirm = page.getByRole("button", { name: /Confirm (once|\d steps) in your wallet/ });
  await expect(confirm).toBeEnabled();
  await shot(page, "review");
  mark("confirm");
  await confirm.click();
  await expect(page.getByText("Your vault is live")).toBeVisible({ timeout: 180_000 });
  await expect(page.locator("li", { hasText: "Listening for" }).getByText("confirmed")).toBeAttached({ timeout: 120_000 });
  mark("listening");
  await shot(page, "vault-live-checklist");
  await page.getByRole("link", { name: "Go to vault" }).click();
  await expect(page.getByRole("heading", { name: "Listening" })).toBeVisible({ timeout: 60_000 });
  await shot(page, "vault-page-listening");

  // The leader trades; Reactive Network copies it into the vault.
  execSync("ACTION=buy USD=300 forge script script/DevTrade.s.sol --rpc-url $BASE_SEPOLIA_RPC --broadcast", {
    cwd: CONTRACTS,
    stdio: "ignore",
    shell: "/bin/bash",
    env: { ...process.env },
  });
  mark("leaderTraded");
  await expect(async () => {
    await page.reload();
    await expect(page.getByText(/^Copied: bought/).first()).toBeVisible({ timeout: 10_000 });
  }).toPass({ timeout: 6 * 60_000, intervals: [15_000] });
  mark("copiedRow");
  await shot(page, "copied-row");

  // Pause
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(page.getByText(/Paused: no new buys/)).toBeVisible({ timeout: 120_000 });
  await shot(page, "paused");

  // Withdraw
  await page.getByRole("button", { name: "Stop and withdraw" }).click();
  await expect(page.getByRole("heading", { name: "Stop and withdraw?" })).toBeVisible();
  await shot(page, "withdraw-preview");
  await page.getByRole("button", { name: "Confirm once in your wallet" }).click();
  await expect(page.getByRole("heading", { name: "Vault closed" })).toBeVisible({ timeout: 180_000 });
  mark("withdrawn");
  await shot(page, "withdrawn");

  const prompts = await page.evaluate(() => JSON.parse(sessionStorage.getItem("alonq.e2e.prompts") ?? "[]"));
  writeFileSync(`${SHOTS}/run.json`, JSON.stringify({ prompts, times }, null, 2));
});
