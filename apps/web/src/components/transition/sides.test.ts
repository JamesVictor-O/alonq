import { describe, expect, it } from "vitest";
import { crossing, isPlainClick, pathOf, sideOf } from "./sides";

const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false };

describe("page transition sides", () => {
  it("puts the dashboard frame on the app side", () => {
    for (const p of ["/app", "/app/portfolio", "/traders", "/traders/0xabc", "/activity", "/stocks/TSLA", "/vaults/0x1"]) {
      expect(sideOf(p)).toBe("app");
    }
  });

  it("puts the landing page and how-it-works on the site side", () => {
    for (const p of ["/", "/how-it-works", "/#problem", "/apple", "/tradersx"]) expect(sideOf(p)).toBe("site");
  });

  it("ignores query and hash", () => {
    expect(pathOf("/traders?q=ada#top")).toBe("/traders");
    expect(sideOf("/app?x=1")).toBe("app");
  });

  it("names the direction of a crossing, and none within a side", () => {
    expect(crossing("/", "/app")).toBe("up");
    expect(crossing("/how-it-works", "/traders")).toBe("up");
    expect(crossing("/app/portfolio", "/")).toBe("down");
    expect(crossing("/app", "/traders")).toBeNull();
    expect(crossing("/", "/how-it-works")).toBeNull();
  });

  it("leaves new-tab and modified clicks to the browser", () => {
    expect(isPlainClick(click)).toBe(true);
    expect(isPlainClick({ ...click, metaKey: true })).toBe(false);
    expect(isPlainClick({ ...click, ctrlKey: true })).toBe(false);
    expect(isPlainClick({ ...click, button: 1 })).toBe(false);
    expect(isPlainClick(click, "_blank")).toBe(false);
    expect(isPlainClick({ ...click, defaultPrevented: true })).toBe(false);
  });
});
