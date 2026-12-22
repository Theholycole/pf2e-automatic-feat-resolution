// (2026-12-20, Astra's Feat review 2–4, from its medicine.mjs, skill-replay.mjs and offers.mjs.) One card, two views or two clients:
// applied once; refused, cancelled or nothing done gives it back; a second view shows it done.
import base from "node:test";
import assert from "node:assert/strict";

const NAMES = ["game", "Hooks", "canvas", "ChatMessage", "fromUuidSync", "ui", "CONFIG", "foundry"];
const test = (name, fn) => base(name, async (t) => {
    const saved = Object.fromEntries(NAMES.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    try { await fn(t); } finally { for (const key of NAMES) { if (saved[key]) Object.defineProperty(globalThis, key, saved[key]); else delete globalThis[key]; } }
});
const ID = "pf2e-automatic-feat-resolution";
const tick = () => new Promise((resolve) => setImmediate(resolve));
const settle20 = async () => { for (let i = 0; i < 20; i++) await tick(); };
// A message whose update writes flag paths, as Foundry's does (a "-=" key deletes).
const messageOf = (id, flags) => {
    const message = { id, flags, whisper: [], getFlag: (scope, key) => message.flags?.[scope]?.[key], isOwner: true, async update(data) {
        await tick();
        for (const [path, value] of Object.entries(data)) {
            const parts = path.split(".");
            let at = message;
            for (const part of parts.slice(0, -1)) at = at[part] ??= {};
            const last = parts.at(-1);
            if (last.startsWith("-=")) delete at[last.slice(2)];
            else at[last] = value;
        }
    } };
    return message;
};
const setGlobals = (extra = {}) => {
    const gm = { id: "gm", isGM: true, isSelf: true, name: "GM" };
    const users = Object.assign([gm, { id: "p", isGM: false }], { activeGM: gm, get: (id) => users.find((user) => user.id === id) });
    Object.assign(globalThis, { ui: { notifications: { warn() {}, info() {}, error() {} } }, CONFIG: { queries: {} }, game: { users, user: gm, messages: new Map(), time: { worldTime: 0 }, modules: { get: () => ({ active: true }) }, ...extra } });
    return gm;
};

const { settle, isSettled } = await import("../scripts/settle.js");

test("two presses at once run it once; the second is told it's done or under way", async () => {
    setGlobals();
    const message = messageOf("m", {});
    game.messages.set("m", message);
    let runs = 0;
    const run = async () => { runs++; await tick(); return { ok: true }; };
    const [a, b] = await Promise.all([settle(message, "use", run), settle(message, "use", run)]);
    assert.equal(runs, 1);
    assert.ok([a?.refused, b?.refused].includes("pending") || [a?.refused, b?.refused].includes("done"));
    assert.equal(isSettled(message, "use"), true);
    assert.equal((await settle(message, "use", run)).refused, "done");
});

test("refused or cancelled gives it back; a throw too", async () => {
    setGlobals();
    const message = messageOf("m", {});
    game.messages.set("m", message);
    assert.deepEqual(await settle(message, "use", async () => ({ retry: true })), { retry: true });
    assert.equal(isSettled(message, "use"), false);
    await assert.rejects(settle(message, "use", async () => { throw new Error("boom"); }), /boom/);
    assert.equal(message.flags[ID]?.settled?.use?.status, "open");
    let runs = 0;
    await settle(message, "use", async () => { runs++; });
    assert.equal(runs, 1);
});

test("with no GM connected nothing runs", async () => {
    setGlobals();
    game.users.activeGM = null;
    let runs = 0;
    await assert.rejects(settle(messageOf("m", {}), "use", async () => { runs++; }), /no GM/);
    assert.equal(runs, 0);
});

test("Battle Medicine: two views heal once; removing the immunity doesn't let the old card heal again; an immune patient gets none", async () => {
    setGlobals();
    const hooks = {};
    const posts = [];
    const hp = { value: 10, max: 60 };
    const effects = [];
    const healer = { uuid: "H", name: "Healer", isOwner: true, testUserPermission: () => true };
    const patient = { isOwner: true, name: "Patient", itemTypes: { effect: effects }, system: { attributes: { hp } }, update: async (data) => { await tick(); hp.value = data["system.attributes.hp.value"]; }, createEmbeddedDocuments: async (_kind, docs) => effects.push(...docs) };
    const token = { actor: patient, uuid: "token", document: { uuid: "token" } };
    Object.assign(globalThis, { Hooks: { on: (key, fn) => (hooks[key] = fn) }, canvas: { tokens: { get: () => token } }, ChatMessage: { getSpeaker() {}, create: async (data) => { const made = messageOf(`m${posts.length}`, data.flags ?? {}); Object.assign(made, { content: data.content, whisper: data.whisper ?? [] }); posts.push(made); game.messages.set(made.id, made); return made; } }, fromUuidSync: (key) => (key === "H" ? healer : token) });
    game.actors = new Map([["H", healer]]);
    const { registerWorkbench } = await import("../scripts/workbench.js");
    registerWorkbench({});
    hooks.createChatMessage({ id: "check", flavor: "Battle Medicine", flags: { treat_wounds_battle_medicine: { id: "token", healerId: "H", healing: 10 } } });
    await settle20();
    const card = posts[0];
    const render = () => { const button = { addEventListener(_type, fn) { this.click = () => fn({ preventDefault() {} }); } }; hooks.renderChatMessageHTML(card, { querySelector: () => button }); return button; };
    const [a, b] = [render(), render()];
    a.click(); b.click();
    await settle20();
    assert.equal(hp.value, 20);
    assert.equal(effects.length, 1);
    effects.length = 0;
    const again = render();
    assert.equal(again.disabled, true, "a fresh view shows it done");
    // (A second roll for the same healer while immune: nothing.)
    effects.push({ flags: { [ID]: { immunity: { what: "Battle Medicine", healer: "H" }, source: "other" } } });
    hooks.createChatMessage({ id: "check2", flavor: "Battle Medicine", flags: { treat_wounds_battle_medicine: { id: "token", healerId: "H", healing: 10 } } });
    await settle20();
    const second = posts.at(-1);
    const button = { addEventListener(_type, fn) { this.click = () => fn({ preventDefault() {} }); } };
    hooks.renderChatMessageHTML(second, { querySelector: () => button });
    button.click();
    await settle20();
    assert.equal(hp.value, 20);
});

test("First Aid: two views raise wounded once; a patient no longer dying gets nothing", async () => {
    setGlobals();
    const hooks = {};
    let dying = 1;
    let wounded = 0;
    const patient = { isOwner: true, name: "Hero", hitPoints: { value: 0 }, decreaseCondition: async () => { await tick(); dying = 0; }, increaseCondition: async (slug) => { if (slug === "wounded") wounded++; }, hasCondition: (slug) => (slug === "dying" ? dying > 0 : slug === "unconscious") };
    Object.assign(globalThis, { Hooks: { on: (key, fn) => (hooks[key] = fn), once() {} }, canvas: { tokens: { placeables: [] } }, ChatMessage: { getSpeaker() {}, create: async () => null }, fromUuidSync: () => ({ actor: patient }), foundry: { utils: { deepClone: structuredClone, hasProperty: () => false } } });
    const { registerSkillActions } = await import("../scripts/skill-actions.js");
    registerSkillActions();
    const message = messageOf("fa", { [ID]: { skillAction: { kind: "first-aid", target: "T", result: { dying: "remove" } } } });
    game.messages.set("fa", message);
    const draw = () => { let click; hooks.renderChatMessageHTML(message, { querySelectorAll: (key) => (key.includes("-skill") ? [{ dataset: {}, addEventListener: (_type, fn) => (click = fn) }] : []) }); return () => click({ preventDefault() {} }); };
    const [a, b] = [draw(), draw()];
    a(); b();
    await settle20();
    assert.deepEqual([dying, wounded], [0, 1]);
    const other = messageOf("fb", { [ID]: { skillAction: { kind: "first-aid", target: "T", result: { dying: "remove" } } } });
    game.messages.set("fb", other);
    let click;
    hooks.renderChatMessageHTML(other, { querySelectorAll: (key) => (key.includes("-skill") ? [{ dataset: {}, addEventListener: (_type, fn) => (click = fn) }] : []) });
    click({ preventDefault() {} });
    await settle20();
    assert.equal(wounded, 1);
});

// (2026-12-20, Astra's batch-7 review 3–4, from its offers.mjs: Drink of my Foes once per Strike across cards, with the Barrow's Edge only;
// a blind Strike's follow-up to GMs only; one daily use across two cards.)
test("Drink of my Foes: two cards for one Barrow's Edge hit heal once; another weapon gets none; a blind Strike's card is the GMs'", async () => {
    setGlobals();
    const hooks = {};
    const posts = [];
    const DRINK = "Compendium.pf2e.actionspf2e.Item.vZwa0PZLQvm3X5ME";
    const hp = { value: 10, max: 60, temp: 0 };
    const actor = { uuid: "Actor.hero", type: "character", name: "Hero", isOwner: true, system: { attributes: { hp } }, testUserPermission: () => true, update: async (data) => { await tick(); hp.value = data["system.attributes.hp.value"]; }, itemTypes: { feat: [], action: [] } };
    const drink = { uuid: "Actor.hero.Item.drink", name: "Drink of my Foes", actor, _stats: { compendiumSource: DRINK }, system: {} };
    const docs = new Map([[actor.uuid, actor], [drink.uuid, drink], ["Scene.s.Token.foe", { uuid: "Scene.s.Token.foe", actor: { name: "Foe" }, hidden: false }]]);
    Object.assign(globalThis, { Hooks: { on: (key, fn) => (hooks[key] = fn) }, canvas: { tokens: { placeables: [] } }, fromUuidSync: (key) => docs.get(key) ?? null, fromUuid: async (key) => docs.get(key) ?? null,
        ChatMessage: { getSpeaker() {}, create: async (data) => { const made = messageOf(`c${posts.length}`, data.flags ?? {}); Object.assign(made, { content: data.content, whisper: data.whisper ?? [] }); posts.push(made); game.messages.set(made.id, made); return made; } } });
    const { afterStrikeCard, onOfferMessage, registerOffers } = await import("../scripts/offers.js");
    registerOffers();
    const strike = async (id, weapon, { blind = false } = {}) => {
        const attack = messageOf(id, { pf2e: { context: { type: "attack-roll", outcome: "success", options: ["action:strike", "item:id:w"], target: { token: "Scene.s.Token.foe" } } } });
        Object.assign(attack, { actor, item: { id: "w", name: weapon }, blind, rolls: [{ total: 25 }] });
        game.messages.set(id, attack);
        await onOfferMessage(attack);
        const damage = messageOf(`${id}d`, { pf2e: { context: { type: "damage-roll", options: ["action:strike", "item:id:w"], target: { token: "Scene.s.Token.foe" } } } });
        Object.assign(damage, { actor, item: { id: "w", name: weapon }, blind, rolls: [{ total: 20 }] });
        await onOfferMessage(damage);
    };
    const press = (card) => { let click; hooks.renderChatMessageHTML(card, { querySelectorAll: () => [{ dataset: {}, addEventListener: (_type, fn) => (click = fn), set disabled(_v) {}, get disabled() { return false; } }] }); return click({ preventDefault() {} }); };
    await strike("s1", "Barrow's Edge");
    await afterStrikeCard(drink);
    await afterStrikeCard(drink);
    const cards = posts.filter((post) => post.flags?.[ID]?.offer);
    assert.equal(cards.length, 2);
    await Promise.all(cards.map(press));
    await settle20();
    assert.equal(hp.value, 20, "healed once for one Strike");
    await strike("s2", "Longsword");
    const before = posts.length;
    await afterStrikeCard(drink);
    assert.match(posts.at(-1).content, /not the weapon it needs/);
    assert.equal(posts.length, before + 1);
    await strike("s3", "Barrow's Edge", { blind: true });
    await afterStrikeCard(drink);
    assert.deepEqual(posts.at(-1).whisper, ["gm"]);
});

test("re-review 12-22: a player can't claim (and so can't void) a card that isn't theirs; its author or its speaker's owner can", async () => {
    setGlobals();
    const own = { testUserPermission: (user) => user.id === "p" };
    const other = { testUserPermission: () => false };
    const savedActors = game.actors, savedScenes = game.scenes;
    game.actors = new Map([["other", other], ["own", own]]);
    game.scenes = new Map([["sc", { tokens: new Map([["tk", { actor: own }]]) }]]);
    const theirs = Object.assign(messageOf("t", {}), { author: { id: "q" }, speaker: { actor: "other" } });
    const mine = Object.assign(messageOf("o", {}), { author: { id: "q" }, speaker: { actor: "own" } });
    const authored = Object.assign(messageOf("a", {}), { author: { id: "p" }, speaker: { actor: "other" } });
    // (Astra's 12-22 recheck 8: an alias-only speaker, Foundry's speakerActor the author's character — the player's own — is no claim.)
    const alias = Object.assign(messageOf("al", {}), { author: { id: "q" }, speaker: { alias: "Narrator" }, speakerActor: own });
    const byToken = Object.assign(messageOf("tk", {}), { author: { id: "q" }, speaker: { scene: "sc", token: "tk", actor: "other" } });
    for (const message of [theirs, mine, authored, alias, byToken]) game.messages.set(message.id, message);
    const claim = (message) => CONFIG.queries[`${ID}.settle`]({ messageId: message.id, key: "use", op: "claim" }, { user: game.users.get("p") });
    const { registerSettle } = await import("../scripts/settle.js");
    registerSettle();
    assert.deepEqual(await claim(theirs), { ok: false, why: "not yours" });
    assert.equal(theirs.flags[ID]?.settled?.use, undefined, "nothing written");
    assert.equal((await claim(mine)).ok, true);
    assert.equal((await claim(authored)).ok, true);
    assert.deepEqual(await claim(alias), { ok: false, why: "not yours" });
    assert.equal((await claim(byToken)).ok, true, "the speaker's token's actor, the player's own");
    game.actors = savedActors; game.scenes = savedScenes;
});
