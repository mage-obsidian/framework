#! /usr/bin/env node
// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { Command } from "commander";
import { execSync, spawn } from "child_process";
import os from "os";
import readlineSync from "readline-sync";
import fs from "fs";
import path from "path";
import chalk from "chalk";
import configResolver, {
    ConfigResolverError,
    type ThemeDefinition,
} from "../core/configResolver.ts";
import preCompileMagentoFiles from "../core/preCompileMagentoFiles.ts";
import { writeCmsBaseline } from "../core/cmsBaseline.ts";
import runWithConcurrency from "../utils/runWithConcurrency.ts";
import { resolveConcurrency } from "../utils/buildConcurrency.ts";
import { selectThemeForDevServer } from "./selectTheme.ts";
import { missingEnvFor } from "./envRequirements.ts";
import { COMMAND_NOT_FOUND, missingCommand, withLocalBin } from "./spawnTool.ts";
import dotenv from "dotenv";
dotenv.config();

const program = new Command();

program
    .option("--theme <theme>", "Specify the active theme")
    .option("--dev-server", "Run the development server for a specific theme")
    .option("--typecheck", "Type-check theme sources with vue-tsc instead of building");

program.parse(process.argv);

const options = program.opts();

function exitOnConfigError(error: unknown): never {
    if (error instanceof ConfigResolverError) {
        console.error(error.format());
        process.exit(1);
    }
    throw error;
}

let themesConfig: Record<string, ThemeDefinition>;
try {
    themesConfig = configResolver.getMagentoConfig().themes;
} catch (error) {
    exitOnConfigError(error);
}

let theme: string;
if (options.devServer) {
    const selected = selectThemeForDevServer(
        options.theme,
        Object.keys(themesConfig),
        Boolean(process.stdin.isTTY),
        (themes) => readlineSync.keyInSelect(themes, "Select a theme to serve"),
    );
    if (!selected) {
        console.error(
            chalk.red(
                "Error: The --theme option is required when using --dev-server. " +
                    "Pass --theme <Vendor/theme>, or run from an interactive terminal to pick one.",
            ),
        );
        process.exit(1);
    }
    theme = selected;
} else {
    theme = options.theme || "all";
}

const executeCommand = (command: string) => {
    try {
        execSync(command, { stdio: "inherit" });
    } catch (error) {
        console.error(chalk.red(`Command failed: ${command}`), error);
        process.exit(1);
    }
};

function tryCreateEnvFile() {
    const defaultEnvVars = {
        VITE_SERVER_HOST: "phpfpm",
        VITE_SERVER_PORT: "5173",
        VITE_SERVER_SECURE: "true",
        VITE_HMR_PATH: "/__vite_ping",
        MAGENTO_HOST: "magento.test",
        VITE_SERVER_ALLOWED_HOSTS: "magento.test,localhost",
    };

    console.log(chalk.blue("Creating `.env` file with default or user-provided values..."));

    const envFilePath = path.resolve(process.cwd(), ".env");
    if (fs.existsSync(envFilePath)) {
        console.log(chalk.green(".env file already exists."));
        return;
    }

    let envContent = "";
    for (const [key, defaultValue] of Object.entries(defaultEnvVars)) {
        const userInput = readlineSync.question(
            chalk.yellow(`Enter value for ${key} (default: ${defaultValue}): `),
            {
                defaultInput: defaultValue,
            },
        );
        envContent += `${key}=${userInput || defaultValue}\n`;
    }

    fs.writeFileSync(envFilePath, envContent);
    console.log(chalk.green(".env file created successfully."));
}

function validateEnv(devServer: boolean) {
    const missing = missingEnvFor(devServer, process.env);
    if (missing.length === 0) {
        return;
    }
    console.error(chalk.red(`Missing required environment variables: ${missing.join(", ")}`));
    if (process.stdin.isTTY) {
        tryCreateEnvFile();
        console.log(chalk.green("Please restart the script after setting up the .env file."));
    }
    process.exit(1);
}

/**
 * Build a single theme in its own child process. Each child gets its own
 * CURRENT_THEME env so several themes can build concurrently without sharing
 * in-process state. Output is buffered and printed as a labeled block on exit
 * to keep parallel logs readable. Never rejects — failures surface via the
 * returned exit code so sibling builds aren't aborted.
 *
 * @param {string} themeName
 * @returns {Promise<{ themeName: string, code: number }>}
 */
const spawnBuild = (themeName: string) =>
    new Promise<{ themeName: string; code: number }>((resolve) => {
        const command = "vite build";
        const child = spawn(command, {
            shell: true,
            env: { ...withLocalBin(process.env, process.cwd()), CURRENT_THEME: themeName },
        });
        const chunks: Buffer[] = [];
        child.stdout.on("data", (data: Buffer) => chunks.push(data));
        child.stderr.on("data", (data: Buffer) => chunks.push(data));
        const finish = (code: number | null) => {
            const exitCode = code ?? 1;
            console.log(chalk.cyan(`\n=== ${themeName} ===`));
            process.stdout.write(Buffer.concat(chunks).toString());
            if (exitCode === 0) {
                console.log(chalk.green(`✓ ${themeName} built`));
            } else {
                console.error(
                    chalk.red(
                        exitCode === COMMAND_NOT_FOUND
                            ? `✗ ${themeName}: ${missingCommand(command)}`
                            : `✗ ${themeName} failed (exit ${exitCode})`,
                    ),
                );
            }
            resolve({ themeName, code: exitCode });
        };
        child.on("close", finish);
        child.on("error", (error) => {
            chunks.push(Buffer.from(String(error?.stack ?? error)));
            finish(1);
        });
    });

const buildThemes = async (themeNames: string[]) => {
    const limit = resolveConcurrency(
        process.env.MAGE_OBSIDIAN_BUILD_CONCURRENCY,
        themeNames.length,
        os.cpus()?.length ?? 2,
    );
    console.log(
        chalk.cyan(
            `Building ${themeNames.length} theme(s) (concurrency ${limit}): ${themeNames.join(", ")}`,
        ),
    );

    const results = await runWithConcurrency(
        themeNames,
        (themeName) => spawnBuild(themeName),
        limit,
    );

    const failed = results.filter((result) => result.code !== 0);
    if (failed.length > 0) {
        console.error(
            chalk.red(`Build failed for: ${failed.map((result) => result.themeName).join(", ")}`),
        );
        process.exit(1);
    }

    // Only for what actually built: a baseline next to a stylesheet that was
    // never produced would tell the storefront it covers classes it does not.
    for (const { themeName } of results) {
        await writeCmsBaseline(themeName);
    }
};

/**
 * Type-check one assembled theme with vue-tsc. The theme's generated
 * tsconfig.typecheck.json (materialized by precompile) carries the full
 * `Vendor_Module::` paths, so every cross-module seam resolves. vue-tsc (not
 * plain tsc) is required to check inside `<script setup lang="ts">` SFCs. Output
 * is buffered and printed as a labeled block; never rejects — failures surface
 * via the exit code so sibling themes still run.
 *
 * @param {string} themeName
 * @returns {Promise<{ themeName: string, code: number }>}
 */
const spawnTypecheck = (themeName: string) =>
    new Promise<{ themeName: string; code: number }>((resolve) => {
        const themeDefinition = configResolver.getThemeDefinition(themeName);
        const tsconfigPath = path.join(themeDefinition.src, "tsconfig.typecheck.json");
        const command = `vue-tsc --noEmit -p "${tsconfigPath}"`;
        const child = spawn(command, {
            shell: true,
            env: { ...withLocalBin(process.env, process.cwd()), CURRENT_THEME: themeName },
        });
        const chunks: Buffer[] = [];
        child.stdout.on("data", (data: Buffer) => chunks.push(data));
        child.stderr.on("data", (data: Buffer) => chunks.push(data));
        const finish = (code: number | null) => {
            const exitCode = code ?? 1;
            console.log(chalk.cyan(`\n=== ${themeName} (typecheck) ===`));
            process.stdout.write(Buffer.concat(chunks).toString());
            if (exitCode === 0) {
                console.log(chalk.green(`✓ ${themeName} type-checks`));
            } else {
                console.error(
                    chalk.red(
                        exitCode === COMMAND_NOT_FOUND
                            ? `✗ ${themeName}: ${missingCommand(command)}`
                            : `✗ ${themeName} has type errors (exit ${exitCode})`,
                    ),
                );
            }
            resolve({ themeName, code: exitCode });
        };
        child.on("close", finish);
        child.on("error", (error) => {
            chunks.push(Buffer.from(String(error?.stack ?? error)));
            finish(1);
        });
    });

const typecheckThemes = async (themeNames: string[]) => {
    // Materialize each theme's tsconfig.typecheck.json + inheritance map in-process
    // (idempotent, cached by contract hash) before spawning vue-tsc against it.
    for (const themeName of themeNames) {
        await preCompileMagentoFiles(themeName);
    }
    console.log(
        chalk.cyan(`Type-checking ${themeNames.length} theme(s): ${themeNames.join(", ")}`),
    );

    const results = await runWithConcurrency(
        themeNames,
        (themeName) => spawnTypecheck(themeName),
        1,
    );

    const failed = results.filter((result) => result.code !== 0);
    if (failed.length > 0) {
        console.error(
            chalk.red(`Type check failed for: ${failed.map((r) => r.themeName).join(", ")}`),
        );
        process.exit(1);
    }
};

const runDevServer = (themeName: string) => {
    console.log(chalk.cyan(`Starting development server for theme: ${themeName}`));
    try {
        const theme = themesConfig[themeName];
        if (!theme) {
            console.error(chalk.red(`Theme "${themeName}" does not exist.`));
            process.exit(1);
        }

        process.env.CURRENT_THEME = themeName;
        executeCommand("vite");
    } catch (error) {
        console.error(
            chalk.red(`Failed to start development server for theme "${themeName}":`),
            error,
        );
    }
};

validateEnv(Boolean(options.devServer));

if (options.devServer) {
    runDevServer(theme);
} else {
    let themeNames;
    if (theme === "all") {
        themeNames = Object.keys(themesConfig);
    } else if (themesConfig[theme]) {
        themeNames = [theme];
    } else {
        console.error(chalk.red(`Theme "${theme}" does not exist.`));
        process.exit(1);
    }
    try {
        if (options.typecheck) {
            await typecheckThemes(themeNames);
        } else {
            await buildThemes(themeNames);
        }
    } catch (error) {
        exitOnConfigError(error);
    }
}
