// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { spawn } from "node:child_process";
import path from "path";

/**
 * The exit code a shell returns when the command it was asked to run does not
 * exist. It is not a failure of the theme's sources, so it must not be reported
 * as one.
 */
export const COMMAND_NOT_FOUND = 127;

/**
 * The environment a spawned tool runs in. `vite` and `vue-tsc` are dependencies
 * of the harness rather than global installs, so the package manager's script
 * runner is the only thing that normally puts them on PATH. Prepending the
 * harness's own `.bin` makes the command work whichever way the CLI was
 * invoked.
 */
export const withLocalBin = (env: NodeJS.ProcessEnv, cwd: string): NodeJS.ProcessEnv => ({
    ...env,
    PATH: [path.resolve(cwd, "node_modules", ".bin"), env.PATH]
        .filter(Boolean)
        .join(path.delimiter),
});

export const missingCommand = (command: string): string =>
    `could not run \`${command}\`: it is not installed or not on PATH (exit ${COMMAND_NOT_FOUND})`;

export interface SpawnToolOptions {
    env?: NodeJS.ProcessEnv;
    cwd?: string;
}

export interface SpawnToolResult {
    code: number;
    output: string;
}

export const spawnTool = (
    command: string,
    args: string[],
    options: SpawnToolOptions = {},
): Promise<SpawnToolResult> =>
    new Promise<SpawnToolResult>((resolve) => {
        const cwd = options.cwd ?? process.cwd();
        const child = spawn(command, args, {
            cwd,
            env: withLocalBin(options.env ?? process.env, cwd),
            shell: false,
        });
        const chunks: Buffer[] = [];
        let settled = false;

        child.stdout.on("data", (data: Buffer) => chunks.push(data));
        child.stderr.on("data", (data: Buffer) => chunks.push(data));

        const finish = (code: number) => {
            if (settled) return;
            settled = true;
            resolve({ code, output: Buffer.concat(chunks).toString() });
        };

        child.on("close", (code) => finish(code ?? 1));
        child.on("error", (error: NodeJS.ErrnoException) => {
            if (error?.code === "ENOENT") {
                finish(COMMAND_NOT_FOUND);
                return;
            }
            chunks.push(Buffer.from(String(error?.stack ?? error)));
            finish(1);
        });
    });
