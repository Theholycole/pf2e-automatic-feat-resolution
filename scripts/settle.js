// One settlement per card (2026-12-20, Astra's Feat review 2–4): two views, two clients or a GM and a player pressing one card apply it once.
// The active GM decides: claim → the action → done, or release when it was refused, cancelled or failed, so it can be pressed again.
// Kept on the message's flags (flags.<module>.settled.<key>: { status: "pending" | "done", by, at }), which only the GM writes.

const MODULE_ID = "pf2e-automatic-feat-resolution";
const QUERY = `${MODULE_ID}.settle`;
const STALE_MS = 120000;
const queues = new Map();
const serially = (key, task) => {
    const run = (queues.get(key) ?? Promise.resolve()).then(task, task);
    const tail = run.catch(() => null);
    queues.set(key, tail);
    tail.then(() => queues.get(key) === tail && queues.delete(key));
    return run;
};

export const settledOf = (message, key) => message?.flags?.[MODULE_ID]?.settled?.[key] ?? null;
// Done, or ended without it (a terminal "nothing": the patient immune, the target gone for good): either way not pressed again.
export const isSettled = (message, key) => ["done", "void"].includes(settledOf(message, key)?.status);

// (2026-12-20, Astra's batch-7 review 2, 7: each claim has its own token, so an expired claim can't release or finish a newer one; the steps
// a run finished (steps.<name>) outlive a failure, so a retry does only what's left; "nothing" is terminal and says why, "retry" gives it back.)
// (2026-12-20, Astra's batch-7 review 4: an item's daily use reserved once on the active GM, whichever card or client asks — fresh value,
// one at a time —, and given back when what it was for didn't happen.)
async function useStep({ itemUuid, op, userId } = {}) {
    const item = typeof itemUuid === "string" ? await fromUuid(itemUuid).catch(() => null) : null;
    if (!item) return { ok: false, why: "gone" };
    const user = game.users.get?.(userId);
    if (user && !user.isGM && !item.actor?.testUserPermission?.(user, "OWNER")) return { ok: false, why: "not yours" };
    return serially(`item:${item.uuid}`, async () => {
        const frequency = item.system?.frequency;
        if (!frequency || !Number.isFinite(Number(frequency.max))) return { ok: true, unlimited: true };
        const left = Number(frequency.value ?? frequency.max) || 0;
        // (Batch 9: read back — a refused write grants nothing, a refund that didn't land is said.)
        const now = () => Number(item.system?.frequency?.value ?? frequency.max) || 0;
        if (op === "reserve") {
            if (left <= 0) return { ok: false, why: "none left" };
            await item.update({ "system.frequency.value": left - 1 });
            if (now() !== left - 1) return { ok: false, why: "its use couldn't be recorded" };
            return { ok: true };
        }
        if (op === "refund") {
            const back = Math.min(Number(frequency.max), left + 1);
            await item.update({ "system.frequency.value": back });
            if (now() !== back) { ui.notifications?.warn?.(`${item.name}: its use couldn't be given back; set it to ${back} by hand.`); return { ok: false, why: "refund failed" }; }
        }
        return { ok: true };
    });
}
export function itemUse(itemUuid, op) {
    const gm = game.users.activeGM;
    if (!gm) return Promise.reject(new Error("no GM is connected"));
    if (gm.isSelf) return useStep({ itemUuid, op, userId: game.user.id });
    if (!gm.query) return Promise.reject(new Error(`can't reach ${gm.name}, the active GM`));
    return gm.query(QUERY, { use: true, itemUuid, op, userId: game.user.id });
}

function mayClaim(message, userId) {
    const user = game.users.get?.(userId);
    if (!user) return false;
    if (user.isGM || (message.author?.id ?? message.user?.id ?? message.author) === userId) return true;
    // (Astra's 12-22 recheck 8: the message's own speaker only — its token's actor, else its actor. Foundry 14's speakerActor falls back to
    // the author's assigned character when the speaker names none, which would let a player claim an alias-only card.)
    const said = message.speaker ?? {};
    const token = said.token ? game.scenes?.get?.(said.scene)?.tokens?.get?.(said.token) ?? null : null;
    const speaker = token?.actor ?? (said.actor ? game.actors?.get?.(said.actor) : null);
    return Boolean(speaker?.testUserPermission?.(user, "OWNER"));
}

async function step({ messageId, key, op, userId, token = null, name = null, why = null, use = false, itemUuid = null, value = true } = {}) {
    if (use) return useStep({ itemUuid, op, userId });
    const message = game.messages.get(messageId);
    if (!message || typeof key !== "string" || !/^[\w:.-]{1,80}$/.test(key)) return { ok: false, why: "gone" };
    return serially(`${messageId}:${key}`, async () => {
        const now = settledOf(message, key);
        const path = `flags.${MODULE_ID}.settled.${key}`;
        if (op === "claim") {
            // (Re-review 12-22: only someone the card is for claims it — a GM, its author, or an owner of its speaker — so a player can't
            // claim, then void, another player's card through the query. The later steps need the claim's own token.)
            if (!mayClaim(message, userId)) return { ok: false, why: "not yours" };
            if (now?.status === "done" || now?.status === "void") return { ok: false, why: now.status, reason: now.why ?? null };
            if (now?.status === "pending" && Date.now() - (now.at ?? 0) < STALE_MS) return { ok: false, why: "pending" };
            const fresh = globalThis.foundry?.utils?.randomID?.() ?? Math.random().toString(36).slice(2);
            await message.update({ [path]: { status: "pending", by: userId, at: Date.now(), token: fresh, steps: now?.steps ?? {} } });
            return { ok: true, token: fresh, steps: now?.steps ?? {} };
        }
        // (Only the claim that's current.)
        if (now?.status !== "pending" || now.token !== token) return { ok: false, why: "stale" };
        if (op === "step") { await message.update({ [`${path}.steps.${name}`]: value ?? true }); return { ok: true }; }
        if (op === "done") { await message.update({ [path]: { status: "done", by: userId, at: Date.now(), steps: now.steps ?? {} } }); return { ok: true }; }
        if (op === "void") { await message.update({ [path]: { status: "void", by: userId, at: Date.now(), why: why ?? null, steps: now.steps ?? {} } }); return { ok: true }; }
        if (op === "release") await message.update({ [path]: { status: "open", steps: now.steps ?? {} } });
        return { ok: true };
    });
}

function ask(message, key, op, extra = {}) {
    const gm = game.users.activeGM;
    if (!gm) return Promise.reject(new Error("no GM is connected to settle it"));
    if (gm.isSelf) return step({ messageId: message.id ?? message, key, op, userId: game.user.id, ...extra });
    if (!gm.query) return Promise.reject(new Error(`can't reach ${gm.name}, the active GM`));
    return gm.query(QUERY, { messageId: message.id ?? message, key, op, userId: game.user.id, ...extra });
}

// A run's steps: has(name) — finished by this or an earlier attempt —, did(name) — record one as finished, before the next.
// { messageId, key, token, steps }: passable to the GM (a query), rebuilt there by progressOf.
export function progressOf({ messageId, key, token, steps = {} } = {}) {
    const finished = { ...steps };
    return {
        messageId, key, token, steps: finished,
        has: (name) => Boolean(finished[name]),
        get: (name) => finished[name],
        async did(name, value = true) { finished[name] = value; await ask(messageId, key, "step", { token, name, value }); }
    };
}

// run(progress) → its result. { retry: true } (refused for now, cancelled) gives the card back; { nothing: true, why } ends it without
// effect (said, not called used); a throw gives it back with the finished steps kept.
export async function settle(message, key, run) {
    const claimed = await ask(message, key, "claim");
    if (!claimed?.ok) {
        ui.notifications?.warn?.(claimed?.why === "done" ? "That was already applied." : claimed?.why === "void" ? `That ended without effect${claimed.reason ? `: ${claimed.reason}` : ""}.` : claimed?.why === "pending" ? "Someone is applying that now." : "That card isn't there any more.");
        return { refused: claimed?.why ?? "gone" };
    }
    const progress = progressOf({ messageId: message.id, key, token: claimed.token, steps: claimed.steps });
    let result;
    try {
        result = await run(progress);
    } catch (error) {
        await ask(message, key, "release", { token: claimed.token }).catch(() => null);
        throw error;
    }
    await ask(message, key, result?.retry ? "release" : result?.nothing ? "void" : "done", { token: claimed.token, why: result?.why ?? null });
    return result;
}
export function registerSettle() {
    if (globalThis.CONFIG?.queries) CONFIG.queries[QUERY] = (data, { user } = {}) => step({ ...data, userId: user?.id ?? data?.userId });
}
