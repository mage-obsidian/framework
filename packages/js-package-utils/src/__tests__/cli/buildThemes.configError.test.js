// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ENTRY = fileURLToPath(new URL("../../cli/buildThemes.ts", import.meta.url));
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const SCRATCH_DIR = path.join(REPO_ROOT, ".claude-tmp");

let root;
let viteDir;

beforeEach(() => {
    mkdirSync(SCRATCH_DIR, { recursive: true });
    root = mkdtempSync(path.join(SCRATCH_DIR, "mo-build-cfg-err-"));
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

        it("exits with code 1 and prints CONTRACT_SOURCE_MISSING when a contract src path is absent", () => {
            mkdirSync(path.join(root, "app", "etc"), { recursive: true });
            writeFileSync(
                path.join(root, "app", "etc", "mage_obsidian_frontend_modules.json"),
                JSON.stringify({
                    schema_version: "1.2.0",
                    mode: "production",
                    modules: {
                        Vendor_Deleted: { src: "app/code/Vendor/Deleted" },
                    },
                    themes: {},
                    allModules: ["Vendor_Deleted"],
                    VUE_COMPONENTS_PATH: "components",
                    JS_PATH: "js",
                    FOLDERS_TO_WATCH: ["components", "js"],
                    ALLOWED_EXTENSIONS: ["js", "vue", "ts"],
                    MODULE_CSS_EXTEND_FILE: "module.extend.css",
                    MODULE_CONFIG_FILE: "module.config.ts",
                    THEME_CONFIG_FILE: "theme.config.js",
                    THEME_CSS_SOURCE_FILE: "theme.source.css",
                    THEME_FILES_PATH: "Theme",
                    LIB_PATH: "lib",
                }),
            );

            const result = run(["--theme", "all"]);

            expect(result.status).toBe(1);
            expect(result.stderr).toContain("CONTRACT_SOURCE_MISSING");
            expect(result.stderr).toContain("Vendor_Deleted");
        });
    },
);
