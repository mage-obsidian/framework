// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import inheritModuleResolver from "./inheritModuleResolver.ts";
import inheritAssetsModuleResolver from "./inheritAssetsModuleResolver.ts";
import defaultNodeResolve from "./defaultNodeResolver.ts";
import unresolvedModuleGuard from "./unresolvedModuleGuard.ts";
import islandComponentsPlugin from "./islandComponentsPlugin.ts";
import interceptorsPlugin from "./interceptorsPlugin.ts";
import preCompileMagentoFiles from "../core/preCompileMagentoFiles.ts";
import configResolver from "../core/configResolver.ts";
import { MAGENTO_ROOT, MODULE_WEB_PATH, PRECOMPILED_FOLDER } from "../config/default.ts";
import fs from "node:fs";
import path from "node:path";

/**
 * The framework's module-resolution plugin chain: `Vendor_Module::` component
 * and asset resolution plus the node-package fallback. Resolution order is
 * governed by each plugin's resolveId `order` ('pre'/'post'), not by array
 * position, so this group can sit anywhere in a consumer's plugin list.
 *
 * Shared so the dev/build config, component tests, auto-import and the
 * playground all resolve imports through the exact same chain instead of each
 * reimplementing it and drifting.
 */
export function getResolverPlugins(options: { themeName?: string } = {}) {
    return [
        interceptorsPlugin(options),
        inheritModuleResolver(),
        inheritAssetsModuleResolver(),
        islandComponentsPlugin(options),
        defaultNodeResolve,
        unresolvedModuleGuard(),
    ];
}

/**
 * Ensure a theme's precompiled entries exist on disk before a build/test/story
 * run. Idempotent per (theme, contract hash). Any consumer that resolves
 * `Vendor_Module::` imports MUST call this first: without it the resolver map
 * is empty and those imports resolve to undefined with no error.
 */
export function ensurePrecompiled(themeName: string): Promise<void> {
    return preCompileMagentoFiles(themeName);
}

export function getThemeCacheDir(themeName: string, harnessDir: string = process.cwd()): string {
    if (themeName.trim() === "") {
        throw new Error("A theme name is required to place its Vite cache");
    }

    return path.resolve(
        harnessDir,
        "node_modules/.vite",
        themeName.replace(/[^A-Za-z0-9_-]/g, "_"),
    );
}

function tryRealpath(candidate: string | undefined | null): string | null {
    if (!candidate || typeof candidate !== "string") {
        return null;
    }
    try {
        return fs.realpathSync(candidate);
    } catch {
        return null;
    }
}

export function getFsAllowList(harnessDir: string, magentoRoot: string = MAGENTO_ROOT): string[] {
    const resolvedMagentoRoot = tryRealpath(magentoRoot) ?? path.resolve(magentoRoot);
    const exposesMagentoRoot = (dir: string): boolean => {
        const relative = path.relative(dir, resolvedMagentoRoot);
        return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
    };

    const themes = configResolver.getThemesConfigArray();
    const moduleWebRoots = configResolver
        .getModulesConfigArray()
        .map(([, definition]) => definition?.src)
        .filter((src): src is string => Boolean(src))
        .filter((src) => !exposesMagentoRoot(tryRealpath(src) ?? path.resolve(src)))
        .map((src) => path.join(src, MODULE_WEB_PATH));

    const themeRoots = themes
        .map(([, definition]) => definition?.src)
        .filter((src): src is string => Boolean(src))
        .filter((src) => !exposesMagentoRoot(tryRealpath(src) ?? path.resolve(src)));

    const generatedDirs = [
        path.resolve(harnessDir, PRECOMPILED_FOLDER),
        path.resolve(PRECOMPILED_FOLDER),
        ...themeRoots.map((src) => configResolver.getOutputDirFromTheme(src)),
    ];

    const candidates = [
        ...moduleWebRoots,
        ...themeRoots,
        harnessDir,
        path.join(harnessDir, "node_modules"),
        ...generatedDirs,
    ];

    const resolved = candidates
        .map((candidate) => tryRealpath(candidate))
        .filter((dir): dir is string => dir !== null)
        .filter((dir) => !exposesMagentoRoot(dir));

    return [...new Set(resolved)];
}

const escapeGlob = (value: string): string => value.replace(/[\\*?[\]{}()!+@|]/g, "\\$&");

export function getFsDenyList(magentoRoot: string = MAGENTO_ROOT): string[] {
    const root = escapeGlob(magentoRoot.split(path.sep).join("/"));
    return [
        `${root}/app/etc/**`,
        `${root}/var/**`,
        `${root}/pub/media/**`,
        "auth.json",
        ".env*",
        "*.sql",
        "*.gz",
        "**/.git/**",
        "*.{crt,pem,key,p12,pfx,cer,der}",
        ".npmrc",
        ".yarnrc.yml",
    ];
}
