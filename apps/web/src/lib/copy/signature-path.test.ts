import { describe, expect, it } from "vitest";
import { onboardingPrompts, signaturePath } from "./signature-path";

describe("signature path", () => {
  it("batches approve + create into one prompt when the wallet supports EIP-5792", () => {
    const p = signaturePath({ sendCalls: true, permit: true, allowanceCovers: false });
    expect(p).toMatchObject({ kind: "batch", prompts: 1, signatures: 0, button: "Confirm once in your wallet" });
    expect(p.steps).toEqual(["Approve USDG and create vault"]);
  });
  it("uses a free permit signature when the wallet can't batch", () => {
    const p = signaturePath({ sendCalls: false, permit: true, allowanceCovers: false });
    expect(p).toMatchObject({ kind: "permit", prompts: 2, signatures: 1, button: "Confirm 2 steps in your wallet" });
    expect(p.steps).toEqual(["Sign USDG permit (no gas)", "Create vault"]);
  });
  it("falls back to approve then create", () => {
    expect(signaturePath({ sendCalls: false, permit: false, allowanceCovers: false })).toMatchObject({
      kind: "approve",
      prompts: 2,
      steps: ["Approve USDG", "Create vault"],
    });
  });
  it("skips the approval when the allowance already covers it", () => {
    expect(signaturePath({ sendCalls: false, permit: false, allowanceCovers: true })).toMatchObject({ kind: "ready", prompts: 1 });
    expect(signaturePath({ sendCalls: true, permit: false, allowanceCovers: true }).steps).toEqual(["Create vault"]);
  });
  it("names other actions, e.g. adding funds", () => {
    expect(signaturePath({ sendCalls: false, permit: false, allowanceCovers: false }, "Add funds").steps).toEqual(["Approve USDG", "Add funds"]);
  });
  it("counts the whole onboarding", () => {
    const batch = signaturePath({ sendCalls: true, permit: true, allowanceCovers: false });
    const permit = signaturePath({ sendCalls: false, permit: true, allowanceCovers: false });
    expect(onboardingPrompts(batch, { switchNetwork: true, eligibilitySigned: false })).toBe(4); // connect, switch, eligibility, batch
    expect(onboardingPrompts(permit, { switchNetwork: true, eligibilitySigned: false })).toBe(5);
    expect(onboardingPrompts(batch, { switchNetwork: false, eligibilitySigned: true })).toBe(2);
  });
});
