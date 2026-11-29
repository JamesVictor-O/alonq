import { describe, expect, it } from "vitest";
import { parseCount } from "./count";

describe("count-up text", () => {
  it("keeps currency, sign, decimals and grouping", () => {
    const c = parseCount("−$1,234.56")!;
    expect(c.value).toBe(1234.56);
    expect(c.at(0)).toBe("−$0.00");
    expect(c.at(1000.5)).toBe("−$1,000.50");
    expect(c.at(1234.56)).toBe("−$1,234.56");
  });

  it("handles percentages, suffixes and plain counts", () => {
    expect(parseCount("+12.5%")!.at(6.25)).toBe("+6.3%");
    expect(parseCount("2 traders")!.at(1)).toBe("1 traders");
    expect(parseCount("87")!.at(43.4)).toBe("43");
    expect(parseCount("$1.2K")!.at(1.2)).toBe("$1.2K");
  });

  it("doesn't group a number the page didn't group", () => {
    expect(parseCount("1234")!.at(1234)).toBe("1234");
  });

  it("never overshoots the real value", () => {
    expect(parseCount("$5.00")!.at(5.0000001)).toBe("$5.00");
  });

  it("leaves text without a number alone", () => {
    expect(parseCount("Just now")).toBeNull();
    expect(parseCount("—")).toBeNull();
  });
});
