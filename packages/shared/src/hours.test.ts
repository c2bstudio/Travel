import { describe, expect, it } from "vitest";
import { openAt } from "./hours";

// Tuesday 2026-12-22, India time
const at = (time: string) => new Date(`2026-12-22T${time}:00+05:30`);

describe("openAt", () => {
  it("reads daily, weekday, split, closed and overnight hours", () => {
    expect(openAt("24/7", at("03:00"))).toBe(true);
    expect(openAt("Mo-Su 09:00-22:00", at("09:00"))).toBe(true);
    expect(openAt("Mo-Su 09:00-22:00", at("22:00"))).toBe(false);
    expect(openAt("09:00-13:00,16:00-20:00", at("14:00"))).toBe(false);
    expect(openAt("Mo-Fr 09:00-17:00; Tu off", at("10:00"))).toBe(false);
    expect(openAt("Sa,Su 10:00-18:00", at("12:00"))).toBe(false);
    expect(openAt("Mo,PH 18:00-02:00", at("01:00"))).toBe(true); // Monday night runs into Tuesday
    expect(openAt("Mo-Su 08:00-00:00", at("23:59"))).toBe(true);
    expect(openAt("Fr-Mo 09:00-17:00", at("10:00"))).toBe(false);
  });

  it("lets a later rule cancel an overnight spill", () => {
    expect(openAt("Mo 18:00-02:00; Tu 18:00-22:00", at("01:00"))).toBe(false);
    expect(openAt("Mo 18:00-02:00; Tu off", at("01:00"))).toBe(false);
    expect(openAt("Mo-Su,PH 09:00-17:00", at("10:00"))).toBe(true);
    // open on holidays too: outside those days the answer is unknown during the hours, closed after them
    expect(openAt("Mo,PH 09:00-17:00", at("10:00"))).toBeUndefined();
    expect(openAt("Mo,PH 09:00-17:00", at("20:00"))).toBe(false);
    expect(openAt("Mo,PH 09:00-17:00; Mo,PH 09:00-12:00", at("14:00"))).toBe(false);
    expect(openAt("Mo,PH 09:00-17:00; 09:00-12:00", at("14:00"))).toBe(false);
  });

  it("says unknown rather than guess", () => {
    for (const spec of [undefined, "", "sunrise-sunset", "Dec-Mar 09:00-17:00", "Mo-Su 9-5", "09:00+", "  ", ";", "Mo-Su 09:00-17:00; PH off", "Mo-Fr 09:00-18:00; Sa sunrise-sunset", "Mo-Su 25:00-26:00", "call ahead"]) {
      expect(openAt(spec, at("10:00")), String(spec)).toBeUndefined();
    }
  });
});
