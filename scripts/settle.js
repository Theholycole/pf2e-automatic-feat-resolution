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
export const isSettled = (message, key) => settledOf(message, key)?.status === "done";

// On the active GM: one step of a key's settlement.
async function step({ messageId, key, op, userId } = {}) {
    const message = game.messages.get(messageId);
    if (!message || typeof key !== "string" || !/^[\w:.-]{1,80}$/.test(key)) return { ok: false, why: "gone" };
    return serially(`${messageId}:${key}`, async () => {
        const now = settledOf(message, key);
        if (op === "claim") {
            if (now?.status === "done") return { ok: false, why: "done" };
            if (now?.status === "pending" && Date.now() - (now.at ?? 0) < STALE_MS) return { ok: false, why: "pending" };
            await message.update({ [`flags.${MODULE_ID}.settled.${key}`]: { status: "pending", by: userId, at: Date.now() } });
            return { ok: true };
        }
        if (op === "done") {
            await message.update({ [`flags.${MODULE_ID}.settled.${key}`]: { status: "done", by: userId, at: Date.now() } });
            return { ok: true };
        }
        if (op === "release" && now?.status === "pending" && now.by === userId) await message.update({ [`flags.${MODULE_ID}.settled.-=${key}`]: null });
        return { ok: true };
    });
}

function ask(message, key, op) {
    const gm = game.users.activeGM;
    if (!gm) return Promise.reject(new Error("no GM is connected to settle it"));
    if (gm.isSelf) return step({ messageId: message.id, key, op, userId: game.user.id });
    if (!gm.query) return Promise.reject(new Error(`can't reach ${gm.name}, the active GM`));
    return gm.query(QUERY, { messageId: message.id, key, op, userId: game.user.id });
}

// run() → its result; { retry: true } (refused, cancelled, nothing done) gives the card back. Its words when it wasn't run: why.
export async function settle(message, key, run) {
    const claimed = await ask(message, key, "claim");
    if (!claimed?.ok) {
        ui.notifications?.warn?.(claimed?.why === "done" ? "That was already applied." : claimed?.why === "pending" ? "Someone is applying that now." : "That card isn't there any more.");
        return { refused: claimed?.why ?? "gone" };
    }
    let result;
    try {
        result = await run();
    } catch (error) {
        await ask(message, key, "release").catch(() => null);
        throw error;
    }
    await ask(message, key, result?.retry ? "release" : "done");
    return result;
}

export function registerSettle() {
    if (globalThis.CONFIG?.queries) CONFIG.queries[QUERY] = (data, { user } = {}) => step({ ...data, userId: user?.id ?? data?.userId });
}
