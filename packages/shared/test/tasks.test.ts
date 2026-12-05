import { describe, expect, it } from "vitest";
import { TASK_MAX_MS, dailyPriceDeadline, taskHasTimeFor } from "../src";

describe("scheduled task budget (#271)", () => {
  it("gives the price refresh a deadline that leaves time for the steps that follow", () => {
    // Au début : le plafond, loin de la durée maximale.
    expect(dailyPriceDeadline(0)).toBe(150_000);
    expect(dailyPriceDeadline(5_000)).toBe(150_000);
    // Un deuxième compte, plus tard : ce qui reste une fois gardé le temps des autres étapes et de la fin.
    expect(dailyPriceDeadline(100_000)).toBe(95_000);
    // Quel que soit le moment, relevé + étapes suivantes + fin tiennent dans la durée maximale.
    for (let elapsed = 0; elapsed < TASK_MAX_MS; elapsed += 5_000) {
      const deadline = dailyPriceDeadline(elapsed);
      if (deadline !== null) expect(elapsed + deadline + 75_000 + 30_000).toBeLessThanOrEqual(TASK_MAX_MS);
    }
  });

  it("does not start an account when too little time is left", () => {
    expect(dailyPriceDeadline(165_000)).toBe(30_000);
    expect(dailyPriceDeadline(166_000)).toBeNull();
    expect(dailyPriceDeadline(290_000)).toBeNull();
  });

  it("tells whether a bounded step still fits", () => {
    expect(taskHasTimeFor(200_000, 50_000)).toBe(true);
    expect(taskHasTimeFor(235_000, 50_000)).toBe(true);
    expect(taskHasTimeFor(236_000, 50_000)).toBe(false);
  });
});
