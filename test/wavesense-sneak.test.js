// 2026-12-20, Astra's Feat review 9: Sneak against a shark's precise wavesense uses the same reach check as the scene — dry ground or out of
// range, the sense doesn't cap the result; both in connected water and in range, it does.
import test from "node:test";
import assert from "node:assert/strict";
import { senseCap, sensesThatReach, stealthByObserver } from "../src/plans/skill-actions.js";
import { senseReaches } from "../src/compiler/sense-zones.js";

const shark = [{ type: "wavesense", acuity: "precise", range: 30 }];
const water = { water: true };
const sneak = (zones, feet) => {
    const senses = sensesThatReach(shark, (type) => senseReaches(type, zones));
    return stealthByObserver("sneak", 32, 15, [{ id: "s", dc: 20, state: "observed", cap: senseCap(senses, feet) }])[0].state;
};

test("dry ground: the critical success stands (undetected)", () => assert.equal(sneak({ source: [water], target: [] }, 10), "undetected"));
test("no Senses area at all: wavesense finds nothing", () => assert.equal(sneak({ source: [], target: [] }, 10), "undetected"));
test("both in water, in range: wavesense keeps the sneaker observed", () => assert.equal(sneak({ source: [water], target: [water] }, 10), "observed"));
test("both in water, out of range: undetected", () => assert.equal(sneak({ source: [water], target: [water] }, 60), "undetected"));
test("the live card filters each observer's senses with sense-zones reaches", async () => {
    const { readFileSync } = await import("node:fs");
    assert.match(readFileSync(new URL("../scripts/skill-actions.js", import.meta.url), "utf8"), /sensesThatReach\(sensesOf\(token\.actor\), \(type\) => reaches\(type, token, source\)\)/);
});
