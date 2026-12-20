// The "Senses" region behavior (2026-10-30, docs/feats.md, "Sense regions"): an area that is water (wavesense works there), silent (no
// hearing or echolocation into, out of or through it), or blocks chosen senses. The detection modes ask senseReaches
// (src/compiler/sense-zones.js) with the areas the two tokens are in and the ones the line between them crosses.

import { BLOCKABLE, CONDITIONS, handOver, insideConditions, senseReaches } from "../src/compiler/sense-zones.js";

const MODULE_ID = "pf2e-automatic-feat-resolution";
export const BEHAVIOR = `${MODULE_ID}.senses`;

const LABELS = { hearing: "Hearing", tremorsense: "Tremorsense", echolocation: "Echolocation", scent: "Scent", lifesense: "Lifesense", bloodsense: "Bloodsense", spiritsense: "Spiritsense", thoughtsense: "Thoughtsense", wavesense: "Wavesense", "motion-sense": "Motion sense", "electromagnetic-sense": "Electromagnetic sense", "infrared-vision": "Infrared vision" };

export function registerSenseZones() {
    const Base = foundry.data?.regionBehaviors?.RegionBehaviorType;
    if (!Base || !CONFIG.RegionBehavior) return console.warn(`${MODULE_ID} | No region behaviors to register the Senses area with.`);
    const fields = foundry.data.fields;
    const label = (slug) => game.i18n?.localize?.(CONFIG.PF2E?.conditionTypes?.[slug] ?? "") || slug.replace(/(^|-)(\w)/g, (_all, dash, letter) => `${dash ? " " : ""}${letter.toUpperCase()}`);
    class SensesBehavior extends Base {
        // (A creature entering has the area's conditions, gone as it leaves; on the active GM's client.)
        static events = {
            tokenEnter: async function (event) {
                if (game.users.activeGM?.isSelf) await addConditions(event.data?.token, this.parent, this);
            },
            tokenExit: async function (event) {
                if (game.users.activeGM?.isSelf) await removeConditions(event.data?.token, this.parent);
            }
        };
        static defineSchema() {
            return {
                water: new fields.BooleanField({ label: "Water", hint: "Wavesense works for creatures in this area, sensing creatures also in water." }),
                silent: new fields.BooleanField({ label: "No sound passes", hint: "Hearing and echolocation don't reach into, out of or through this area." }),
                blocks: new fields.SetField(new fields.StringField({ choices: LABELS }), { label: "Senses blocked", hint: "These senses don't reach into, out of or through this area." }),
                deafens: new fields.BooleanField({ initial: true, label: "Silence deafens", hint: "With No sound passes: creatures inside are deafened while there." }),
                conditions: new fields.SetField(new fields.StringField({ choices: () => Object.fromEntries(CONDITIONS.map((slug) => [slug, label(slug)])) }), { label: "Conditions inside", hint: "Creatures inside have these conditions while there; they end as the creature leaves." })
            };
        }
    }
    CONFIG.RegionBehavior.dataModels[BEHAVIOR] = SensesBehavior;
    CONFIG.RegionBehavior.typeLabels[BEHAVIOR] = "Senses";
    CONFIG.RegionBehavior.typeIcons[BEHAVIOR] = "fa-solid fa-ear-deaf";
}

const zonesOf = (scene) => {
    const zones = [];
    for (const region of scene?.regions ?? []) {
        for (const behavior of region.behaviors ?? []) {
            if (behavior.type !== BEHAVIOR || behavior.disabled) continue;
            zones.push({ region, water: !!behavior.system.water, silent: !!behavior.system.silent, blocks: [...(behavior.system.blocks ?? [])] });
        }
    }
    return zones;
};

function inside(region, point, elevation = 0) {
    try {
        if (typeof region.testPoint === "function") return region.testPoint({ x: point.x, y: point.y, elevation });
        return !!region.object?.testPoint?.(point, elevation);
    } catch {
        return false;
    }
}

const pointOf = (token) => token?.center ?? token?.object?.center ?? null;

// Whether the sense reaches from the sensing token to the target, with the scene's Senses areas. Any sense with no area on the scene:
// as before, except wavesense, which needs water.
export function reaches(sense, sourceToken, targetToken) {
    if (!BLOCKABLE.includes(sense)) return true;
    const scene = sourceToken?.document?.parent ?? sourceToken?.scene ?? canvas?.scene;
    const zones = zonesOf(scene);
    if (!zones.length) return sense !== "wavesense";
    const from = pointOf(sourceToken);
    const to = pointOf(targetToken);
    if (!from || !to) return true;
    const fromElevation = sourceToken.document?.elevation ?? 0;
    const toElevation = targetToken.document?.elevation ?? 0;
    const source = zones.filter((zone) => inside(zone.region, from, fromElevation));
    const target = zones.filter((zone) => inside(zone.region, to, toElevation));
    // (The line between them, a point every half square.)
    const step = (canvas?.grid?.size ?? 100) / 2;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const crossed = zones.filter((zone) => !source.includes(zone) && !target.includes(zone) && Array.from({ length: Math.max(0, Math.floor(length / step) - 1) }, (_, index) => {
        const t = ((index + 1) * step) / length;
        return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
    }).some((point) => inside(zone.region, point, (fromElevation + toElevation) / 2)));
    return senseReaches(sense, { source, target, crossed });
}

// PF2e's own hearing and tremorsense modes: also stopped by the areas.
export function guardOwnModes() {
    for (const [id, sense] of [["hearing", "hearing"], ["feelTremor", "tremorsense"]]) {
        const mode = CONFIG.Canvas.detectionModes[id];
        if (!mode || mode._featSenseZones) continue;
        const original = mode._canDetect.bind(mode);
        // (Every argument passed on: PF2e's tremorsense takes the level too; 2026-10-30 Foundry test.)
        mode._canDetect = (visionSource, target, ...rest) => original(visionSource, target, ...rest) && reaches(sense, visionSource?.object, target);
        mode._featSenseZones = true;
    }
}

// The area's conditions on a creature inside, each marked as the area's so leaving takes away only those (2026-10-30, Cole: "the no sound
// region giving deafened while inside it"). One it already has from elsewhere isn't added again.
const fromArea = (actor, behavior) => (actor?.itemTypes?.condition ?? []).filter((item) => item.flags?.[MODULE_ID]?.senseArea === behavior.uuid);

async function addConditions(token, behavior, system) {
    const actor = token?.actor;
    if (!actor || !behavior) return;
    return serially(actor.uuid, () => addNow(actor, behavior, system));
}
async function addNow(actor, behavior, system) {
    const wanted = insideConditions({ silent: system.silent, deafens: system.deafens, conditions: [...(system.conditions ?? [])] });
    const items = [];
    for (const slug of wanted) {
        if (actor.itemTypes?.condition?.some((item) => item.slug === slug)) continue;
        const source = game.pf2e?.ConditionManager?.getCondition?.(slug)?.toObject?.();
        if (source) items.push(foundry.utils.mergeObject(source, { flags: { [MODULE_ID]: { senseArea: behavior.uuid } } }));
    }
    if (items.length) await actor.createEmbeddedDocuments("Item", items);
}

// (2026-12-20, Astra's Feat review 10: leaving one silent area while still in another keeps deafened — handed to the area still holding the
// creature —; only the module's own conditions, never one it had from elsewhere. One actor's changes at a time.)
const queues = new Map();
function serially(key, fn) {
    const run = (queues.get(key) ?? Promise.resolve()).then(fn, fn);
    queues.set(key, run.catch(() => {}));
    return run;
}
function stillIn(token, region) {
    const doc = token?.document ?? token;
    if (region.tokens?.has?.(doc)) return true;
    const point = doc?.object?.center ?? token?.center;
    return point ? inside(region, point, doc?.elevation ?? 0) : false;
}
// (Astra's 418870e recheck: every token of the same actor counts — a linked twin still in this same area, or in another, keeps the
// condition; it goes with the last one out.)
function occupants(token) {
    const doc = token?.document ?? token;
    const actor = token?.actor ?? doc?.actor;
    return [...(doc?.parent?.tokens ?? [doc])].filter((each) => each && (each === doc || (each.actor ?? null) === actor));
}
function otherAreas(token, behavior) {
    const doc = token?.document ?? token;
    const scene = doc?.parent;
    const all = occupants(token);
    const others = [];
    for (const region of scene?.regions ?? []) {
        for (const each of region.behaviors ?? []) {
            if (each.type !== BEHAVIOR || each.disabled) continue;
            const here = each.uuid === behavior.uuid ? all.filter((one) => one !== doc) : all;
            if (!here.some((one) => stillIn(one, region))) continue;
            others.push({ uuid: each.uuid, silent: !!each.system.silent, deafens: each.system.deafens, conditions: [...(each.system.conditions ?? [])] });
        }
    }
    return others;
}

async function removeConditions(token, behavior) {
    const actor = token?.actor;
    if (!actor || !behavior) return;
    return serially(actor.uuid, async () => {
        const held = fromArea(actor, behavior);
        if (!held.length) return;
        const { keep, drop } = handOver(held.map((item) => ({ id: item.id, slug: item.slug })), otherAreas(token, behavior));
        const moved = keep.filter(({ to }) => to !== behavior.uuid);
        if (moved.length) await actor.updateEmbeddedDocuments("Item", moved.map(({ id, to }) => ({ _id: id, [`flags.${MODULE_ID}.senseArea`]: to })));
        if (drop.length) await actor.deleteEmbeddedDocuments("Item", drop);
    });
}
