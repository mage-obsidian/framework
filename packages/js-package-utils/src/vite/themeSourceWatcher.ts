// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import path from "node:path";
import configResolver from "../core/configResolver.ts";
import generateInterceptors from "../core/generateInterceptors.ts";
import moduleResolver from "../core/moduleResolver.ts";
import themeResolver from "../core/themeResolverSync.ts";
import {
    precompileCss,
    precompileJs,
    precompileJsconfig,
    precompileTsconfig,
} from "../core/preCompileFiles.ts";
import { MODULE_WEB_PATH } from "../config/default.ts";

const SOURCE_EXT = /\.(vue|ts|js)$/;
const CSS_EXT = /\.css$/;
const IGNORED = /[/\\](generated|\.precompiled|node_modules)[/\\]/;
const DEBOUNCE_MS = 150;

function isThemeConfigFile(file: string): boolean {
    const configFile = configResolver.getMagentoConfig().THEME_CONFIG_FILE ?? "theme.config.js";
    return path.basename(file) === configFile;
}

function collectWatchDirs(themeName: string): string[] {
    const dirs = new Set<string>();
    for (const [, definition] of configResolver.getModulesConfigArray()) {
        if (definition?.src) dirs.add(path.resolve(definition.src, MODULE_WEB_PATH));
    }
    const themes = configResolver.getMagentoConfig().themes;
    const seen = new Set<string>();
    let name: string | null | undefined = themeName;
    while (name && themes[name] && !seen.has(name)) {
        seen.add(name);
        if (themes[name].src) dirs.add(themes[name].src);
        name = themes[name].parent;
    }
    return [...dirs];
}

interface WatcherServer {
    watcher: {
        add(paths: string | readonly string[]): void;
        on(event: string, listener: (file: string) => void): void;
    };
    config: {
        logger: {
            info(msg: string): void;
            error(msg: string): void;
        };
    };
}

export default function themeSourceWatcher(themeName: string) {
    return {
        name: "mage-obsidian:theme-source-watcher",
        apply: "serve" as const,
        configureServer(server: WatcherServer) {
            for (const dir of collectWatchDirs(themeName)) {
                server.watcher.add(dir);
            }

            let timer: ReturnType<typeof setTimeout> | null = null;
            let running = false;
            let pendingJs = false;
            let pendingCss = false;
            let pendingThemeConfig = false;

            const regenerate = async () => {
                if (running) {
                    return;
                }
                const doJs = pendingJs;
                const doCss = pendingCss;
                const doThemeConfig = pendingThemeConfig;
                pendingJs = false;
                pendingCss = false;
                pendingThemeConfig = false;
                if (!doJs && !doCss && !doThemeConfig) {
                    return;
                }
                running = true;
                try {
                    if (doThemeConfig || doJs) {
                        themeResolver.invalidateTheme(themeName);
                    }
                    if (doJs) {
                        moduleResolver.invalidateTheme(themeName);
                        generateInterceptors.invalidateTheme(themeName);
                        await precompileJs(themeName);
                        await precompileCss(themeName);
                        await precompileJsconfig(themeName);
                        await precompileTsconfig(themeName);
                        server.config.logger.info(
                            `[mage-obsidian] sources changed — refreshed ${themeName} import resolution`,
                        );
                    } else if (doCss) {
                        await precompileCss(themeName);
                        server.config.logger.info(
                            `[mage-obsidian] styles changed — refreshed ${themeName} CSS imports`,
                        );
                    }
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    server.config.logger.error(
                        `[mage-obsidian] failed to refresh import resolution: ${message}`,
                    );
                } finally {
                    running = false;
                    if (pendingJs || pendingCss || pendingThemeConfig) {
                        schedule();
                    }
                }
            };

            const schedule = () => {
                if (timer) clearTimeout(timer);
                timer = setTimeout(regenerate, DEBOUNCE_MS);
            };

            const onStructuralChange = (file: string) => {
                if (IGNORED.test(file)) return;
                if (SOURCE_EXT.test(file)) {
                    pendingJs = true;
                    pendingCss = true;
                    if (isThemeConfigFile(file)) {
                        pendingThemeConfig = true;
                    }
                    schedule();
                } else if (CSS_EXT.test(file)) {
                    pendingCss = true;
                    schedule();
                }
            };

            const onFileChange = (file: string) => {
                if (IGNORED.test(file)) return;
                if (isThemeConfigFile(file)) {
                    pendingThemeConfig = true;
                    pendingCss = true;
                    schedule();
                }
            };

            server.watcher.on("add", onStructuralChange);
            server.watcher.on("unlink", onStructuralChange);
            server.watcher.on("change", onFileChange);
        },
    };
}
