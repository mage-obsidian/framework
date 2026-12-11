// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import fs from "fs";
import path from "path";

/**
 * Recursively searches a module's source folders for component files — matched by
 * the extensions each folder declares (`directory.ext`) — and organizes them into
 * an object.
 *
 * @param {string} moduleName - The name of the module to associate the files with.
 * @param moduleDir
 * @param directories
 * @returns {Promise<Object>} - A promise that resolves to an object where:
 *   - The keys are unique identifiers for the files, formed by combining
 *     subdirectories and file names (e.g., `Vendor_ModuleName/FilePath`).
 *   - The values are the full relative paths to the files within the `components` folder.
 * @throws {Error} - Throws an error if duplicate file names (with different extensions) are found.
 */
export interface FolderSearchConfig {
    src: string;
    ext: readonly string[];
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

async function getFilesFromFolders(
    moduleName: string,
    moduleDir: string,
    directories: readonly FolderSearchConfig[],
): Promise<Record<string, string>> {
    const componentsDir = path.resolve(moduleDir);
    // oxlint-disable-next-line only-used-in-recursion
    const getFilesFromFolderWithExt = async (
        dir: string,
        folderToSearch: string,
        extArr: readonly string[],
        baseDir = "",
    ): Promise<Record<string, string>[]> => {
        if (!fs.existsSync(dir)) return [];
        const entries = await fs.promises.readdir(dir, { withFileTypes: true });
        const keyRegistered = new Set<string>();

        const files = await Promise.all(
            entries.map(
                async (
                    entry,
                ): Promise<Record<string, string>[] | Record<string, string> | null> => {
                    const fullPath = path.join(dir, entry.name);
                    const relativePath = path.join(baseDir, entry.name);
                    if (entry.isDirectory()) {
                        return await getFilesFromFolderWithExt(
                            fullPath,
                            folderToSearch,
                            extArr,
                            relativePath,
                        );
                    } else if (
                        entry.isFile() &&
                        extArr.some((ext) => entry.name.endsWith(`.${ext}`)) &&
                        !/\.(test|spec)\.[jt]sx?$/.test(entry.name)
                    ) {
                        const fileName = path.parse(entry.name).name;
                        let key = baseDir === "" ? fileName : `${baseDir}/${fileName}`;
                        key = `${moduleName}/${folderToSearch}/${key}`;
                        const filePath = path.join(dir, entry.name);
                        if (keyRegistered.has(key)) {
                            throw new Error(
                                `Duplicate file names detected: The file "${filePath}".`,
                            );
                        }
                        keyRegistered.add(key);
                        return { [key]: filePath };
                    }
                    return null;
                },
            ),
        );
        return files.flatMap((entry) => {
            if (!entry) return [];
            return Array.isArray(entry) ? entry : [entry];
        });
    };

    try {
        const resultEntries: Record<string, string>[] = [];
        for (const directory of directories) {
            const folderPath = path.resolve(componentsDir, directory.src);
            const filesArray = await getFilesFromFolderWithExt(
                folderPath,
                directory.src,
                directory.ext,
            );
            resultEntries.push(...filesArray);
        }
        const merged: Record<string, string> = {};
        for (const item of resultEntries) {
            Object.assign(merged, item);
        }

        return merged;
    } catch (err) {
        throw new Error(
            `Error while processing JavaScript or Vue files in the components folder of module "${moduleName}": ${errorMessage(err)}`,
            { cause: err },
        );
    }
}

export default getFilesFromFolders;
