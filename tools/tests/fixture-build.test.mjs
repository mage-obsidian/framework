// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
    assertBuiltThemes,
    buildFixtureContract,
    runFixtureBuild,
} from "../fixture-build.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("buildFixtureContract produces valid 1.2.0 schema with two themes", () => {
    const contract = buildFixtureContract();
    assert.equal(contract.schema_version, "1.2.0");
    assert.equal(contract.mode, "production");
    assert.ok(Object.keys(contract.themes).length >= 2);
    assert.equal(contract.themes["Vendor/stack-child"].parent, "Vendor/stack-base");
    assert.ok(contract.allModules.includes("MageObsidian_ModernFrontend"));
});

test("assertBuiltThemes rejects missing or empty manifests", () => {
    const tempBase = path.join(REPO_ROOT, ".claude-tmp");
    fs.mkdirSync(tempBase, { recursive: true });
    const dir = fs.mkdtempSync(path.join(tempBase, "fixture-assert-"));
    try {
        assert.throws(() => assertBuiltThemes(dir), /Missing Vite manifest/);
        const manifestDir = path.join(
            dir,
            "app/design/frontend/Vendor/stack-base/web/generated/.vite",
        );
        fs.mkdirSync(manifestDir, { recursive: true });
        fs.writeFileSync(path.join(manifestDir, "manifest.json"), "{}");
        assert.throws(() => assertBuiltThemes(dir), /Empty Vite manifest/);
        fs.writeFileSync(
            path.join(manifestDir, "manifest.json"),
            JSON.stringify({ "entry.js": { file: "entry.js" } }),
        );
        assert.throws(() => assertBuiltThemes(dir), /Missing Vite license file/);
        fs.writeFileSync(path.join(manifestDir, "license.md"), "   \n");
        assert.throws(() => assertBuiltThemes(dir), /Empty Vite license file/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("runFixtureBuild succeeds on valid harness with two parallel themes and emits bundled runtime licenses", () => {
    const tempBase = path.join(REPO_ROOT, ".claude-tmp");
    fs.mkdirSync(tempBase, { recursive: true });
    const scenariosDir = fs.mkdtempSync(path.join(tempBase, "license-scenarios-"));
    try {
        const baseScenarios = path.join(
            REPO_ROOT,
            "packages/js-package-utils/src/__tests__/magento_scenarios",
        );
        fs.cpSync(baseScenarios, scenariosDir, { recursive: true });
        const runtimeEntryDir = path.join(
            scenariosDir,
            "app/code/Vendor/InterceptorTarget/view/frontend/web/js",
        );
        fs.mkdirSync(runtimeEntryDir, { recursive: true });
        fs.writeFileSync(
            path.join(runtimeEntryDir, "runtime-licenses.js"),
            [
                'import { ref } from "vue";',
                'import { createPinia } from "pinia";',
                'import { useToggle } from "@vueuse/core";',
                'import { CheckIcon } from "@heroicons/vue/24/solid";',
                "globalThis.__moLicenseProbe = [ref, createPinia, useToggle, CheckIcon];",
                "",
            ].join("\n"),
        );

        const manifests = runFixtureBuild({
            repoRoot: REPO_ROOT,
            scenariosSrc: scenariosDir,
            concurrency: 2,
        });
        for (const themeCode of ["Vendor/stack-base", "Vendor/stack-child"]) {
            assert.ok(manifests[themeCode].entriesCount > 0);
            for (const pkg of ["vue", "pinia", "@vueuse/core", "@heroicons/vue"]) {
                assert.match(
                    manifests[themeCode].licenseContent,
                    new RegExp(`##\\s+${pkg.replace("/", "\\/")}\\s+-\\s+`),
                );
            }
        }
    } finally {
        fs.rmSync(scenariosDir, { recursive: true, force: true });
    }
});

test("runFixtureBuild fails when vite.config.js imports a missing engine export", () => {
    const tempBase = path.join(REPO_ROOT, ".claude-tmp");
    fs.mkdirSync(tempBase, { recursive: true });
    const brokenHarness = fs.mkdtempSync(path.join(tempBase, "broken-harness-"));
    try {
        const srcHarness = path.join(REPO_ROOT, "packages/component-modern-frontend/vite");
        fs.cpSync(srcHarness, brokenHarness, {
            recursive: true,
            filter: (src) => path.basename(src) !== "node_modules",
        });
        const configPath = path.join(brokenHarness, "vite.config.js");
        const original = fs.readFileSync(configPath, "utf8");
        fs.writeFileSync(
            configPath,
            `import { nonExistentSymbolForB1Test } from "mage-obsidian/vite/sharedPlugins.ts";\nnonExistentSymbolForB1Test();\n${original}\n`,
        );
        assert.throws(
            () => runFixtureBuild({ repoRoot: REPO_ROOT, harnessSrc: brokenHarness }),
            /exited with code/,
        );
    } finally {
        fs.rmSync(brokenHarness, { recursive: true, force: true });
    }
});
