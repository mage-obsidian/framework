import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ENTRY = fileURLToPath(new URL("../../cli/buildThemes.ts", import.meta.url));

let root;
let viteDir;

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "mo-build-cfg-err-"));
    viteDir = path.join(root, "vite");
    mkdirSync(viteDir);
});

afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

function run(args) {
    return spawnSync(process.execPath, [ENTRY, ...args], {
        cwd: viteDir,
        env: { ...process.env, MAGE_OBSIDIAN_MAGENTO_ROOT: root },
        input: "",
        encoding: "utf8",
        timeout: 60000,
    });
}

describe.skipIf(!process.features.typescript)(
    "mage-obsidian:build-themes contract error exit handling",
    () => {
        it("exits with code 1 and prints formatted error when contract file is missing", () => {
            const result = run(["--theme", "Vendor/theme-a"]);

            expect(result.status).toBe(1);
            expect(result.stderr).toContain("Error reading configuration file");
            expect(result.stderr).toContain("mage-obsidian:frontend:config --generate");
        });

        it("exits with code 1 and prints validation errors when contract is invalid", () => {
            mkdirSync(path.join(root, "app", "etc"), { recursive: true });
            writeFileSync(
                path.join(root, "app", "etc", "mage_obsidian_frontend_modules.json"),
                JSON.stringify({ schema_version: "0.0.1" }),
            );

            const result = run(["--theme", "Vendor/theme-a"]);

            expect(result.status).toBe(1);
            expect(result.stderr).toContain("Invalid MageObsidian frontend contract");
            expect(result.stderr).toContain("Schema version mismatch");
        });
    },
);
