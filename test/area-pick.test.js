// 2026-12-20, Astra's Feat review 5: Terrifying Howl's "each enemy within 30 feet" — measured on the acting token's scene, with level and height;
// an empty area stays empty; "on the ground" from the level's floor; offers and reminders share the measure.
import test from "node:test";
import assert from "node:assert/strict";
import { pickArea } from "../scripts/area-pick.js";
import { areaOf } from "../src/compiler/area-targets.js";
import { groundOf, sameLevel, tokenDistance } from "../scripts/token-distance.js";

const levels = new Map([["ground", { id: "ground", elevation: { bottom: 0, top: 10 } }], ["upper", { id: "upper", elevation: { bottom: 20, top: 40 } }]]);
const scene = (id = "s1") => ({ id, grid: { size: 100, distance: 5 }, levels, tokens: [] });
const S = scene();
const token = (name, sq, { parent = S, disposition = -1, elevation = 0, level = null, width = 1, hp = 10, hidden = false } = {}) => {
    const doc = { name, x: sq[0] * 100, y: sq[1] * 100, width, height: width, elevation, level, disposition, hidden, parent, actor: { name, hitPoints: { value: hp }, dimensions: { height: 5 * width } } };
    parent.tokens.push(doc);
    return doc;
};
const howl = areaOf("each enemy within 30 feet");
const names = (docs) => docs.map((doc) => doc.name).sort();

test("adjacent foe in; 60 feet overhead, another level, another scene and an ally out; a hidden foe in range stays in", () => {
    S.tokens.length = 0;
    const me = token("Howler", [5, 5], { disposition: 1, level: "ground" });
    token("Adjacent", [6, 5], { level: "ground" });
    token("Overhead", [5, 5], { elevation: 60 });
    token("Upstairs", [6, 6], { level: "upper", elevation: 20 });
    token("Hidden", [7, 5], { hidden: true });
    token("Ally", [5, 6], { disposition: 1 });
    token("Down", [4, 5], { hp: 0 });
    const other = scene("s2");
    token("Elsewhere", [5, 5], { parent: other });
    assert.deepEqual(names(pickArea(howl, me)), ["Adjacent", "Hidden"]);
});

test("no one in range: empty, never another selected foe", () => {
    S.tokens.length = 0;
    const me = token("Howler", [0, 0], { disposition: 1 });
    token("Far", [20, 0]);
    assert.deepEqual(pickArea(howl, me), []);
});

test("height counts with the three axes; a Medium creature directly overhead at 15 feet is 15 feet away (PF2e's count), at 35 it's out", () => {
    S.tokens.length = 0;
    const me = token("Howler", [5, 5], { disposition: 1 });
    const near = token("Near", [5, 5], { elevation: 15 });
    const high = token("High", [5, 5], { elevation: 35 });
    assert.equal(tokenDistance(me, near), 15);
    assert.equal(tokenDistance(me, high), 35);
    assert.deepEqual(names(pickArea(areaOf("each enemy within 30 feet"), me)), ["Near"]);
});

test("on the ground: a raised floor's own bottom, not scene zero; a flyer above it is out; stairs between levels measured by height", () => {
    S.tokens.length = 0;
    const me = token("Howler", [5, 5], { disposition: 1, level: "upper", elevation: 20 });
    token("Standing", [6, 5], { level: "upper", elevation: 20 });
    token("Flying", [7, 5], { level: "upper", elevation: 30 });
    const ground = areaOf("each enemy on the ground within 30 feet");
    assert.equal(groundOf(S.tokens[1]), 20);
    assert.deepEqual(names(pickArea(ground, me)), ["Standing"]);
    S.tokens.length = 0;
    const low = token("Low", [5, 5], { disposition: 1 });
    const stairs = token("Stairs", [6, 5], { elevation: 10 });
    assert.equal(tokenDistance(low, stairs), 10);
    assert.equal(sameLevel(low, stairs), true);
});

test("offers, reminders, retaliation and skill actions measure with the shared helper, not canvas centers", async () => {
    const { readFileSync } = await import("node:fs");
    for (const file of ["main.js", "offers.js", "reminders.js", "retaliation.js", "skill-actions.js"]) {
        const text = readFileSync(new URL(`../scripts/${file}`, import.meta.url), "utf8");
        assert.match(text, /token-distance\.js|area-pick\.js/, file);
        assert.doesNotMatch(text, /measurePath\(\[a\.center, b\.center\]\)|measurePath\(\[targetToken\.object\.center/, file);
    }
});

// Astra's 418870e recheck: an area feat with no token to measure from is refused with a notice, never the recorded or selected targets.
test("main.js: an area with no measurable source returns after a notice, before the recorded targets", async () => {
    const { readFileSync } = await import("node:fs");
    const text = readFileSync(new URL("../scripts/main.js", import.meta.url), "utf8");
    const at = text.indexOf("pickArea(area, sourceDoc");
    const refuse = text.indexOf("if (area) {", at);
    const recorded = text.indexOf("return play(item, plan, sourceToken, new Set(targets))", at);
    assert.ok(at > 0 && refuse > at && recorded > refuse);
    assert.match(text.slice(refuse, refuse + 300), /notifications\?\.warn[\s\S]*return;/);
});
