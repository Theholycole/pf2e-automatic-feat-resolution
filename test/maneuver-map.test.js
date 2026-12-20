import test from "node:test";
import assert from "node:assert/strict";
import { maneuverPenalty } from "../scripts/maneuver-map.js";

test("Agile Maneuvers: −4/−8 on maneuvers, −3/−6 with panache and an agile weapon (round 54)", () => {
    const feat = { _stats: { compendiumSource: "Compendium.pf2e.feats-srd.Item.Ba6SLqAghsZgqhua" } };
    const panache = { type: "effect", slug: "panache" };
    assert.equal(maneuverPenalty({ items: [] }, 1), null);
    assert.equal(maneuverPenalty({ items: [feat] }, 1), -4);
    assert.equal(maneuverPenalty({ items: [feat] }, 3), -8);
    assert.equal(maneuverPenalty({ items: [feat, panache] }, 2, { traits: new Set(["agile"]) }), -6);
    assert.equal(maneuverPenalty({ items: [feat, panache] }, 1), -4);
});

// 2026-12-20, Astra's Feat review coverage: each attack number with each panache/agile pairing, and the wrapper passing the feat's number to PF2e.
test("Agile Maneuvers: second and third attack × panache × agile", () => {
    const feat = { _stats: { compendiumSource: "Compendium.pf2e.feats-srd.Item.Ba6SLqAghsZgqhua" } };
    const panache = { type: "effect", slug: "panache" };
    const agile = { traits: new Set(["agile"]) };
    const rows = [[1, false, false, -4], [1, false, true, -4], [1, true, false, -4], [1, true, true, -3], [2, false, false, -8], [2, false, true, -8], [2, true, false, -8], [2, true, true, -6], [3, true, true, -6]];
    for (const [count, hasPanache, isAgile, expected] of rows)
        assert.equal(maneuverPenalty({ items: hasPanache ? [feat, panache] : [feat] }, count, isAgile ? agile : null), expected, `${count} ${hasPanache} ${isAgile}`);
    assert.equal(maneuverPenalty({ items: [feat] }, 0), null, "first attack untouched");
});

test("the wrapped Trip passes −3 on a second attack with panache and an agile weapon; no feat: PF2e's own", async () => {
    const seen = [];
    const trip = { use: (options) => seen.push(options.multipleAttackPenalty) };
    globalThis.game = { pf2e: { actions: { get: (slug) => (slug === "trip" ? trip : null) } } };
    const { registerManeuverMap } = await import("../scripts/maneuver-map.js");
    registerManeuverMap();
    const feat = { _stats: { compendiumSource: "Compendium.pf2e.feats-srd.Item.Ba6SLqAghsZgqhua" } };
    trip.use({ multipleAttackPenalty: 1, actors: [{ items: [feat, { type: "effect", slug: "panache" }] }], item: { traits: new Set(["agile"]) } });
    trip.use({ multipleAttackPenalty: 2, actors: [{ items: [] }] });
    assert.deepEqual(seen, [-3, 2]);
});
