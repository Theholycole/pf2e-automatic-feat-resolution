// 2026-12-20, Astra's Feat review 10: enter silent A, enter silent B, leave A → still deafened (now B's); leave B → not; both orders; a
// deafened from elsewhere is never taken.
import test from "node:test";
import assert from "node:assert/strict";
import { handOver } from "../src/compiler/sense-zones.js";

const A = { uuid: "A", silent: true, deafens: true, conditions: [] };
const B = { uuid: "B", silent: true, deafens: true, conditions: [] };
const blind = { uuid: "C", silent: false, conditions: ["blinded"] };

test("leaving A while in B hands deafened to B; leaving the last drops it", () => {
    assert.deepEqual(handOver([{ id: "d", slug: "deafened" }], [B]), { keep: [{ id: "d", to: "B" }], drop: [] });
    assert.deepEqual(handOver([{ id: "d", slug: "deafened" }], []), { keep: [], drop: ["d"] });
});
test("another area that doesn't give it doesn't keep it; a silent area that doesn't deafen neither", () => {
    assert.deepEqual(handOver([{ id: "d", slug: "deafened" }], [blind, { ...B, deafens: false }]), { keep: [], drop: ["d"] });
});

// The live path, with a scene of two silent regions and an actor.
test("live removeConditions: both orders, and a pre-existing deafened stays", async () => {
    const items = new Map();
    const actor = { uuid: "Actor.x", itemTypes: { get condition() { return [...items.values()]; } },
        async createEmbeddedDocuments(_, list) { for (const data of list) items.set(data._id ?? `c${items.size}`, { id: data._id ?? `c${items.size}`, slug: data.slug, flags: data.flags }); },
        async updateEmbeddedDocuments(_, list) { for (const change of list) items.get(change._id).flags["pf2e-automatic-feat-resolution"].senseArea = change["flags.pf2e-automatic-feat-resolution.senseArea"]; },
        async deleteEmbeddedDocuments(_, ids) { for (const id of ids) items.delete(id); } };
    const inside = new Set();
    const behavior = (uuid) => ({ uuid, type: "pf2e-automatic-feat-resolution.senses", disabled: false, system: { silent: true, deafens: true, conditions: [] } });
    const region = (uuid) => { const b = behavior(uuid); const r = { behaviors: [b], tokens: { has: () => inside.has(uuid) } }; b.parent = r; return r; };
    const regions = [region("A"), region("B")];
    const token = { actor, document: { parent: { regions } } };
    token.document.actor = actor;
    let BehaviorClass;
    Object.assign(globalThis, {
        foundry: { data: { regionBehaviors: { RegionBehaviorType: class {} } }, utils: { mergeObject: (a, b) => ({ ...a, ...b }) }, data2: null },
        CONFIG: { RegionBehavior: { dataModels: {}, typeLabels: {}, typeIcons: {} } },
        game: { users: { activeGM: { isSelf: true } }, pf2e: { ConditionManager: { getCondition: (slug) => ({ toObject: () => ({ slug }) }) } } }
    });
    globalThis.foundry.data.fields = new Proxy({}, { get: () => class { constructor() {} } });
    const mod = await import("../scripts/sense-zones.js");
    mod.registerSenseZones?.();
    BehaviorClass = globalThis.CONFIG.RegionBehavior.dataModels["pf2e-automatic-feat-resolution.senses"];
    assert.ok(BehaviorClass?.events?.tokenExit, "the Senses behavior registered");
    const fire = async (name, uuid) => {
        const b = regions.find((r) => r.behaviors[0].uuid === uuid).behaviors[0];
        if (name === "tokenEnter") inside.add(uuid); else inside.delete(uuid);
        await BehaviorClass.events[name].call(Object.assign(Object.create(b.system), b.system, { parent: b }), { data: { token } });
    };
    const deaf = () => actor.itemTypes.condition.filter((item) => item.slug === "deafened");
    for (const [first, second] of [["A", "B"], ["B", "A"]]) {
        await fire("tokenEnter", first); await fire("tokenEnter", second);
        await fire("tokenExit", first);
        assert.equal(deaf().length, 1, `still deafened in ${second}`);
        await fire("tokenExit", second);
        assert.equal(deaf().length, 0);
    }
    items.set("own", { id: "own", slug: "deafened", flags: {} });
    await fire("tokenEnter", "A"); await fire("tokenExit", "A");
    assert.equal(deaf().length, 1, "the deafened from elsewhere stays");
});

// Astra's 418870e recheck: two linked tokens of one actor in silent A; the first leaving keeps deafened while the twin is in A; both orders.
test("live: a same-actor twin still in the area keeps deafened; the last out drops it", async () => {
    const items = new Map();
    const actor = { uuid: "Actor.y", itemTypes: { get condition() { return [...items.values()]; } },
        async createEmbeddedDocuments(_, list) { for (const data of list) items.set(`c${items.size}`, { id: `c${items.size}`, slug: data.slug, flags: data.flags }); },
        async updateEmbeddedDocuments(_, list) { for (const change of list) items.get(change._id).flags["pf2e-automatic-feat-resolution"].senseArea = change["flags.pf2e-automatic-feat-resolution.senseArea"]; },
        async deleteEmbeddedDocuments(_, ids) { for (const id of ids) items.delete(id); } };
    const b = { uuid: "A2", type: "pf2e-automatic-feat-resolution.senses", disabled: false, system: { silent: true, deafens: true, conditions: [] } };
    const inA = new Set();
    const region = { behaviors: [b], tokens: { has: (doc) => inA.has(doc) } };
    b.parent = region;
    const scene = { regions: [region], tokens: [] };
    const one = { id: "one", actor, parent: scene, actorLink: true }, two = { id: "two", actor, parent: scene, actorLink: true };
    scene.tokens.push(one, two);
    const Behavior = globalThis.CONFIG.RegionBehavior.dataModels["pf2e-automatic-feat-resolution.senses"];
    const fire = async (name, doc) => {
        if (name === "tokenEnter") inA.add(doc); else inA.delete(doc);
        await Behavior.events[name].call(Object.assign(Object.create(b.system), b.system, { parent: b }), { data: { token: doc } });
    };
    const deaf = () => actor.itemTypes.condition.filter((item) => item.slug === "deafened").length;
    for (const [first, second] of [[one, two], [two, one]]) {
        await fire("tokenEnter", first); await fire("tokenEnter", second);
        assert.equal(deaf(), 1);
        await fire("tokenExit", first);
        assert.equal(deaf(), 1, "the twin is still inside");
        await fire("tokenExit", second);
        assert.equal(deaf(), 0);
    }
});
