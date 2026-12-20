import test from "node:test";
import assert from "node:assert/strict";

import { GROWTH_FEATS, SPECIALIZATIONS, SPECIALIZED, STAGES, growthChoices, growthOf } from "../src/plans/companion-growth.js";

test("companion growth: every feat once, a known stage", () => {
    const seen = new Set();
    for (const each of GROWTH_FEATS) {
        assert.match(each.uuid, /^Compendium\.[\w-]+\.[\w-]+\.Item\.[A-Za-z0-9]{16}$/, each.name);
        assert.ok(!seen.has(each.uuid), each.name);
        seen.add(each.uuid);
        assert.ok(STAGES[each.stage], each.name);
    }
    assert.equal(GROWTH_FEATS.length, 37);
});

test("companion growth: the choices", () => {
    const mature = growthOf("Compendium.pf2e.feats-srd.Item.tpkJXDpSuGznfzGJ");
    assert.deepEqual(growthChoices(mature), STAGES.mature);
    assert.equal(growthChoices(growthOf("Compendium.pf2e.feats-srd.Item.U52NMdeSNbjSSRHE")).length, 2);
    const specialized = growthOf("Compendium.pf2e.feats-srd.Item.Fai5VMyrtOrYC5JL");
    assert.deepEqual(growthChoices(specialized, []), [SPECIALIZED]);
    const again = growthChoices(specialized, [SPECIALIZED, SPECIALIZATIONS[0]]);
    assert.equal(again.length, SPECIALIZATIONS.length - 1);
    assert.ok(!again.includes(SPECIALIZATIONS[0]));
    assert.ok(growthOf("Compendium.pf2e.feats-srd.Item.cTR67ZKDD1EKntXw").construct);
    assert.equal(growthOf("nope"), null);
});

// 2026-12-20, Astra's Feat review coverage: the companion's item not created (refused) → a warning, no "gains" line, nothing left.
test("companion growth live: creation returns nothing → warned, no chat line", async () => {
    const UUID = "Compendium.pf2e.feats-srd.Item.tpkJXDpSuGznfzGJ";
    const hooks = {}, warnings = [], chats = [];
    const master = { id: "M", type: "character", name: "Ranger", items: new Map() };
    const companion = { id: "C", type: "npc", name: "Wolf", flags: { "pf2e-automatic-feat-resolution": { master: "M" } }, system: { traits: { value: ["minion"] } }, traits: new Set(["minion"]),
        itemTypes: { class: [{ slug: "animal-companion", name: "Animal Companion" }] }, items: Object.assign([], { map: Array.prototype.map }),
        async createEmbeddedDocuments() { return []; }, async deleteEmbeddedDocuments() { throw new Error("nothing to delete"); } };
    Object.assign(globalThis, {
        Hooks: { on: (key, fn) => (hooks[key] = fn) },
        ui: { notifications: { warn: (text) => warnings.push(text), info: (text) => warnings.push(text) } },
        ChatMessage: { create: async (data) => chats.push(data), getWhisperRecipients: () => [] },
        fromUuid: async (uuid) => ({ name: uuid.endsWith(UUID.slice(-16)) ? "Mature Animal Companion" : "Mature", toObject: () => ({ name: "Mature", type: "action", system: {} }) }),
        foundry: { utils: { escapeHTML: (text) => String(text) }, applications: { api: {} } },
        game: { user: { isGM: true, isActiveGM: true }, users: Object.assign([], { activeGM: null }), actors: [master, companion] }
    });
    const { registerCompanionGrowth } = await import("../scripts/companion-growth.js");
    registerCompanionGrowth();
    const feat = { id: "F", type: "feat", name: "Mature Animal Companion", sourceId: UUID, actor: master };
    master.items.set("F", feat);
    hooks.createItem(feat, {}, "u");
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(chats.length, 0);
    assert.ok(warnings.some((text) => /wasn't created/.test(text)), warnings.join(" | "));
});
