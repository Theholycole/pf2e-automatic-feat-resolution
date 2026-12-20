// 2026-12-20, Astra's Feat review 11: two custom timed effects with no source ID don't replace each other; the same item refreshes its own;
// two copies of one compendium feat still refresh each other.
import test from "node:test";
import assert from "node:assert/strict";
import { applyFeatEffect, sameEffectSource } from "../scripts/effects.js";

test("identity: custom items apart, same item and same source together, legacy id still matches", () => {
    const a = { id: "a", uuid: "Actor.x.Item.a", sourceId: null }, b = { id: "b", uuid: "Actor.x.Item.b", sourceId: null };
    assert.equal(sameEffectSource({ item: "a", itemUuid: a.uuid, source: null }, b), false);
    assert.equal(sameEffectSource({ item: "a", itemUuid: a.uuid, source: null }, a), true);
    assert.equal(sameEffectSource({ item: "a", source: null }, a), true, "an Effect from before uuids were kept");
    assert.equal(sameEffectSource({ item: "q", source: "Compendium.pf2e.feats-srd.Item.z" }, { id: "r", sourceId: "Compendium.pf2e.feats-srd.Item.z" }), true);
});

test("live: timer A then B on one actor keeps both; A again refreshes only A", async () => {
    const effects = [];
    let n = 0;
    const actor = { name: "Hero", level: 3, uuid: "Actor.x", itemTypes: { effect: effects },
        async createEmbeddedDocuments(_, list) { const made = list.map((data) => ({ ...data, id: `e${++n}` })); effects.push(...made); return made; },
        async deleteEmbeddedDocuments(_, ids) { for (const id of ids) effects.splice(effects.findIndex((each) => each.id === id), 1); } };
    Object.assign(globalThis, { ChatMessage: { create() {}, getSpeaker: () => ({}) }, game: { time: { worldTime: 0 }, combat: null }, foundry: { utils: { deepClone: (value) => structuredClone(value) } } });
    const item = (id) => ({ id, uuid: `Actor.x.Item.${id}`, sourceId: null, name: id, img: "", actor });
    const plan = (name) => ({ timer: true, effect: { name, rules: [], duration: { value: 1, unit: "minutes" } } });
    await applyFeatEffect(item("A"), plan("A"));
    await applyFeatEffect(item("B"), plan("B"));
    assert.deepEqual(effects.map((each) => each.name), ["Effect: A", "Effect: B"]);
    await applyFeatEffect(item("A"), plan("A"));
    assert.deepEqual(effects.map((each) => each.name).sort(), ["Effect: A", "Effect: B"]);
    assert.equal(effects.length, 2);
});
