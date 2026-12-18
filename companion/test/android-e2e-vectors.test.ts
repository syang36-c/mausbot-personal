import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("the Android app's E2E vectors", () => {
  it("are a byte-for-byte copy of companion/src/e2e/vectors", () => {
    for (const name of ["v1.json", "v1.sha256"]) {
      expect(readFileSync(`android/core/src/test/resources/e2e/${name}`)).toEqual(readFileSync(`companion/src/e2e/vectors/${name}`));
    }
  });
});
