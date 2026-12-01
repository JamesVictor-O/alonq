/** Wallet and contract errors in plain words. Pure, so it's tested without a wallet. */

type ViemishError = {
  name?: string;
  shortMessage?: string;
  message?: string;
  details?: string;
  cause?: unknown;
  data?: { errorName?: string };
};

const NAMED: Record<string, string> = {
  InvalidRules: "The vault rejected these rules. Check each one is within its limits.",
  LeaderNotListed: "This trader hasn't opted in to be copied, so a vault can't follow them.",
  AlreadyFollowing: "This vault already follows a trader.",
  NotFollowing: "This vault isn't following that trader.",
  NotOwner: "Only the vault's owner can do this. Switch to the wallet that created it.",
  ERC20InsufficientBalance: "Your wallet doesn't have enough USDG for this.",
  ERC20InsufficientAllowance: "The USDG approval is lower than the amount. Approve again and retry.",
  SafeERC20FailedOperation: "The USDG transfer failed.",
  BadSignature: "Your eligibility signature doesn't match this version of ALONQ. Go back and sign it again.",
  Expired: "Your eligibility signature has expired. Go back and sign it again.",
  WrongTerms: "The terms changed since you signed. Go back and sign the current ones.",
  NotEligible: "This wallet isn't eligible to open a vault.",
};

function* chain(e: unknown): Generator<ViemishError> {
  let cur: unknown = e;
  for (let i = 0; cur && typeof cur === "object" && i < 8; i++) {
    yield cur as ViemishError;
    cur = (cur as ViemishError).cause;
  }
}

/** True when the person declined in their wallet: not a failure, nothing was sent. */
export function isRejection(e: unknown): boolean {
  for (const c of chain(e)) {
    if (c.name === "UserRejectedRequestError") return true;
    if (/user (rejected|denied)|rejected the request|request rejected|denied transaction/i.test(c.message ?? "")) return true;
  }
  return false;
}

/** A readable reason for a failed transaction. */
export function explainTxError(e: unknown): string {
  for (const c of chain(e)) {
    const name = c.data?.errorName;
    if (name && NAMED[name]) return NAMED[name];
  }
  const text = [...chain(e)].map((c) => `${c.shortMessage ?? ""} ${c.details ?? ""} ${c.message ?? ""}`).join(" ");
  for (const [name, why] of Object.entries(NAMED)) if (text.includes(name)) return why;
  if (/insufficient funds/i.test(text)) return "Not enough ETH in your wallet to pay for gas.";
  if (/nonce/i.test(text)) return "Your wallet's transaction count is out of sync. Reset it in your wallet, then retry.";
  if (/timeout|timed out/i.test(text)) return "The network didn't answer in time. Retry in a moment.";
  // A failed simulation (eth_estimateGas / eth_call) never reached the chain; only a mined failure did.
  if (/estimate ?gas|eth_call|simulat|execution reverted/i.test(text) && !/receipt|reverted onchain|status.*0x0/i.test(text)) {
    return "Your wallet's check of this transaction failed, so nothing was sent. Nothing changed; you can retry.";
  }
  if (/reverted/i.test(text)) return "The transaction was reverted onchain. Nothing changed; you can retry.";
  const first = [...chain(e)][0];
  return first?.shortMessage ?? first?.message?.split("\n")[0] ?? "Something went wrong.";
}
