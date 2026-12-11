// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import path from "path";
import configResolver from "../core/configResolver.ts";
import { getThemeChain } from "../core/themeChain.ts";
import fs from "fs";

export default function customAssetsResolverPlugin() {
    const CURRENT_THEME = process.env.CURRENT_THEME ?? "";
    const THEME_ASSETS_PATH = "web";
    const MODULE_ASSETS_PATH = "view/frontend/web";

    function tryResolveAssetPathByTheme(themeName: string, filePath: string): string | null {
        for (const name of getThemeChain(themeName)) {
            const themeAssetPath = path.join(configResolver.getThemeDefinition(name).src, filePath);
            if (fs.existsSync(themeAssetPath)) {
                return themeAssetPath;
            }
        }

        return null;
    }

    function tryResolveAssetPathByModule(moduleName: string, filePath: string): string | null {
        const moduleDefinition = configResolver.getModuleDefinition(moduleName);
        if (!moduleDefinition) {
            return null;
        }
        const assetPath = path.join(moduleDefinition.src, MODULE_ASSETS_PATH, filePath);
        if (fs.existsSync(assetPath)) {
            return assetPath;
        }
        return null;
    }

    const resolveAssetPath = (moduleName: string, filePath: string): string | null => {
        if (!filePath.startsWith("assets/")) {
            return null;
        }
        let assetSrc: string | null;
        if (moduleName === "Theme") {
            assetSrc = tryResolveAssetPathByTheme(
                CURRENT_THEME,
                path.join(THEME_ASSETS_PATH, filePath),
            );
        } else {
            assetSrc = tryResolveAssetPathByTheme(
                CURRENT_THEME,
                path.join(moduleName, THEME_ASSETS_PATH, filePath),
            );
        }
        if (!assetSrc) {
            assetSrc = tryResolveAssetPathByModule(moduleName, filePath);
        }

        return assetSrc;
    };

    return {
        name: "inherit-assets-resolver",
        resolveId: {
            order: "pre" as const,
            handler(id: string): string | undefined {
                if (!id) {
                    return;
                }
                const idParts = id.split("::");
                if (idParts.length === 1) {
                    return;
                }
                const [moduleName, filePath] = idParts;
                const assetSrc = resolveAssetPath(moduleName, filePath);
                if (!assetSrc) {
                    return;
                }
                return assetSrc;
            },
        },
    };
}
