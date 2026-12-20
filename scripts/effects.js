// The module's own Effects (2026-10-30, docs/feats.md, slice 5): a feat that changes the character's own numbers for a while
// (src/compiler/self-effect.js) puts an Effect with those rules on the character when it's used, as PF2e's own feat Effects do. A stance's
// ends the character's other stance Effects from this module, as taking a new stance ends the last.

const MODULE_ID = "pf2e-automatic-feat-resolution";

const escape = (text) => String(text ?? "").replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]);

// (2026-12-20, Astra's Feat review 11: whether an Effect of ours came from this item — the same compendium source when there is one (two
// copies of one feat refresh each other), else the same item: its uuid, or its id on the same actor for an Effect made before uuids were
// kept. Two custom items with no source never match each other.)
export function sameEffectSource(flag, item) {
    if (!flag || !item) return false;
    if (flag.source && item.sourceId) return flag.source === item.sourceId;
    if (flag.itemUuid && item.uuid) return flag.itemUuid === item.uuid;
    return Boolean(flag.item) && flag.item === item.id;
}

export async function applyFeatEffect(item, plan, recipients = null) {
    const actor = item?.actor;
    const effect = plan?.effect;
    // (A toggle with no rules — batch 30's markers, Feeling Your Oats, War Rider Stance —: its Effect still goes on, its notes the GM's;
    // 2026-11-07 Foundry test, they posted nothing.)
    if (!actor || !(effect?.rules?.length || plan.timer || plan.toggle)) return null;
    const ours = (each) => each.flags?.[MODULE_ID]?.effect;
    const say = (line, more = "") => ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<p><strong>${escape(item.name)}</strong>: ${line}</p>${more}` });
    // (On another creature, who "target": its numbers the character's, "@actor.level" worked out here, not the target's own; 2026-10-31.)
    // (fillNow: on the character too, its numbers as they are now, e.g. "your Perception DC instead of your AC"; 2026-11-05.)
    const rules = recipients || effect.fillNow ? effect.rules.map((rule) => withNumbers(rule, actor.getRollData?.() ?? {})) : effect.rules;
    const lines = [];
    let created = null;
    for (const each of recipients ?? [actor]) {
        // (Used again: the old one goes, so the time starts over and the bonus doesn't stack with itself.)
        const same = (other) => sameEffectSource(other.flags[MODULE_ID].effect, item);
        const old = each.itemTypes.effect.filter((other) => ours(other) && (same(other) || (effect.stance && other.flags[MODULE_ID].effect.stance)));
        if (old.length) await each.deleteEmbeddedDocuments("Item", old.map((other) => other.id));
        // (Another stance ended by this one: said, and this one still taken; 2026-10-31 Foundry test, a switch took no stance.)
        for (const other of old.filter((other) => !same(other))) lines.push(`${escape(other.name)} ends on ${escape(each.name)}.`);
        // (A toggled passive's Effect, on: posting it again turns it off.)
        // (Its chat line, on and off, as PF2e-linked toggles have; 2026-10-30 Foundry test.)
        if (plan.toggle && old.some(same)) {
            lines.push(`${effect.stance ? "Stance" : "Effect"}: ${escape(effect.name)} ends on ${escape(each.name)}.`);
            continue;
        }
        const notes = (plan.notes ?? []).map((note) => `<p>${escape(note)}</p>`).join("");
        [created] = await each.createEmbeddedDocuments("Item", [{
            name: `${effect.stance ? "Stance" : "Effect"}: ${effect.name}`,
            type: "effect",
            img: item.img,
            flags: { [MODULE_ID]: { effect: { item: item.id, itemUuid: item.uuid ?? null, source: item.sourceId ?? null, stance: Boolean(effect.stance), ...(effect.endsAfter ? { endsAfter: effect.endsAfter } : {}) } } },
            system: {
                description: { value: `<p>From <strong>${escape(String(item.name ?? "").trim())}</strong>.</p>${notes}` },
                duration: effect.duration,
                start: { value: game.time.worldTime, initiative: game.combat?.started ? game.combat.combatant?.initiative ?? null : null },
                // (@target: the creature it goes on, as it is now — Forewarn's "your Perception DC instead of your ally's AC"; 2026-11-05.)
                rules: foundry.utils.deepClone(recipients && effect.rules.some((rule) => JSON.stringify(rule).includes("@target")) ? effect.rules.map((rule) => withNumbers(rule, { ...(actor.getRollData?.() ?? {}), target: each })) : rules),
                traits: { value: effect.stance ? ["stance"] : [], otherTags: [] },
                tokenIcon: { show: true },
                level: { value: Number(actor.level) || 1 },
                // (plan.ownTurn: it lasts until the end of the recipient's own turn, Ambersoul's sap; no origin, as PF2e anchors an Effect
                // to its origin's initiative; round 81 Foundry test.)
                ...(recipients && !plan.ownTurn ? { context: { origin: { actor: actor.uuid, token: null, item: item.uuid ?? null }, target: null, roll: null } } : {})
            }
        }]);
        if (plan.toggle && created) lines.push(`${effect.stance ? "Stance" : "Effect"}: ${escape(effect.name)} on ${escape(each.name)}.`);
    }
    // (A toggle's notes in its chat line as it goes on, Liberate Self's "roll it twice by hand", not only in the Effect; round 96 Foundry test.)
    if (lines.length) await say(lines.join(" "), plan.toggle && created ? (plan.notes ?? []).map((note) => `<p>${escape(note)}</p>`).join("") : "");
    return created ?? null;
}

// A rule's formulas with the character's numbers in ("5 * floor(@actor.level / 2)" → 3 at 6th level); a formula that isn't arithmetic once
// filled stays as it is.
function withNumbers(rule, data) {
    const fill = (value) => {
        if (typeof value !== "string" || !value.includes("@")) return value;
        const filled = Roll.replaceFormulaData(value, data, { missing: "0" });
        try {
            const total = Roll.safeEval(filled);
            return Number.isFinite(total) ? total : filled;
        } catch {
            return filled;
        }
    };
    return Object.fromEntries(Object.entries(rule).map(([key, value]) => [key, fill(value)]));
}

// A compendium UUID by name, as PF2e's texts link some ("…feat-effects.Item.Effect: Formation Training") → by id, the pack's entry of that
// name; null when the pack has none.
export function byName(uuid) {
    const parts = /^Compendium\.([\w-]+)\.([\w-]+)\.Item\.(.+)$/.exec(String(uuid ?? ""));
    if (!parts || /^[A-Za-z0-9]{16}$/.test(parts[3])) return uuid;
    const entry = game.packs.get(`${parts[1]}.${parts[2]}`)?.index?.getName?.(parts[3]);
    return entry ? `Compendium.${parts[1]}.${parts[2]}.Item.${entry._id}` : null;
}

// A passive's PF2e Effect (2026-10-30, docs/rules.md, "Toggled Effects"): on each actor that hasn't it, off each that has. Its UUID by name
// in the text ("…feat-effects.Item.Effect: Formation Training") is the pack's entry of that name.
export async function togglePassiveEffect(item, plan, actors) {
    const uuid = byName(plan.effect);
    if (!uuid) return null;
    const effect = await fromUuid(uuid);
    if (!effect) return null;
    const lines = [];
    for (const actor of actors) {
        const had = actor.itemTypes.effect.filter((each) => (each.sourceId ?? each._stats?.compendiumSource) === uuid);
        if (had.length) {
            await actor.deleteEmbeddedDocuments("Item", had.map((each) => each.id));
            lines.push(`${escape(effect.name)} ends on ${escape(actor.name)}.`);
            continue;
        }
        const source = effect.toObject();
        source._stats = { ...(source._stats ?? {}), compendiumSource: uuid };
        foundry.utils.setProperty(source, `flags.${MODULE_ID}.passive`, { item: item.id });
        await actor.createEmbeddedDocuments("Item", [source]);
        lines.push(`${escape(effect.name)} on ${escape(actor.name)}.`);
    }
    if (!lines.length) return null;
    const notes = (plan.notes ?? []).map((note) => `<p>${escape(note)}</p>`).join("");
    return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: item.actor }), content: `<p><strong>${escape(item.name)}</strong>: ${lines.join(" ")}</p>${notes}` });
}

// (2026-11-05, batch 16 Foundry test: an Effect used up by the next check it applies to — endsAfter, the roll options that check has, e.g.
// ["saving-throw", "item:trait:auditory"] — even where PF2e's removeAfterRoll doesn't fire: a RollTwice cancelled by a misfortune rolls a
// plain 1d20, and PF2e only removes it after a kh or kl roll. A check's own domains are among its options here as its type ("check:type:…"
// isn't always there): "saving-throw" matches a save, "check" any check.)
const CHECK_TYPES = { "saving-throw": ["saving-throw"], "skill-check": ["skill-check"], "perception-check": ["perception-check"], "attack-roll": ["attack-roll"] };
// (The module's Effects have no slug: PF2e's roll option comes from the name, sluggified; retest.)
const slugOf = (effect) => String(effect.slug ?? game.pf2e?.system?.sluggify?.(effect.name) ?? "");
export function endsAfterMatches(endsAfter, type, options) {
    const kinds = new Set(["check", type, ...(CHECK_TYPES[type] ?? [])]);
    return (endsAfter ?? []).every((wanted) => kinds.has(wanted) || options.has(wanted));
}
export function registerEndsAfter() {
    Hooks.on("createChatMessage", async (message) => {
        const context = message.flags?.pf2e?.context;
        if (!["saving-throw", "skill-check", "perception-check", "attack-roll", "check"].includes(context?.type)) return;
        // (endsAfter ["attacked"]: the target's Effect for one attack against it, e.g. Foresee Danger's; gone after that attack roll.)
        if (context.type === "attack-roll") await endAttacked(context);
        const actor = message.actor;
        if (!actor?.isOwner) return;
        // (One client: the active GM's, else the actor's first active owner.)
        const owner = game.users.activeGM ?? game.users.find((user) => user.active && actor.testUserPermission(user, "OWNER"));
        if (owner?.id !== game.user.id) return;
        const options = new Set(context.options ?? []);
        const spent = actor.itemTypes.effect.filter((effect) => {
            const endsAfter = effect.flags?.[MODULE_ID]?.effect?.endsAfter;
            return Array.isArray(endsAfter) && [slugOf(effect), slugOf(effect).replace(/^(?:[a-z]+-)?(?:effect|stance)-/, "")].some((slug) => options.has(`self:effect:${slug}`)) && endsAfterMatches(endsAfter, context.type, options);
        });
        if (spent.length) await actor.deleteEmbeddedDocuments("Item", spent.map((effect) => effect.id)).catch(() => null);
    });
}

async function endAttacked(context) {
    const target = context.target?.actor ? fromUuidSync(context.target.actor) : null;
    if (!target?.isOwner) return;
    const owner = game.users.activeGM ?? game.users.find((user) => user.active && target.testUserPermission(user, "OWNER"));
    if (owner?.id !== game.user.id) return;
    const spent = target.itemTypes.effect.filter((effect) => (effect.flags?.[MODULE_ID]?.effect?.endsAfter ?? []).includes("attacked"));
    if (spent.length) await target.deleteEmbeddedDocuments("Item", spent.map((effect) => effect.id)).catch(() => null);
}
