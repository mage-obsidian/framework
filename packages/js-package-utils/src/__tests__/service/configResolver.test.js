// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const SCRATCH_DIR = path.join(REPO_ROOT, ".claude-tmp");

/**
 * The contract hash must be stable while the file is unchanged and must change
 * (via the mtime-guarded reload) when the contract is regenerated — this is what
 * lets downstream caches invalidate on a module enable/disable in a long-lived
 * process instead of serving results keyed only by theme.
 */
describe("configResolver contract hash + mtime reload", () => {
    let tmpDir;
    let tmpFile;

    beforeEach(() => {
        vi.resetModules();
        fs.mkdirSync(SCRATCH_DIR, { recursive: true });
        tmpDir = fs.mkdtempSync(path.join(SCRATCH_DIR, "config-resolver-"));
    });

    afterEach(() => {
        if (tmpDir && fs.existsSync(tmpDir)) {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    const writeContract = (file, contract, mtimeSeconds) => {
        fs.writeFileSync(file, JSON.stringify(contract));
        fs.utimesSync(file, new Date(mtimeSeconds * 1000), new Date(mtimeSeconds * 1000));
    };

    test("hash stays stable while unchanged and changes after a regeneration", async () => {
        tmpFile = path.join(tmpDir, "contract.json");
        const modADir = path.join(tmpDir, "a");
        const modBDir = path.join(tmpDir, "b");
        fs.mkdirSync(modADir, { recursive: true });
        fs.mkdirSync(modBDir, { recursive: true });
        const base = {
            schema_version: "1.0.0",
            mode: "developer",
            modules: { Vendor_A: { src: modADir } },
            themes: {},
            allModules: ["Vendor_A"],
            LIB_PATH: "lib",
        };
        writeContract(tmpFile, base, 10000);

        vi.doMock("#config/default.ts", () => ({
            __esModule: true,
            MAGENTO_ROOT: tmpDir,
            DEPENDENCY_CONFIG_FILE_PATH: tmpFile,
            OUTPUT_THEME_DIR: "web/generated",
        }));
        vi.doMock("#core/contractValidator.ts", () => ({
            __esModule: true,
            validateContract: () => ({ ok: true, errors: [] }),
        }));

        const configResolver = (await import("#core/configResolver.ts")).default;

        const firstHash = configResolver.getContractHash();
        expect(configResolver.getContractHash()).toBe(firstHash);

        writeContract(
            tmpFile,
            {
                ...base,
                modules: { Vendor_A: { src: modADir }, Vendor_B: { src: modBDir } },
                allModules: ["Vendor_A", "Vendor_B"],
            },
            20000,
        );

        expect(configResolver.getContractHash()).not.toBe(firstHash);
        expect(configResolver.getMagentoConfig().allModules).toEqual(["Vendor_A", "Vendor_B"]);
    });

    test("hands out absolute sources for a relative contract", async () => {
        tmpFile = path.join(tmpDir, "contract-rel.json");
        const modRelDir = path.join(tmpDir, "vendor/vendor/a");
        const themeRelDir = path.join(tmpDir, "app/design/frontend/Vendor/t");
        fs.mkdirSync(modRelDir, { recursive: true });
        fs.mkdirSync(themeRelDir, { recursive: true });
        writeContract(
            tmpFile,
            {
                schema_version: "1.1.0",
                mode: "default",
                modules: { Vendor_A: { src: "vendor/vendor/a" } },
                themes: { "Vendor/t": { src: "app/design/frontend/Vendor/t", parent: null } },
                allModules: ["Vendor_A"],
                LIB_PATH: "lib",
            },
            20000,
        );
        vi.doMock("#config/default.ts", () => ({
            __esModule: true,
            MAGENTO_ROOT: tmpDir,
            DEPENDENCY_CONFIG_FILE_PATH: tmpFile,
            OUTPUT_THEME_DIR: "web/generated",
        }));
        vi.doMock("#core/contractValidator.ts", () => ({
            __esModule: true,
            validateContract: () => ({ ok: true, errors: [] }),
        }));

        const configResolver = (await import("#core/configResolver.ts")).default;

        expect(configResolver.getModuleDefinition("Vendor_A").src).toBe(modRelDir);
        expect(configResolver.getThemeDefinition("Vendor/t").src).toBe(themeRelDir);
    });
});

describe("configResolver typed errors", () => {
    let tmpDir;
    let tmpFile;

    beforeEach(() => {
        vi.resetModules();
        fs.mkdirSync(SCRATCH_DIR, { recursive: true });
        tmpDir = fs.mkdtempSync(path.join(SCRATCH_DIR, "config-resolver-err-"));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        if (tmpDir && fs.existsSync(tmpDir)) {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    test("throws CONTRACT_READ_ERROR without calling process.exit when contract is missing", async () => {
        const missingFile = path.join(tmpDir, `obsidian-missing-${process.pid}-${Date.now()}.json`);
        const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => {
            throw new Error("unexpected process.exit");
        });

        vi.doMock("#config/default.ts", () => ({
            __esModule: true,
            MAGENTO_ROOT: "/srv/app",
            DEPENDENCY_CONFIG_FILE_PATH: missingFile,
            OUTPUT_THEME_DIR: "web/generated",
        }));

        const { default: configResolver, ConfigResolverError } =
            await import("#core/configResolver.ts");

        let caught;
        try {
            configResolver.getMagentoConfig();
        } catch (error) {
            caught = error;
        }

        expect(caught).toBeInstanceOf(ConfigResolverError);
        expect(caught.code).toBe("CONTRACT_READ_ERROR");
        expect(caught.format()).toContain(missingFile);
        expect(caught.format()).toContain("mage-obsidian:frontend:config --generate");
        expect(exitSpy).not.toHaveBeenCalled();
    });

    test("throws CONTRACT_PARSE_ERROR when contract JSON is malformed", async () => {
        tmpFile = path.join(tmpDir, "obsidian-malformed.json");
        fs.writeFileSync(tmpFile, "{not-valid-json");

        vi.doMock("#config/default.ts", () => ({
            __esModule: true,
            MAGENTO_ROOT: "/srv/app",
            DEPENDENCY_CONFIG_FILE_PATH: tmpFile,
            OUTPUT_THEME_DIR: "web/generated",
        }));

        const { default: configResolver, ConfigResolverError } =
            await import("#core/configResolver.ts");

        let caught;
        try {
            configResolver.getMagentoConfig();
        } catch (error) {
            caught = error;
        }

        expect(caught).toBeInstanceOf(ConfigResolverError);
        expect(caught.code).toBe("CONTRACT_PARSE_ERROR");
        expect(caught.format()).toContain(tmpFile);
    });

    test("throws CONTRACT_INVALID with validation details when contract fails validation", async () => {
        tmpFile = path.join(tmpDir, "obsidian-invalid.json");
        fs.writeFileSync(tmpFile, JSON.stringify({ schema_version: "0.0.1" }));

        vi.doMock("#config/default.ts", () => ({
            __esModule: true,
            MAGENTO_ROOT: "/srv/app",
            DEPENDENCY_CONFIG_FILE_PATH: tmpFile,
            OUTPUT_THEME_DIR: "web/generated",
        }));
        vi.doMock("#core/contractValidator.ts", () => ({
            __esModule: true,
            validateContract: () => ({
                ok: false,
                errors: ['Missing required key "modules".'],
            }),
        }));

        const { default: configResolver, ConfigResolverError } =
            await import("#core/configResolver.ts");

        let caught;
        try {
            configResolver.getMagentoConfig();
        } catch (error) {
            caught = error;
        }

        expect(caught).toBeInstanceOf(ConfigResolverError);
        expect(caught.code).toBe("CONTRACT_INVALID");
        expect(caught.details[0]).toContain('Missing required key "modules".');
        expect(caught.format()).toContain("Invalid MageObsidian frontend contract");
    });

    test("throws CONTRACT_SOURCE_MISSING when a module or theme src path does not exist on disk", async () => {
        tmpFile = path.join(tmpDir, "obsidian-missing-src.json");
        const presentModDir = path.join(tmpDir, "app/code/Vendor/Present");
        fs.mkdirSync(presentModDir, { recursive: true });
        fs.writeFileSync(
            tmpFile,
            JSON.stringify({
                schema_version: "1.2.0",
                mode: "production",
                modules: {
                    Vendor_Present: { src: "app/code/Vendor/Present" },
                    Vendor_Deleted: { src: "app/code/Vendor/Deleted" },
                },
                themes: {
                    "Vendor/missing-theme": {
                        src: "app/design/frontend/Vendor/missing-theme",
                        parent: null,
                    },
                },
                allModules: ["Vendor_Present", "Vendor_Deleted"],
                LIB_PATH: "lib",
            }),
        );

        vi.doMock("#config/default.ts", () => ({
            __esModule: true,
            MAGENTO_ROOT: tmpDir,
            DEPENDENCY_CONFIG_FILE_PATH: tmpFile,
            OUTPUT_THEME_DIR: "web/generated",
        }));
        vi.doMock("#core/contractValidator.ts", () => ({
            __esModule: true,
            validateContract: () => ({ ok: true, errors: [] }),
        }));

        const { default: configResolver, ConfigResolverError } =
            await import("#core/configResolver.ts");

        let caught;
        try {
            configResolver.getMagentoConfig();
        } catch (error) {
            caught = error;
        }

        expect(caught).toBeInstanceOf(ConfigResolverError);
        expect(caught.code).toBe("CONTRACT_SOURCE_MISSING");
        expect(caught.format()).toContain("CONTRACT_SOURCE_MISSING");
        expect(caught.format()).toContain('module "Vendor_Deleted"');
        expect(caught.format()).toContain(path.join(tmpDir, "app/code/Vendor/Deleted"));
        expect(caught.format()).toContain('theme "Vendor/missing-theme"');
    });
});
