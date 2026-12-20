// 2026-12-20, Astra's Feat review 6: a given item shared by two feats stays until the last goes; a feat removed while its item is made leaves
// no orphan; PF2e's own or a hand-added copy is never taken; old single-source flags still read.
import test from "node:test";
import assert from "node:assert/strict";

const UUID = "Compendium.pf2e.actionspf2e.Item.castaspellxxxxxx";
const MODULE_ID = "pf2e-automatic-feat-resolution";
let hooks, actor, pending;

function makeActor() {
    const items = new Map();
    let n = 0;
    const self = {
        id: "A1", uuid: "Actor.A1", type: "character", name: "Hero",
        items: Object.assign(items, {
            find: (fn) => [...items.values()].find(fn), filter: (fn) => [...items.values()].filter(fn), some: (fn) => [...items.values()].some(fn)
        }),
        async createEmbeddedDocuments(_, list) {
            if (pending) await pending;
            return list.map((data) => { const item = doc(self, { ...data, id: data.id ?? `I${++n}` }); items.set(item.id, item); return item; });
        },
        async deleteEmbeddedDocuments(_, ids) { for (const id of ids) items.delete(id); }
    };
    self.itemTypes = { spellcastingEntry: [] };
    return self;
}
function doc(owner, data) {
    const item = { ...data, actor: owner, sourceId: data._stats?.compendiumSource ?? null,
        async update(changes) { for (const [key, value] of Object.entries(changes)) { const path = key.split("."); let at = item; for (const part of path.slice(0, -1)) at = at[part] ??= {}; at[path.at(-1)] = value; } } };
    return item;
}
const featHtml = `<p>You gain the @UUID[${UUID}]{Cast a Spell} action.</p>`;
async function addFeat(id) {
    const feat = doc(actor, { id, type: "feat", name: id, system: { description: { value: featHtml }, rules: [] } });
    actor.items.set(id, feat);
    await hooks.createItem(feat);
    return feat;
}
async function removeFeat(feat) { actor.items.delete(feat.id); await hooks.deleteItem(feat); }
const given = () => actor.items.filter((item) => item.sourceId === UUID);

async function setup() {
    hooks = {};
    actor = makeActor();
    pending = null;
    Object.assign(globalThis, {
        Hooks: { on: (key, fn) => (hooks[key] = (item) => fn(item)) },
        ui: { notifications: { info() {}, warn() {} } },
        fromUuid: async (uuid) => (uuid === UUID ? { toObject: () => ({ name: "Cast a Spell", type: "action", system: {} }) } : null),
        game: { user: { isGM: true, isActiveGM: true }, users: Object.assign([], { activeGM: null }), actors: Object.assign([], { get: (id) => (id === actor.id ? actor : null) }) }
    });
    const { registerGrants } = await import(`../scripts/grants.js?${Math.random()}`);
    registerGrants();
    // (The hooks fire and forget; the test awaits their work.)
    const wrap = (name) => { const fn = hooks[name]; hooks[name] = async (item) => { fn(item); await new Promise((resolve) => setTimeout(resolve, 20)); }; };
    wrap("createItem"); wrap("deleteItem");
}

test("two feats, one item: removing either first keeps it; removing both takes it", async () => {
    for (const order of [["Minor Magic", "Wizard Dedication"], ["Wizard Dedication", "Minor Magic"]]) {
        await setup();
        const minor = await addFeat("Minor Magic");
        const wizard = await addFeat("Wizard Dedication");
        assert.equal(given().length, 1);
        assert.deepEqual(given()[0].flags[MODULE_ID].grantedBy.sources.map((each) => each.item), ["Minor Magic", "Wizard Dedication"]);
        const byName = { "Minor Magic": minor, "Wizard Dedication": wizard };
        await removeFeat(byName[order[0]]);
        assert.equal(given().length, 1, `kept after removing ${order[0]}`);
        await removeFeat(byName[order[1]]);
        assert.equal(given().length, 0);
    }
});

test("a feat removed while its item is being made leaves no orphan", async () => {
    await setup();
    let open;
    pending = new Promise((resolve) => (open = resolve));
    const feat = doc(actor, { id: "Minor Magic", type: "feat", name: "Minor Magic", system: { description: { value: featHtml }, rules: [] } });
    actor.items.set(feat.id, feat);
    const creating = hooks.createItem(feat);
    await new Promise((resolve) => setTimeout(resolve, 5));
    actor.items.delete(feat.id);
    hooks.deleteItem(feat);
    open();
    await creating;
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(given().length, 0);
});

test("PF2e's own or a hand-added copy is never taken; an old single-source flag still counts", async () => {
    await setup();
    actor.items.set("native", doc(actor, { id: "native", type: "action", name: "Cast a Spell", _stats: { compendiumSource: UUID } }));
    const minor = await addFeat("Minor Magic");
    assert.equal(given().length, 1);
    await removeFeat(minor);
    assert.equal(given().length, 1, "the hand-added copy stays");
    await setup();
    const wizard = await addFeat("Wizard Dedication");
    const old = given()[0];
    old.flags[MODULE_ID].grantedBy = { actor: "A1", item: "Wizard Dedication" };
    const minor2 = await addFeat("Minor Magic");
    assert.deepEqual(old.flags[MODULE_ID].grantedBy.sources.map((each) => each.item), ["Wizard Dedication", "Minor Magic"]);
    await removeFeat(wizard);
    assert.equal(given().length, 1);
    await removeFeat(minor2);
    assert.equal(given().length, 0);
});

test("creation refused (nothing made): no source left behind, a later feat still gives it", async () => {
    await setup();
    const create = actor.createEmbeddedDocuments;
    actor.createEmbeddedDocuments = async () => [];
    await addFeat("Minor Magic");
    assert.equal(given().length, 0);
    actor.createEmbeddedDocuments = create;
    await addFeat("Wizard Dedication");
    assert.equal(given().length, 1);
});

// Astra's 418870e recheck: the second feat's source write vetoed (null) or thrown → the shared action stays when the first feat goes, and
// goes with the last.
for (const how of ["veto", "throw"]) {
    test(`second source write ${how}: the action stays while a giving feat remains, goes with the last; the GM is warned`, async () => {
        await setup();
        const warned = [];
        globalThis.ui.notifications.warn = (text) => warned.push(text);
        const minor = await addFeat("Minor Magic");
        given()[0].update = how === "veto" ? async () => null : async () => { throw new Error("refused"); };
        const wizard = await addFeat("Wizard Dedication");
        assert.ok(warned.some((text) => /couldn't record/.test(text)));
        await removeFeat(minor);
        assert.equal(given().length, 1, "Wizard Dedication still gives it");
        await removeFeat(wizard);
        assert.equal(given().length, 0);
    });
}
