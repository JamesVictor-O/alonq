import { describe, expect, it } from "vitest";
import { followRedirect } from "./follow-redirect";

describe("old follow links", () => {
  it("send a leader to their profile with the copy panel open", () => {
    expect(followRedirect("0xc91e9c4bb87da53623baff446cbbbb9b818fd6ac")).toBe("/traders/0xc91E9c4Bb87DA53623BAfF446cbbBB9b818fD6aC?copy=1");
  });
  it("send everything else to Find traders", () => {
    expect(followRedirect(null)).toBe("/traders");
    expect(followRedirect("not-an-address")).toBe("/traders");
  });
});
