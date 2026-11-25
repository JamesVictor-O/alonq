import { describe, expect, it } from "vitest";
import { explainTxError, isRejection } from "./tx-errors";

describe("transaction errors", () => {
  it("spots a wallet rejection anywhere in the cause chain", () => {
    expect(isRejection({ name: "TransactionExecutionError", cause: { name: "UserRejectedRequestError" } })).toBe(true);
    expect(isRejection(new Error("User rejected the request."))).toBe(true);
    expect(isRejection(new Error("execution reverted"))).toBe(false);
  });
  it("names the contracts' custom errors", () => {
    expect(explainTxError({ shortMessage: "reverted", cause: { data: { errorName: "LeaderNotListed" } } })).toMatch(/hasn't opted in/);
    expect(explainTxError(new Error('The contract function "createVault" reverted with the following reason: InvalidRules()'))).toMatch(/rejected these rules/);
  });
  it("explains common failures", () => {
    expect(explainTxError(new Error("insufficient funds for gas * price + value"))).toMatch(/Not enough ETH/);
    expect(explainTxError(new Error("Transaction reverted"))).toMatch(/reverted onchain/);
    expect(explainTxError({ shortMessage: "Odd thing." })).toBe("Odd thing.");
  });
});
