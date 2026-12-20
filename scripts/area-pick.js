// (2026-12-20, Astra's Feat review 5.) Who is in a feat's "each enemy within 30 feet" area: the acting token's own scene's tokens, measured
// from its footprint with level and height (token-distance.js), "on the ground" from each token's level floor. No one in it: an empty list,
// never someone else. Pure but for the documents it's given.
import { inArea } from "../src/compiler/area-targets.js";
import { groundOf, tokenDistance } from "./token-distance.js";

export function pickArea(area, sourceDoc, { actor = sourceDoc?.actor, docs = sourceDoc?.parent?.tokens ?? [] } = {}) {
    if (!area || !sourceDoc) return [];
    return [...docs].filter((doc) => doc?.actor && inArea(area, {
        distance: tokenDistance(sourceDoc, doc),
        disposition: doc.disposition,
        sourceDisposition: sourceDoc.disposition,
        elevation: (Number(doc.elevation) || 0) - groundOf(doc),
        self: doc === sourceDoc || doc.actor === actor,
        defeated: !!doc.combatant?.defeated || (doc.actor.hitPoints?.value ?? 1) <= 0
    }));
}
