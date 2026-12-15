// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import generateInterceptorsService, {
    type GeneratedInterceptorEntry,
} from "../core/generateInterceptors.ts";
import moduleResolver from "../core/moduleResolver.ts";
import themeResolver from "../core/themeResolverSync.ts";

const VIRTUAL_PREFIX = "\0interceptor:";
const WATCHED_EXT = /\.(?:js|ts|mjs|cjs)$/;
const IGNORED_PATH = /[/\\](?:generated|\.precompiled|node_modules)[/\\]/;

interface ResolveContext {
    resolve(
        source: string,
        importer?: string,
        options?: { skipSelf?: boolean },
    ): Promise<{ id: string } | null>;
}

interface ModuleNodeLike {
    id?: string | null;
    file?: string | null;
}

interface DevServerLike {
    watcher: {
        on(event: string, listener: (file: string) => void): void;
    };
    moduleGraph?: {
        getModuleById?(id: string): ModuleNodeLike | undefined;
        getModulesByFile?(file: string): Set<ModuleNodeLike> | undefined;
        invalidateModule?(mod: ModuleNodeLike): void;
    };
    ws?: {
        send(payload: { type: string; path?: string }): void;
    };
    config?: {
        logger?: {
            info?(msg: string): void;
            warn?(msg: string): void;
            error?(msg: string): void;
        };
    };
}

interface HotUpdateContext {
    file: string;
    server: DevServerLike;
    modules?: ModuleNodeLike[];
}

export default function interceptorsPlugin(options: { themeName?: string } = {}) {
    const themeName = options.themeName ?? process.env.CURRENT_THEME;
    const interceptorsMap = new Map<string, GeneratedInterceptorEntry>();
    let refreshInFlight: Promise<void> | null = null;
    let queuedRefresh: { file: string; event: string; server: DevServerLike } | null = null;

    const populateMap = async (): Promise<Map<string, GeneratedInterceptorEntry>> => {
        const nextMap = new Map<string, GeneratedInterceptorEntry>();
        if (!themeName) {
            return nextMap;
        }
        const interceptors = await generateInterceptorsService.generateInterceptors(themeName);
        for (const key in interceptors) {
            const data = interceptors[key];
            if (data?.targetPath) {
                nextMap.set(data.targetPath, data);
            }
        }
        return nextMap;
    };

    const invalidateModuleById = (server: DevServerLike, id: string): ModuleNodeLike | null => {
        const graph = server.moduleGraph;
        if (!graph?.getModuleById || !graph.invalidateModule) {
            return null;
        }
        const mod = graph.getModuleById(id);
        if (mod) {
            graph.invalidateModule(mod);
            return mod;
        }
        return null;
    };

    const invalidateModulesByFile = (server: DevServerLike, file: string): ModuleNodeLike[] => {
        const graph = server.moduleGraph;
        if (!graph?.getModulesByFile || !graph.invalidateModule) {
            return [];
        }
        const mods = graph.getModulesByFile(file);
        if (!mods) {
            return [];
        }
        const invalidated: ModuleNodeLike[] = [];
        for (const mod of mods) {
            graph.invalidateModule(mod);
            invalidated.push(mod);
        }
        return invalidated;
    };

    const runSingleRefresh = async (
        file: string,
        event: string,
        server: DevServerLike,
    ): Promise<ModuleNodeLike[]> => {
        if (!themeName) {
            return [];
        }
        const previousMap = new Map(interceptorsMap);

        if (event === "add" || event === "unlink" || /(?:module|theme)\.config\./.test(file)) {
            themeResolver.invalidateTheme?.(themeName);
            moduleResolver.invalidateTheme?.(themeName);
        }
        generateInterceptorsService.invalidateTheme?.(themeName);

        const nextMap = await populateMap();
        interceptorsMap.clear();
        for (const [targetPath, entry] of nextMap) {
            interceptorsMap.set(targetPath, entry);
        }

        const affectedTargets = new Set<string>();
        const allTargetPaths = new Set([...previousMap.keys(), ...nextMap.keys()]);
        for (const targetPath of allTargetPaths) {
            const prev = previousMap.get(targetPath);
            const next = nextMap.get(targetPath);
            const touchesChangedFile =
                targetPath === file ||
                prev?.interceptors?.some((item) => item.path === file) === true ||
                next?.interceptors?.some((item) => item.path === file) === true;
            if (!prev || !next || prev.source !== next.source || touchesChangedFile) {
                affectedTargets.add(targetPath);
            }
        }

        const invalidated: ModuleNodeLike[] = [];
        const keyIntercepted = generateInterceptorsService.KEY_INTERCEPTED ?? "originalIntercepted";
        for (const targetPath of affectedTargets) {
            const virtualMod = invalidateModuleById(server, `${VIRTUAL_PREFIX}${targetPath}`);
            if (virtualMod) invalidated.push(virtualMod);

            const targetMod = invalidateModuleById(server, targetPath);
            if (targetMod) invalidated.push(targetMod);

            const originalMod = invalidateModuleById(server, `${targetPath}?${keyIntercepted}`);
            if (originalMod) invalidated.push(originalMod);

            invalidated.push(...invalidateModulesByFile(server, targetPath));
        }

        if (file) {
            invalidated.push(...invalidateModulesByFile(server, file));
        }

        if (affectedTargets.size > 0) {
            server.ws?.send({ type: "full-reload" });
        }

        return invalidated;
    };

    const scheduleRefresh = (file: string, event: string, server: DevServerLike): Promise<void> => {
        if (!themeName || !file || file.startsWith("\0") || IGNORED_PATH.test(file)) {
            return Promise.resolve();
        }
        if (!WATCHED_EXT.test(file)) {
            return Promise.resolve();
        }

        if (refreshInFlight) {
            queuedRefresh = { file, event, server };
            return refreshInFlight;
        }

        const execute = async (): Promise<void> => {
            try {
                await runSingleRefresh(file, event, server);
            } catch (error) {
                const msg = error instanceof Error ? error.message : String(error);
                if (server.config?.logger?.error) {
                    server.config.logger.error(`[mage-obsidian:interceptors] ${msg}`);
                } else {
                    console.warn(`[mage-obsidian:interceptors] ${msg}`);
                }
            } finally {
                const next = queuedRefresh;
                queuedRefresh = null;
                refreshInFlight = null;
                if (next) {
                    refreshInFlight = scheduleRefresh(next.file, next.event, next.server);
                    await refreshInFlight;
                }
            }
        };

        refreshInFlight = execute();
        return refreshInFlight;
    };

    return {
        name: "mage-obsidian:interceptors",
        enforce: "pre" as const,

        async buildStart() {
            interceptorsMap.clear();
            if (!themeName) {
                console.warn(
                    "[mage-obsidian:interceptors] themeName option is missing. Interceptors will not be generated.",
                );
                return;
            }

            const nextMap = await populateMap();
            for (const [targetPath, data] of nextMap) {
                interceptorsMap.set(targetPath, data);
            }
        },

        configureServer(server: DevServerLike) {
            server.watcher.on("add", (file: string) => {
                void scheduleRefresh(file, "add", server);
            });
            server.watcher.on("change", (file: string) => {
                void scheduleRefresh(file, "change", server);
            });
            server.watcher.on("unlink", (file: string) => {
                void scheduleRefresh(file, "unlink", server);
            });
        },

        async handleHotUpdate(ctx: HotUpdateContext) {
            if (
                !themeName ||
                !ctx.file ||
                IGNORED_PATH.test(ctx.file) ||
                !WATCHED_EXT.test(ctx.file)
            ) {
                return undefined;
            }
            await scheduleRefresh(ctx.file, "change", ctx.server);
            return undefined;
        },

        resolveId: {
            order: "pre" as const,
            async handler(
                this: ResolveContext,
                source: string,
                importer?: string,
            ): Promise<string | null> {
                if (interceptorsMap.size === 0 || source.startsWith("\0")) return null;

                const resolution = await this.resolve(source, importer, { skipSelf: true });

                if (!resolution || !resolution.id || resolution.id.includes("?")) return null;

                const resolvedId = resolution.id;

                if (interceptorsMap.has(resolvedId)) {
                    const virtualId = `${VIRTUAL_PREFIX}${resolvedId}`;

                    if (importer === virtualId) {
                        return null;
                    }

                    return virtualId;
                }

                return null;
            },
        },

        load(id: string): string | null {
            if (id.startsWith(VIRTUAL_PREFIX)) {
                const data = interceptorsMap.get(id.slice(VIRTUAL_PREFIX.length));

                if (data) {
                    return data.source;
                }
            }
            return null;
        },
    };
}
