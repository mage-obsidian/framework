// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_THEMES = {
    "Vendor/stack-base": {
        src: "app/design/frontend/Vendor/stack-base",
        parent: null,
    },
    "Vendor/stack-child": {
        src: "app/design/frontend/Vendor/stack-child",
        parent: "Vendor/stack-base",
    },
};

const DEFAULT_MODULES = {
    MageObsidian_ModernFrontend: {
        src: "app/code/MageObsidian/ModernFrontend",
        universal: true,
    },
    Vendor_InterceptorTarget: {
        src: "app/code/Vendor/InterceptorTarget",
    },
    Vendor_InterceptorPluginEarly: {
        src: "app/code/Vendor/InterceptorPluginEarly",
    },
    Vendor_InterceptorPluginLate: {
        src: "app/code/Vendor/InterceptorPluginLate",
    },
};

export function buildFixtureContract(themes = DEFAULT_THEMES, modules = DEFAULT_MODULES) {
    return {
        schema_version: "1.2.0",
        mode: "production",
        modules,
        themes,
        allModules: Object.keys(modules),
        VUE_COMPONENTS_PATH: "components",
        JS_PATH: "js",
        FOLDERS_TO_WATCH: ["components", "js", "css"],
        ALLOWED_EXTENSIONS: [".vue", ".js", ".ts", ".css"],
        MODULE_CSS_EXTEND_FILE: "module.extend.css",
        MODULE_CONFIG_FILE: "module.config.js",
        THEME_CONFIG_FILE: "theme.config.js",
        THEME_CSS_SOURCE_FILE: "theme.source.css",
        THEME_FILES_PATH: "web",
        LIB_PATH: "lib",
    };
}

export function assertBuiltThemes(magentoRoot, themes = DEFAULT_THEMES) {
    const manifests = {};
    for (const [themeCode, def] of Object.entries(themes)) {
        const manifestPath = path.join(
            magentoRoot,
            def.src,
            "web/generated/.vite/manifest.json",
        );
        if (!fs.existsSync(manifestPath)) {
            throw new Error(`Missing Vite manifest for ${themeCode} at ${manifestPath}`);
        }
        const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        const entries = Object.keys(parsed);
        if (entries.length === 0) {
            throw new Error(`Empty Vite manifest for ${themeCode}`);
        }
        const licensePath = path.join(
            magentoRoot,
            def.src,
            "web/generated/.vite/license.md",
        );
        if (!fs.existsSync(licensePath)) {
            throw new Error(`Missing Vite license file for ${themeCode} at ${licensePath}`);
        }
        const licenseContent = fs.readFileSync(licensePath, "utf8").trim();
        if (licenseContent.length === 0) {
            throw new Error(`Empty Vite license file for ${themeCode} at ${licensePath}`);
        }
        manifests[themeCode] = {
            manifestPath,
            entriesCount: entries.length,
            licensePath,
            licenseContent,
        };
    }
    return manifests;
}

function runCommand(command, args, cwd, env) {
    const result = spawnSync(command, args, {
        cwd,
        env,
        stdio: "inherit",
        shell: false,
    });
    if (result.error) {
        throw result.error;
    }
    if (result.status !== 0) {
        throw new Error(`${command} ${args.join(" ")} exited with code ${result.status}`);
    }
}

export function runFixtureBuild(options = {}) {
    const repoRoot = path.resolve(
        options.repoRoot ?? path.dirname(path.dirname(fileURLToPath(import.meta.url))),
    );
    const harnessSrc = path.resolve(
        options.harnessSrc ?? path.join(repoRoot, "packages/component-modern-frontend/vite"),
    );
    const scenariosSrc = path.resolve(
        options.scenariosSrc ??
            path.join(repoRoot, "packages/js-package-utils/src/__tests__/magento_scenarios"),
    );
    const modernFrontendSrc = path.resolve(
        options.modernFrontendSrc ?? path.join(repoRoot, "packages/module-modern-frontend/src"),
    );
    const concurrency = String(options.concurrency ?? 2);
    const keep = Boolean(options.keep);
    const registry = options.registry ?? "";

    const tempBase =
        options.tempBase ??
        process.env.RUNNER_TEMP ??
        path.join(repoRoot, ".claude-tmp");
    fs.mkdirSync(tempBase, { recursive: true });
    const workDir = fs.mkdtempSync(path.join(tempBase, "fixture-build-"));

    try {
        const viteDir = path.join(workDir, "vite");
        const magentoDir = path.join(workDir, "magento");

        fs.cpSync(harnessSrc, viteDir, {
            recursive: true,
            filter: (src) => {
                const rel = path.relative(harnessSrc, src);
                const first = rel.split(path.sep)[0];
                return first !== "node_modules" && first !== ".precompiled";
            },
        });
        fs.cpSync(scenariosSrc, magentoDir, { recursive: true });
        fs.cpSync(
            modernFrontendSrc,
            path.join(magentoDir, "app/code/MageObsidian/ModernFrontend"),
            { recursive: true },
        );

        const contractDir = path.join(magentoDir, "app/etc");
        fs.mkdirSync(contractDir, { recursive: true });
        fs.writeFileSync(
            path.join(contractDir, "mage_obsidian_frontend_modules.json"),
            JSON.stringify(buildFixtureContract(), null, 2),
        );

        fs.writeFileSync(
            path.join(viteDir, ".env"),
            [
                "VITE_SERVER_HOST=localhost",
                "VITE_SERVER_PORT=5173",
                "VITE_SERVER_SECURE=false",
                "VITE_HMR_PATH=/__vite_ping",
                "VITE_SERVER_ALLOWED_HOSTS=localhost",
                "",
            ].join("\n"),
        );

        const installArgs = ["install", "--frozen-lockfile"];
        if (registry) {
            installArgs.push(`--registry=${registry}`);
        }
        const env = {
            ...process.env,
            NODE_ENV: "production",
            MAGE_OBSIDIAN_MAGENTO_ROOT: magentoDir,
            MAGE_OBSIDIAN_BUILD_CONCURRENCY: concurrency,
            pnpm_config_minimum_release_age_exclude: '["mage-obsidian"]',
        };

        runCommand("pnpm", installArgs, viteDir, env);
        runCommand("pnpm", ["run", "build"], viteDir, env);

        return assertBuiltThemes(magentoDir);
    } finally {
        if (!keep) {
            fs.rmSync(workDir, { recursive: true, force: true });
        }
    }
}

function parseCliArgs(argv) {
    const opts = {};
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === "--keep") {
            opts.keep = true;
        } else if (arg === "--registry" && argv[i + 1]) {
            opts.registry = argv[++i];
        } else if (arg === "--concurrency" && argv[i + 1]) {
            opts.concurrency = Number(argv[++i]);
        } else if (arg === "--harness" && argv[i + 1]) {
            opts.harnessSrc = argv[++i];
        }
    }
    return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const result = runFixtureBuild(parseCliArgs(process.argv.slice(2)));
    for (const [themeCode, info] of Object.entries(result)) {
        console.log(`fixture-build OK: ${themeCode} (${info.entriesCount} manifest entries)`);
    }
}
