// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
    define: {
        __MAGE_OBSIDIAN_DEV__: false,
    },
    resolve: {
        alias: [
            {
                find: /^MageObsidian_ModernFrontend::js\/(.*)$/,
                replacement: fileURLToPath(
                    new URL("./src/view/frontend/web/js/$1.ts", import.meta.url),
                ),
            },
            {
                find: "mage-obsidian/runtime",
                replacement: fileURLToPath(
                    new URL("../js-package-utils/src/runtime", import.meta.url),
                ),
            },
        ],
    },
    test: {
        environment: "node",
        include: ["src/Test/Js/**/*.test.js"],
    },
});
