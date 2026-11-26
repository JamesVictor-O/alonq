/**
 * How a vault is created (or funded) with the fewest wallet prompts, and what the Review button says about it.
 * Pure, so the choice is tested without a wallet:
 * - batch: the wallet supports EIP-5792 (wallet_sendCalls): approve (if needed) + createVault in one popup;
 * - permit: USDG supports EIP-2612 and the factory has createVaultWithPermit: a free signature, then one
 *   transaction (two prompts, one of them gasless);
 * - approve: an approval transaction, then the create transaction;
 * - ready: the allowance already covers it: one transaction.
 */

export type PathKind = "batch" | "permit" | "approve" | "ready";

export type PathInputs = {
  /** The wallet answered wallet_getCapabilities: it can take wallet_sendCalls. */
  sendCalls: boolean;
  /** USDG supports EIP-2612 and the target takes a permit (createVaultWithPermit). Never for adding funds. */
  permit: boolean;
  /** The existing USDG allowance already covers the amount. */
  allowanceCovers: boolean;
};

export type SignaturePath = {
  kind: PathKind;
  /** Wallet prompts the user will see for this action. */
  prompts: number;
  /** Of which signatures (no gas). */
  signatures: number;
  /** The steps, in order, as the progress list names them. */
  steps: string[];
  /** The Review button. */
  button: string;
};

const button = (prompts: number) => (prompts === 1 ? "Confirm once in your wallet" : `Confirm ${prompts} steps in your wallet`);

export function signaturePath(i: PathInputs, action = "Create vault"): SignaturePath {
  if (i.sendCalls) {
    return { kind: "batch", prompts: 1, signatures: 0, steps: [i.allowanceCovers ? action : `Approve USDG and ${action.toLowerCase()}`], button: button(1) };
  }
  if (i.allowanceCovers) return { kind: "ready", prompts: 1, signatures: 0, steps: [action], button: button(1) };
  if (i.permit) return { kind: "permit", prompts: 2, signatures: 1, steps: ["Sign USDG permit (no gas)", action], button: button(2) };
  return { kind: "approve", prompts: 2, signatures: 0, steps: ["Approve USDG", action], button: button(2) };
}

/**
 * Prompts for the whole onboarding, for the summary and the docs: connect, an optional network switch, the
 * eligibility signature (once per wallet and terms version), then the create path.
 */
export function onboardingPrompts(p: SignaturePath, o: { switchNetwork: boolean; eligibilitySigned: boolean }) {
  return 1 + (o.switchNetwork ? 1 : 0) + (o.eligibilitySigned ? 0 : 1) + p.prompts;
}
