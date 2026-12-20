// A feat's given item, live (src/plans/grants.js): on the active GM's client, as the feat is created, the spell or action goes on the actor (a
// spell into its focus spellcasting) or on its companion; as the feat is deleted, the items it put there go too.

import { grantsIn } from "../src/plans/grants.js";
import { companionsOf, isEidolon } from "../src/compiler/companion.js";

const MODULE_ID = "pf2e-automatic-feat-resolution";
const isActiveGM = () => game.user?.isActiveGM ?? (game.user?.isGM && game.users.activeGM === game.user);
const sourceOf = (item) => item?.sourceId ?? item?._stats?.compendiumSource ?? item?.flags?.core?.sourceId ?? null;

function holders(actor, who) {
    if (who === "self") return [actor];
    const all = companionsOf(actor, { actors: [...game.actors], users: [...game.users] });
    if (who === "familiar") return all.filter((each) => each.type === "familiar");
    if (who === "eidolon") return all.filter(isEidolon);
    return all.filter((each) => each.type !== "familiar" && !isEidolon(each));
}

const focusEntry = (actor) => (actor.itemTypes?.spellcastingEntry ?? []).find((entry) => entry.system?.prepared?.value === "focus");

// (2026-12-20, Astra's Feat review 6.) A given item can come from several feats (Minor Magic and Wizard Dedication both giving one action):
// the module's copy lists every feat it's there for (flags.grantedBy.sources, the old single grantedBy read as one), and goes only when the
// last of them is gone — checked against the feats still on the actor, so a feat removed while its item was being made isn't kept as a
// source. A copy the module didn't make (PF2e's own, or added by hand) is never taken. Each holder's changes run one at a time.
const queues = new Map();
function serially(key, fn) {
    const run = (queues.get(key) ?? Promise.resolve()).then(fn, fn);
    queues.set(key, run.catch(() => {}));
    return run;
}
const ownFlag = (item) => item?.flags?.[MODULE_ID]?.grantedBy ?? null;
export function sourcesOf(item) {
    const flag = ownFlag(item);
    if (!flag) return null;
    const list = Array.isArray(flag.sources) ? flag.sources : flag.item ? [{ actor: flag.actor, item: flag.item }] : [];
    return list.filter((each) => each?.actor && each?.item);
}
const sameSource = (a, b) => a.actor === b.actor && a.item === b.item;
// The sources whose feat is still on its actor (the feat being removed excluded).
// (An actor that can't be found here, a token's own copy, is kept: unknown isn't gone.)
function liveSources(sources, { without = null, known = [] } = {}) {
    return sources.filter((each) => {
        if (without && sameSource(each, without)) return false;
        const owner = known.find((actor) => actor?.id === each.actor) ?? game.actors?.get?.(each.actor);
        return owner ? Boolean(owner.items?.get?.(each.item)) : true;
    });
}
const flagFor = (sources) => ({ [`flags.${MODULE_ID}.grantedBy`]: { sources, actor: sources[0]?.actor ?? null, item: sources[0]?.item ?? null } });

async function give(feat) {
    const actor = feat.actor;
    if (!actor || !["character", "familiar", "npc"].includes(actor.type)) return;
    const me = { actor: actor.id, item: feat.id };
    for (const grant of grantsIn(feat)) {
        const source = (await fromUuid(grant.uuid))?.toObject?.();
        if (!source) continue;
        for (const holder of holders(actor, grant.who)) {
            await serially(holder.uuid ?? holder.id, async () => {
                // (Removed while its grant was being read: nothing made.)
                if (!actor.items.get(feat.id)) return;
                const there = holder.items.find((item) => sourceOf(item) === grant.uuid);
                if (there) {
                    const sources = sourcesOf(there);
                    if (sources && !sources.some((each) => sameSource(each, me))) await writeSources(there, [...sources, me], feat.name);
                    return;
                }
                const data = structuredClone(source);
                data._stats = { ...(data._stats ?? {}), compendiumSource: grant.uuid };
                data.flags = { ...(data.flags ?? {}), [MODULE_ID]: { grantedBy: { sources: [me], actor: me.actor, item: me.item } } };
                if (data.type === "spell") {
                    const entry = focusEntry(holder);
                    if (!entry) {
                        ui.notifications?.info(`${feat.name}: ${holder.name} has no focus spellcasting for ${data.name}; add it by hand.`);
                        return;
                    }
                    data.system = { ...(data.system ?? {}), location: { ...(data.system?.location ?? {}), value: entry.id } };
                }
                const [made] = (await holder.createEmbeddedDocuments("Item", [data])) ?? [];
                // (The feat went while the item was being made: its source taken off again, the item gone if nothing else gives it.)
                if (made && !actor.items.get(feat.id)) await release(holder, made, me, [actor]);
            });
        }
    }
}

// (Astra's 418870e recheck: a source write can be refused or throw — read back, and the GM told; the item's sources then come from the feats
// actually on the actors, so a missed write never deletes an action another feat still gives.)
async function writeSources(item, sources, label) {
    try { await item.update(flagFor(sources)); } catch (error) { console.error(`${MODULE_ID} | grants`, error); }
    const now = sourcesOf(item) ?? [];
    const ok = sources.every((want) => now.some((each) => sameSource(each, want))) && now.length === sources.length;
    if (!ok) ui.notifications?.warn?.(`${label}: couldn't record which feats give ${item.name}; it's kept, and checked again when one of them is removed.`);
    return ok;
}
// The feats on these actors that give this item to this holder now (the one going excluded).
function givingFeats(item, holder, actors, gone) {
    const uuid = sourceOf(item);
    const found = [];
    for (const owner of actors) {
        for (const feat of Array.from(owner?.items?.values?.() ?? owner?.items ?? []).filter((each) => ["feat", "background", "heritage"].includes(each.type))) {
            if (gone && owner.id === gone.actor && feat.id === gone.item) continue;
            const gives = grantsIn(feat).some((grant) => grant.uuid === uuid && (grant.who === "self" ? owner === holder : owner !== holder));
            if (gives && !found.some((each) => sameSource(each, { actor: owner.id, item: feat.id }))) found.push({ actor: owner.id, item: feat.id });
        }
    }
    return found;
}

async function release(holder, item, gone, extra = []) {
    const sources = sourcesOf(item);
    if (!sources) return;
    const known = [holder, holder.parent?.actor].filter(Boolean).concat(extra);
    const left = liveSources(sources, { without: gone, known });
    for (const each of givingFeats(item, holder, [...new Set(known)], gone)) if (!left.some((one) => sameSource(one, each))) left.push(each);
    if (left.length) { if (left.length !== sources.length || !left.every((one) => sources.some((each) => sameSource(each, one)))) await writeSources(item, left, item.name); }
    else await holder.deleteEmbeddedDocuments("Item", [item.id]);
}

async function takeAway(feat) {
    const actor = feat.actor;
    if (!actor) return;
    const gone = { actor: actor.id, item: feat.id };
    for (const holder of [actor, ...companionsOf(actor, { actors: [...game.actors], users: [...game.users] })]) {
        await serially(holder.uuid ?? holder.id, async () => {
            // (Also a module copy of an item this feat gives whose sources missed it — a refused write: reconciled the same way.)
            const uuids = new Set(grantsIn(feat).map((grant) => grant.uuid));
            const mine = (each) => { const sources = sourcesOf(each); return sources && (sources.some((source) => sameSource(source, gone)) || uuids.has(sourceOf(each))); };
            for (const item of holder.items.filter(mine)) await release(holder, item, gone, [actor]);
        });
    }
}

export function registerGrants() {
    Hooks.on("createItem", (item) => {
        if (isActiveGM() && ["feat", "background", "heritage"].includes(item.type)) give(item).catch((error) => console.error(`${MODULE_ID} | grants`, error));
    });
    Hooks.on("deleteItem", (item) => {
        if (isActiveGM() && ["feat", "background", "heritage"].includes(item.type)) takeAway(item).catch((error) => console.error(`${MODULE_ID} | grants`, error));
    });
}
