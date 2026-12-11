// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import generateInterceptorsService from "../core/generateInterceptors.ts";

const VIRTUAL_PREFIX = "\0interceptor:";

export default function interceptorsPlugin(options: { themeName?: string } = {}) {
    const themeName = options.themeName ?? process.env.CURRENT_THEME;
    const interceptorsMap = new Map(); // path -> interceptorData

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

            const interceptors = await generateInterceptorsService.generateInterceptors(themeName);

            // Create a map for fast lookup by file path
            for (const key in interceptors) {
                const data = interceptors[key];
                if (data.targetPath) {
                    interceptorsMap.set(data.targetPath, data);
                }
            }
        },

        resolveId: {
            order: "pre" as const,
            async handler(source: string, importer?: string) {
                if (interceptorsMap.size === 0 || source.startsWith("\0")) return null;

                const resolution = await this.resolve(source, importer, { skipSelf: true });

                if (!resolution || !resolution.id || resolution.id.includes("?")) return null;

                const resolvedId = resolution.id;

                if (interceptorsMap.has(resolvedId)) {
                    const virtualId = `${VIRTUAL_PREFIX}${resolvedId}`;

                    // Check if we are inside the interceptor trying to import the original
                    if (importer === virtualId) {
                        return null; // Allow original import
                    }

                    return virtualId;
                }

                return null;
            },
        },

        load(id: string) {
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
