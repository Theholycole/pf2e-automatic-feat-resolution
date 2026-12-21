import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

test("only Core installed: Feat starts and reads its own effects and resources", async (t) => {
    const root = mkdtempSync(join(tmpdir(), "feat-alone-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const source = fileURLToPath(new URL("../", import.meta.url));
    const manifest = JSON.parse(readFileSync(join(source, "module.json"), "utf8"));
    assert.deepEqual(manifest.relationships.requires.map(m => m.id), ["pf2e-resolution-core"]);
    assert.deepEqual(manifest.relationships.recommends ?? [], []);
    const dest = join(root, manifest.id);
    for (const name of ["package.json", "scripts", "src"]) cpSync(join(source, name), join(dest, name), { recursive: true });
    symlinkSync(join(source, "../pf2e-resolution-core"), join(root, "pf2e-resolution-core"), "junction");
    const { compileFeat } = await import(pathToFileURL(join(dest, "src/compiler/index.js")));
    const read = (value, itemReaders) => compileFeat({ name: "Recovery", type: "feat", system: {
        description: { value }, slug: "recovery", actionType: { value: "action" }, actions: { value: 1 },
        traits: { value: [] }, rules: [],
    } }, { dcs: { level: 8, class: 25 }, itemReaders });
    assert.equal(read("<p>You regain 1 Focus Point.</p>").builtin, "regain-point");
    assert.equal(read("<p>You recover @Damage[4d6[healing]|options:healing] Hit Points.</p>").resolution.kind, "check");
    assert.notEqual(read("<p>You Stride.</p>")?.builtin, "teleport");
    const moves = { movePlan: () => ({ builtin: "teleport" }) };
    assert.equal(read("<p>You Stride.</p>", moves)?.builtin, "teleport");
    assert.equal(read("<p>Stride twice, then make a melee Strike.</p>", moves), null);
    assert.notEqual(read("<p>Make a melee Strike.</p>")?.builtin, "strike-activity");
});
