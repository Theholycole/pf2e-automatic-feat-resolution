// 2026-12-20, Astra's Feat review 12: Wizards+ 1.1.3 moved player-options to wizards-player-options (same IDs). Both find the rule, once.
import test from "node:test";
import assert from "node:assert/strict";
import { aliasOf, rulesFor } from "../src/rules/index.js";

const OLD = "Compendium.pf2e-team-plus-wizards.player-options.Item.";
const NEW = "Compendium.pf2e-team-plus-wizards.wizards-player-options.Item.";
for (const [name, id, selector] of [["Swirled Spine Staff", "ZqyXKGuWl6ztRa98", "crafting"], ["Flick and Point", "umKRKluklpZhXI5u", "initiative"]]) {
    test(`${name}: fresh (new pack) and legacy (old pack) copies get the rule once`, () => {
        for (const uuid of [NEW + id, OLD + id]) {
            const rules = rulesFor({ sourceId: uuid, system: { rules: [] } });
            assert.equal(rules.filter((rule) => rule.selector === selector).length, 1, uuid);
            assert.deepEqual(rulesFor({ sourceId: uuid, system: { rules } }), [], "already on: not again");
        }
    });
}
test("aliases go both ways; other packs have none", () => {
    assert.equal(aliasOf(NEW + "x"), OLD + "x");
    assert.equal(aliasOf(OLD + "x"), NEW + "x");
    assert.equal(aliasOf("Compendium.pf2e.feats-srd.Item.x"), null);
});
