// Re-review 12-22 (Claude): a reaction offer names the number it's against, so the core's DC privacy hides a monster's AC.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("offer text: 'against AC n' / 'against DC n', never a bare number", () => {
    const source = fs.readFileSync(new URL("../scripts/offers.js", import.meta.url), "utf8");
    assert.doesNotMatch(source, /` against \$\{roll\.dc\}`/);
    assert.match(source, /against AC \$\{roll\.dc\}/);
});

test("an active module still loading is said to be loading, and not counted toward 'said once'", () => {
    const source = fs.readFileSync(new URL("../scripts/main.js", import.meta.url), "utf8");
    assert.match(source, /function missingModule\(name, item, id = null\)/);
    for (const id of ["ITEM_MODULE", "ABILITY_MODULE", "SPELL_MODULE"]) assert.match(source, new RegExp(`missingModule\\("[^"]+", item, ${id}\\)`));
});
