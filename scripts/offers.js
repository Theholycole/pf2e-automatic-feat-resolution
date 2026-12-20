// Player reactions offered as their trigger happens (round 106, src/plans/offers.js): on the active GM's client, a PF2e roll message that sets
// off a character's reaction whispers its owners (and the GM) a card with a button that does the reaction's effect: a check at a DC from the
// trigger, the same action against the same target, temporary Hit Points or an Effect. The player decides whether to use it.

import { REACTION_OFFERS, afterStrikeOf, doubled, effectRulesFor, levelDC, offerFits, offerOf, rollOf, tempHPFrom, withD20 } from "../src/plans/offers.js";
import { applyFeatEffect } from "./effects.js";
import { isSettled, itemUse, settle } from "./settle.js";

const MODULE_ID = "pf2e-automatic-feat-resolution";
const FLAG = "offer";
const sourceOf = (item) => item?._stats?.compendiumSource ?? item?.sourceId ?? item?.flags?.core?.sourceId ?? null;
const escape = (text) => String(text ?? "").replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]);
const UUIDS = new Set(REACTION_OFFERS.map((entry) => entry.uuid));
const offersOf = (actor) => [...(actor?.itemTypes?.feat ?? []), ...(actor?.itemTypes?.action ?? [])].filter((item) => UUIDS.has(sourceOf(item))).map((item) => ({ item, entry: offerOf(sourceOf(item)) }));
const distance = (a, b) => (a && b && canvas?.grid ? canvas.grid.measurePath([a.center, b.center]).distance : null);
// (Edge to edge, a Large token's.)
const edgeDistance = (a, b) => {
    const centers = distance(a, b);
    if (centers === null) return null;
    const sizes = ((Math.max(a.document.width, 1) - 1) + (Math.max(b.document.width, 1) - 1)) / 2;
    return Math.max(0, centers - sizes * canvas.grid.distance);
};
// (2026-12-20, Astra's Feat review 1: a creature the GM hid isn't named to players.)
const nameOf = (doc, actor) => (doc && (doc.hidden ?? doc.document?.hidden) ? "an unseen creature" : escape(actor?.name ?? doc?.name ?? ""));
const gmIds = () => game.users.filter((user) => user.isGM).map((user) => user.id);
const isGMUser = (id) => Boolean((game.users.get?.(id) ?? [...(game.users ?? [])].find((user) => user.id === id))?.isGM);
const reachOf = (actor) => Number(actor?.getReach?.({ action: "attack" })) || 5;
// (2026-12-20, Astra's batch-7 review 5: tokens on two levels of a scene are never in reach — Foundry 14's token.level.)
const levelOfToken = (token) => { const doc = token?.document ?? token; return doc?.level?.id ?? doc?.level ?? doc?._source?.level ?? null; };
const sameLevel = (a, b) => !levelOfToken(a) || !levelOfToken(b) || levelOfToken(a) === levelOfToken(b);
const edgeOnLevel = (a, b) => (sameLevel(a, b) ? edgeDistance(a, b) : null);

// Damage by type in a PF2e damage roll message: { mental: 7, … }.
function damageTotals(message) {
    const totals = {};
    for (const roll of message.rolls ?? []) for (const instance of roll.instances ?? []) totals[instance.type] = (totals[instance.type] ?? 0) + (Number(instance.total) || 0);
    return totals;
}

// Each character's last Strike, on the active GM's client: { target, outcome, damage, at } (round 108).
const lastStrikes = new Map();
// (2026-12-20, Astra's Feat review 8: the damage only when it's that Strike's — same target, same weapon —, and any other check the
// character makes in between (a Trip) ends it: no stale Strike to follow.)
const weaponOf = (context) => context.item?.id ?? context.item?.uuid ?? (context.options ?? []).find((option) => option.startsWith("item:id:")) ?? null;
const targetKey = (context) => context.target?.token ?? context.target?.actor ?? null;
function noteStrike(message, context) {
    const actor = message.actor;
    if (actor?.type !== "character") return;
    const strike = (context.options ?? []).includes("action:strike") || (context.domains ?? []).some((domain) => /strike/.test(domain));
    // (Its weapon's name — Drink of my Foes needs the Barrow's Edge —, its attack message — one card's use for one Strike —, and whether it was
    // blind: what follows from it is the GMs' only. Astra's batch-7 review 3.)
    const hidden = Boolean(message.blind) || (Array.isArray(message.whisper) && message.whisper.length > 0 && message.whisper.every(isGMUser));
    if (context.type === "attack-roll" && strike) return lastStrikes.set(actor.uuid, { id: message.id, target: targetKey(context), weapon: weaponOf(context), weaponName: message.item?.name ?? null, outcome: context.outcome ?? null, damage: null, hidden, at: Date.now() });
    if (context.type === "damage-roll" && strike) {
        const last = lastStrikes.get(actor.uuid);
        const target = targetKey(context);
        const weapon = weaponOf(context);
        // (Same target and same weapon, both known — no guessing on a missing one.)
        if (last && last.damage === null && target && target === last.target && weapon && weapon === last.weapon) { last.damage = Number(message.rolls?.[0]?.total) || 0; last.hidden ||= hidden; }
        else lastStrikes.delete(actor.uuid);
        return;
    }
    if (["attack-roll", "skill-check", "spell-attack-roll"].includes(context.type)) lastStrikes.delete(actor.uuid);
}

// A feat posted that follows its last Strike: its card, or false when it isn't one.
export async function afterStrikeCard(item) {
    const entry = afterStrikeOf(sourceOf(item));
    const actor = item?.actor;
    if (!entry || actor?.type !== "character") return false;
    const last = lastStrikes.get(actor.uuid);
    const owners = last?.hidden ? gmIds() : game.users.filter((user) => user.isGM || actor.testUserPermission(user, "OWNER")).map((user) => user.id);
    const say = (content) => ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), whisper: owners, content });
    if (!last || !entry.needs.includes(last.outcome)) {
        await say(`<p><strong>${escape(item.name)}</strong>: ${escape(actor.name)}'s last Strike ${last ? "didn't hit" : "wasn't found"}.</p>`);
        return true;
    }
    if (entry.weapon && !entry.weapon.test(last.weaponName ?? "")) {
        await say(`<p><strong>${escape(item.name)}</strong>: ${escape(actor.name)}'s last Strike was ${last.weaponName ? `with ${escape(last.weaponName)}` : "with a weapon it couldn't name"}, not the weapon it needs.</p>`);
        return true;
    }
    const targetDoc = last.target ? fromUuidSync(last.target) : null;
    const target = targetDoc?.actor ?? targetDoc ?? null;
    const notes = (entry.notes ?? []).map((note) => `<p>${escape(note)}</p>`).join("");
    const roll = { roll: "after-strike", damage: last.damage, outcome: last.outcome };
    let buttons;
    if (entry.does.kind === "heal-half") {
        if (!last.damage) {
            await say(`<p><strong>${escape(item.name)}</strong>: roll the Strike's damage first.</p>`);
            return true;
        }
        buttons = `<button type="button" data-action="${MODULE_ID}-offer">Regain ${Math.floor(last.damage / 2)} Hit Points</button>`;
    } else buttons = entry.does.actions.map((action) => `<button type="button" data-action="${MODULE_ID}-offer" data-choice="${action}">${action[0].toUpperCase()}${action.slice(1)}${target ? ` ${nameOf(targetDoc, target)}` : ""}</button>`).join(" ");
    await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        whisper: owners,
        content: `<p><strong>${escape(actor.name)}</strong>: ${escape(item.name)} after your Strike${target ? ` on ${nameOf(targetDoc, target)}` : ""}${last.damage ? ` (${last.damage} damage)` : ""}.${last.hidden ? " (A blind roll: shown to the GMs only.)" : ""}</p>${notes}<p>${buttons}</p>`,
        flags: { [MODULE_ID]: { [FLAG]: { actor: actor.uuid, item: item.uuid, roll, target: targetDoc?.uuid ?? null, after: true, strike: last.id ?? null } } }
    });
    return true;
}

export async function onOfferMessage(message) {
    const context = message.flags?.pf2e?.context;
    if (context?.type) noteStrike(message, context);
    if (!context?.type || !["skill-check", "damage-roll", "attack-roll", "saving-throw"].includes(context.type)) return;
    const roll = rollOf(context, context.type === "damage-roll" ? damageTotals(message) : null);
    // (The roll itself, for a d20 in its place or its damage again: its message, total and d20.)
    const first = message.rolls?.[0];
    Object.assign(roll, { message: message.id, total: Number(first?.total) || 0, die: Number(first?.dice?.find((die) => die.faces === 20)?.total) || null });
    const roller = message.actor ?? null;
    const rollerToken = message.token?.object ?? roller?.getActiveTokens?.(true)[0] ?? null;
    const targetDoc = context.target?.token ? fromUuidSync(context.target.token) : null;
    const target = targetDoc?.actor ?? (context.target?.actor ? fromUuidSync(context.target.actor) : null);
    if (!roller) return;
    const tokens = canvas?.tokens?.placeables ?? [];
    const characters = new Map();
    for (const token of tokens) if (token.actor?.type === "character" && !characters.has(token.actor)) characters.set(token.actor, token);
    if (roller.type === "character" && !characters.has(roller)) characters.set(roller, rollerToken);
    for (const [actor, token] of characters) {
        const self = actor === roller;
        const allied = !self && Boolean(token && rollerToken) && token.document.disposition === rollerToken.document.disposition;
        const who = self ? "self" : allied ? "ally" : "other";
        const untrainedIn = (skill) => Number(actor.skills?.[skill]?.rank ?? 0) === 0;
        const distance = self ? 0 : !token || !rollerToken ? Infinity : (edgeOnLevel(token, rollerToken) ?? Infinity);
        const inReach = distance <= reachOf(actor);
        const targetToken = targetDoc?.object ?? null;
        const targetInReach = Boolean(token && targetToken) && (edgeOnLevel(token, targetToken) ?? Infinity) <= reachOf(actor);
        for (const { item, entry } of offersOf(actor)) {
            if (!offerFits(entry, roll, { who, untrainedIn, hasTarget: Boolean(target), inReach, targetInReach, distance })) continue;
            // (No uses left now — Cat's Luck at 0 —: not offered. Astra's review 7.)
            if (!usesLeft(item)) continue;
            await postOffer({ actor, item, entry, roll, roller, target, targetDoc, secret: Boolean(message.blind) });
        }
    }
}

function triggerWords(entry, roll, roller, actor, target, targetDoc = null) {
    const whose = roller === actor ? "Your" : `${escape(roller.name)}'s`;
    if (roll.roll === "damage-roll") return entry.on.damageType ? `${whose} damage roll has ${roll.damage[entry.on.damageType]} ${entry.on.damageType} damage.` : `${whose} ${roll.ranged ? "ranged " : ""}damage roll is ${roll.total}.`;
    if (roll.roll === "attack-roll") return `${whose} ${roll.ranged ? "ranged " : ""}attack${target ? ` on ${nameOf(targetDoc, target)}` : ""} ${roll.outcome === "criticalFailure" ? "critically misses" : roll.outcome === "failure" ? "misses" : roll.outcome === "criticalSuccess" ? "critically hits" : "hits"} (${roll.total}${roll.dc ? ` against ${roll.dc}` : ""}).`;
    const degree = { criticalSuccess: "critically succeeds", success: "succeeds", failure: "fails", criticalFailure: "critically fails" }[roll.outcome] ?? roll.outcome;
    if (roll.roll === "saving-throw") return `${whose} ${roll.save ? roll.save[0].toUpperCase() + roll.save.slice(1) + " " : ""}save ${degree}.`;
    const skill = roll.skill ? roll.skill[0].toUpperCase() + roll.skill.slice(1) : "skill";
    return `${whose} ${skill} check${roll.action ? ` (${roll.action.replace(/-/g, " ")})` : ""}${target ? ` against ${nameOf(targetDoc, target)}` : ""} ${degree}.`;
}

function buttonLabel(entry, roll, target, targetDoc = null) {
    const does = entry.does;
    if (does.kind === "check") {
        const dc = does.dc === "trigger" ? roll.dc : levelDC(target?.level);
        const name = does.statistic.split("-").map((word) => word[0].toUpperCase() + word.slice(1)).join(" ");
        return `Roll ${name}${dc ? ` (DC ${dc})` : ""}`;
    }
    if (does.kind === "same-action") return `${(does.action ?? roll.action ?? "Action").replace(/-/g, " ").replace(/^./, (letter) => letter.toUpperCase())} ${target ? nameOf(targetDoc, target) : ""}`.trim();
    if (does.kind === "temp-hp") return `Gain ${tempHPFrom(entry, roll)} temporary Hit Points`;
    if (does.kind === "replace-d20") return "Roll a d20 for it";
    if (does.kind === "reroll-damage") return "Roll the damage again";
    if (does.kind === "reroll") return "Reroll it";
    return "Use it";
}

// The item's own frequency: uses left (none counted: always), and one used, once, when it's used (scripts/settle.js decides once).
const usesLeft = (item) => { const frequency = item?.system?.frequency; return !frequency || !Number.isFinite(Number(frequency.max)) || (Number(frequency.value ?? frequency.max) || 0) > 0; };

// (Its own action type: a free action isn't called a reaction — Astra's review 7.)
const actionWords = (item) => ({ reaction: " (reaction)", free: " (free action)", action: "" })[item.system?.actionType?.value] ?? "";

async function postOffer({ actor, item, entry, roll, roller, target, targetDoc, secret = false }) {
    // (From a blind roll: the GMs only, who can use it for the player — its total and DC are theirs.)
    const owners = secret ? gmIds() : game.users.filter((user) => user.isGM || actor.testUserPermission(user, "OWNER")).map((user) => user.id);
    const notes = (entry.notes ?? []).map((note) => `<p>${escape(note)}</p>`).join("");
    await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        whisper: owners,
        content: `<p><strong>${escape(actor.name)}</strong>: ${triggerWords(entry, roll, roller, actor, target, targetDoc)} You can use @UUID[${item.uuid}]{${escape(item.name)}}${actionWords(item)}.${secret ? " (A blind roll: shown to the GMs only.)" : ""}</p>${notes}<p><button type="button" data-action="${MODULE_ID}-offer">${buttonLabel(entry, roll, target, targetDoc)}</button></p>`,
        flags: { [MODULE_ID]: { [FLAG]: { actor: actor.uuid, item: item.uuid, roll, target: targetDoc?.uuid ?? target?.uuid ?? null } } }
    });
}

async function use(message, choice = null) {
    const data = message.flags[MODULE_ID][FLAG];
    // (Batch 9: what it does is told only to those who saw the card — a GM-only card's receipt is the GMs'.)
    const audience = (message.whisper ?? []).length && message.whisper.every(isGMUser) ? { whisper: gmIds() } : {};
    const actor = fromUuidSync(data.actor);
    const item = await fromUuid(data.item);
    const entry = data.after ? afterStrikeOf(sourceOf(item)) : offerOf(sourceOf(item));
    // (Its Strike's message gone: no shared claim left to hold it to one use — not used.)
    if (data.after && data.strike && !game.messages.get(data.strike)) { ui.notifications.warn(`${item?.name ?? "It"}: its Strike's message is gone.`); return { nothing: true, why: "its Strike's message is gone" }; }
    if (!actor?.isOwner || !item || !entry) return { retry: true };
    // (Its uses: reserved by the caller before this, scripts/settle.js itemUse.)
    const roll = data.roll;
    const targetDoc = data.target ? fromUuidSync(data.target) : null;
    const target = targetDoc?.actor ?? targetDoc ?? null;
    const does = entry.does;
    if (does.kind === "heal-half") {
        const amount = Math.floor((Number(roll.damage) || 0) / 2);
        const hp = actor.system?.attributes?.hp;
        const before = Number(hp?.value) || 0;
        const next = Math.min(Number(hp?.max) || Infinity, before + amount);
        await actor.update({ "system.attributes.hp.value": next });
        return ChatMessage.create({ ...audience, speaker: ChatMessage.getSpeaker({ actor }), content: `<p><strong>${escape(item.name)}</strong>: ${escape(actor.name)} regains ${next - before} Hit Points (half of ${roll.damage}).</p>` });
    }
    if (does.kind === "check") {
        const dc = does.dc === "trigger" ? roll.dc : levelDC(target?.level);
        const statistic = actor.getStatistic?.(does.statistic) ?? actor.skills?.[does.statistic];
        if (!statistic) { ui.notifications.warn(`${item.name}: ${actor.name} has no ${does.statistic.split("-").map((word) => word[0].toUpperCase() + word.slice(1)).join(" ")} to roll.`); return { retry: true }; }
        // (A roll called off in its dialog: the card stays usable.)
        return (await statistic.roll({ ...(dc ? { dc: { value: dc } } : {}), extraRollOptions: [`origin:item:slug:${item.slug}`], label: `${item.name}: ${statistic.label}` })) ?? { retry: true };
    }
    if (does.kind === "choose-action") roll.action = choice;
    if (does.kind === "same-action" && does.action) roll.action = does.action;
    // (The triggering target gone since: nothing done, said — Astra's review 8.)
    if ((does.kind === "same-action" || does.kind === "choose-action") && data.target && !targetDoc) { ui.notifications.warn(`${item.name}: the target isn't there any more.`); return { nothing: true }; }
    // (Repeat Lesson: the target still in the character's reach, on its level, when it's used — Astra's batch-7 review 5. A target off this
    // canvas can't be checked or targeted: not used, said, never the current selection instead.)
    if ((does.kind === "same-action" || does.kind === "choose-action") && data.target && !targetDoc?.object) { ui.notifications.warn(`${item.name}: view the target's scene to use it.`); return { retry: true }; }
    if (entry.on?.targetWithin === "target-reach") {
        const mine = actor.getActiveTokens?.(true)?.find((each) => each.document?.parent?.id === targetDoc?.object?.document?.parent?.id) ?? null;
        const apart = mine ? edgeOnLevel(mine, targetDoc.object) : null;
        if (apart === null || apart > reachOf(actor)) { ui.notifications.warn(`${item.name}: the target isn't in your reach now.`); return { nothing: true, why: "the target left its reach" }; }
    }
    if (does.kind === "same-action" || does.kind === "choose-action") {
        // (The triggering target, targeted for this user, as PF2e's action reads the user's targets.)
        const token = targetDoc?.object ?? null;
        if (token) token.setTarget(true, { releaseOthers: true, groupSelection: false });
        const action = game.pf2e?.actions?.get?.(roll.action) ?? game.pf2e?.actions?.[roll.action];
        if (typeof action?.use === "function") return action.use({ actors: [actor] });
        if (typeof action === "function") return action({ actors: [actor] });
        ui.notifications.warn(`${item.name}: PF2e's ${roll.action} wasn't found.`);
        return { retry: true };
    }
    if (does.kind === "temp-hp") {
        const amount = tempHPFrom(entry, roll);
        const current = Number(actor.system?.attributes?.hp?.temp) || 0;
        if (amount > current) await actor.update({ "system.attributes.hp.temp": amount });
        return ChatMessage.create({ ...audience, speaker: ChatMessage.getSpeaker({ actor }), content: `<p><strong>${escape(item.name)}</strong>: ${escape(actor.name)} ${amount > current ? `gains ${amount} temporary Hit Points` : `keeps its ${current} temporary Hit Points (more than ${amount})`}.</p>${(entry.notes ?? []).map((note) => `<p>${escape(note)}</p>`).join("")}` });
    }
    if (does.kind === "replace-d20") {
        const d20 = await new Roll("1d20").evaluate();
        const result = withD20(roll.total, roll.die ?? 0, d20.total, roll.dc);
        const words = { criticalSuccess: "a critical hit", success: "a hit", failure: "a miss", criticalFailure: "a critical miss" }[result.degree] ?? "for the GM to compare";
        return d20.toMessage({ ...audience, speaker: ChatMessage.getSpeaker({ actor }), flavor: `<strong>${escape(item.name)}</strong>: the ally's attack uses this d20 instead of its ${roll.die}: ${result.total}${roll.dc ? ` against ${roll.dc}` : ""}, ${words}.${(entry.notes ?? []).map((note) => `<br>${escape(note)}`).join("")}` });
    }
    if (does.kind === "reroll") {
        const original = game.messages.get(roll.message);
        if (!original) { ui.notifications.warn(`${item.name}: the roll's message is gone.`); return { retry: true }; }
        if (!original.actor?.isOwner) { ui.notifications.warn(`${item.name}: ask the GM to press the button, as ${original.actor?.name ?? "the roller"} isn't yours.`); return { retry: true }; }
        return game.pf2e?.Check?.rerollFromMessage?.(original, does.keep ? { keep: does.keep } : {});
    }
    if (does.kind === "reroll-damage") {
        const original = game.messages.get(roll.message)?.rolls?.[0];
        if (!original) { ui.notifications.warn(`${item.name}: the damage roll's message is gone.`); return { retry: true }; }
        const again = await original.reroll();
        const higher = Math.max(Number(original.total) || 0, Number(again.total) || 0);
        return again.toMessage({ ...audience, speaker: ChatMessage.getSpeaker({ actor }), flavor: `<strong>${escape(item.name)}</strong>: the damage again, ${again.total} (it was ${original.total}): keep ${higher}.` });
    }
    // (On the target, Sickening Bite's and Sly Disarm's: only from a client that can change it, the GM's if not the player's.)
    if ((does.kind === "condition" || does.who === "target") && !target) { ui.notifications.warn(`${item.name}: the roll had no target.`); return { retry: true }; }
    if ((does.kind === "condition" || does.who === "target") && !target.isOwner) { ui.notifications.warn(`${item.name}: ask the GM to press the button, as ${target.name} isn't yours.`); return { retry: true }; }
    if (does.kind === "condition") {
        await target.increaseCondition?.(does.slug, { value: does.value ?? 1 });
        return ChatMessage.create({ ...audience, speaker: ChatMessage.getSpeaker({ actor }), content: `<p><strong>${escape(item.name)}</strong>: ${escape(target.name)} is ${escape(does.slug)}${does.value ? ` ${does.value}` : ""}.</p>` });
    }
    if (does.kind === "effect") {
        const rules = effectRulesFor(entry, roll);
        if (does.who === "target") return applyFeatEffect(item, { builtin: "feat-effect", who: "target", effect: { name: item.name, rules, duration: does.duration, stance: false }, notes: entry.notes ?? [] }, [target]);
        // (Temporary Hit Points with it, Resounding Bravery's: the character's formula, kept when it has more.)
        if (does.tempHP) {
            const amount = Math.max(0, Math.floor(Number(Roll.safeEval(Roll.replaceFormulaData(does.tempHP, actor.getRollData?.() ?? {}, { missing: "0" }))) || 0)) * (doubled(entry, roll) ? 2 : 1);
            const current = Number(actor.system?.attributes?.hp?.temp) || 0;
            if (amount > current) await actor.update({ "system.attributes.hp.temp": amount });
        }
        return applyFeatEffect(item, { builtin: "feat-effect", effect: { name: `${item.name}${roll.skill ? ` (${roll.skill})` : ""}`, rules, duration: does.duration, stance: false }, notes: entry.notes ?? [] });
    }
}

// (Used once: marked on the character, which its owner can change, not on the GM's whisper; round 106 Foundry test, the button stayed live.)
const USED = "offersUsed";
const usedOn = (actor, message) => Boolean(actor?.getFlag?.(MODULE_ID, USED)?.[message.id]);

function wire(message, html) {
    const data = message.flags?.[MODULE_ID]?.[FLAG];
    if (!data) return;
    const buttons = [...(html.querySelectorAll?.(`[data-action="${MODULE_ID}-offer"]`) ?? [])];
    if (!buttons.length) return;
    const actor = fromUuidSync(data.actor);
    const strikeMessage = data.after && data.strike ? game.messages.get(data.strike) : null;
    if (usedOn(actor, message) || isSettled(message, "use") || (strikeMessage && isSettled(strikeMessage, `after-${String(data.item).split(".").pop()}`))) {
        for (const button of buttons) {
            button.disabled = true;
            button.textContent = `${button.textContent} (used)`;
        }
        return;
    }
    for (const button of buttons) button.addEventListener("click", async (event) => {
        event.preventDefault();
        if (button.disabled) return;
        for (const each of buttons) each.disabled = true;
        try {
            // (Once, decided by the active GM; refused, cancelled or nothing done gives it back — Astra's review 4.)
            // (One Strike's follow-up claimed once, on its attack message, whichever card asks; the item's use reserved before it's done and
            // given back when it isn't — Astra's batch-7 review 3–4.)
            const anchor = data.after && data.strike ? game.messages.get(data.strike) ?? null : message;
            if (!anchor) { ui.notifications.warn("Its Strike's message is gone: it can't be used."); return; }
            const key = anchor === message ? "use" : `after-${String(data.item).split(".").pop()}`;
            const result = await settle(anchor, key, async () => {
                const reserved = await itemUse(data.item, "reserve");
                if (!reserved?.ok) { ui.notifications.warn(`${fromUuidSync(data.item)?.name ?? "It"}: ${reserved?.why ?? "can't be used"}.`); return { nothing: true, why: reserved?.why ?? "no uses left" }; }
                let done;
                try { done = await use(message, button.dataset.choice ?? null); }
                catch (error) { if (!reserved.unlimited) await itemUse(data.item, "refund").catch(() => null); throw error; }
                if ((done?.retry || done?.nothing) && !reserved.unlimited) await itemUse(data.item, "refund").catch(() => null);
                return done;
            });
            if (result?.retry || result?.refused === "pending" || result?.refused === "gone") for (const each of buttons) each.disabled = false;
            ui.chat?.updateMessage?.(message);
        } catch (error) { console.error(`${MODULE_ID} | reaction offer`, error); for (const each of buttons) each.disabled = false; }
    });
}

export function registerOffers() {
    Hooks.on("renderChatMessageHTML", (message, html) => wire(message, html));
}
