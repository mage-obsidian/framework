// This file is part of the MageObsidian - ModernFrontend project.
//
// SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
// SPDX-License-Identifier: MIT
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "path";
import { fileURLToPath } from "node:url";
import { COMMAND_NOT_FOUND, missingCommand, spawnTool, withLocalBin } from "../../cli/spawnTool.ts";

describe("withLocalBin", () => {
    it("puts the harness's own bin ahead of whatever PATH already had", () => {
        const env = withLocalBin({ PATH: "/usr/bin" }, "/var/www/html/vite");
        const [first, ...rest] = env.PATH.split(path.delimiter);

        expect(first).toBe(path.resolve("/var/www/html/vite", "node_modules", ".bin"));
        expect(rest).toEqual(["/usr/bin"]);
    });

    it("survives an environment with no PATH at all", () => {
        const env = withLocalBin({}, "/vite");

        expect(env.PATH).toBe(path.resolve("/vite", "node_modules", ".bin"));
    });

    it("carries the rest of the environment through untouched", () => {
        const env = withLocalBin({ PATH: "/usr/bin", CURRENT_THEME: "Acme/aurora" }, "/vite");

        expect(env.CURRENT_THEME).toBe("Acme/aurora");
    });
});

describe("missingCommand", () => {
    // A missing binary and a theme that does not compile are different problems
    // with different fixes, and 127 is the shell saying it never ran the tool.
    it("names the command and says it never ran", () => {
        const message = missingCommand("vue-tsc --noEmit");

        expect(message).toContain("vue-tsc --noEmit");
        expect(message).toContain("not installed or not on PATH");
        expect(message).toContain(String(COMMAND_NOT_FOUND));
    });
});

describe("spawnTool", () => {
    let dir;

    beforeEach(() => {
        dir = mkdtempSync(path.join(tmpdir(), "mo-spawn-tool-"));
    });

    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
    });

    it("executes a local bin without shell interpolation", async () => {
        const binDir = path.join(dir, "node_modules", ".bin");
        mkdirSync(binDir, { recursive: true });
        const binPath = path.join(binDir, "fake-tool");
        writeFileSync(
            binPath,
            `#!${process.execPath}\nprocess.stdout.write(JSON.stringify(process.argv.slice(2)));\n`,
            "utf8",
        );
        chmodSync(binPath, 0o755);

        const dangerousArg = `$(echo injected) "quoted" 'single' ; uname`;
        const result = await spawnTool("fake-tool", ["--flag", dangerousArg], {
            cwd: dir,
            env: { PATH: process.env.PATH },
        });

        expect(result.code).toBe(0);
        expect(JSON.parse(result.output)).toEqual(["--flag", dangerousArg]);
    });

    it("returns COMMAND_NOT_FOUND when the binary does not exist", async () => {
        const result = await spawnTool("definitely-not-a-real-binary-mage-obsidian", [], {
            cwd: dir,
            env: { PATH: "" },
        });

        expect(result.code).toBe(COMMAND_NOT_FOUND);
    });

    it("captures stderr and non-zero exit codes", async () => {
        const binDir = path.join(dir, "node_modules", ".bin");
        mkdirSync(binDir, { recursive: true });
        const binPath = path.join(binDir, "failing-tool");
        writeFileSync(
            binPath,
            `#!${process.execPath}\nprocess.stderr.write("boom");\nprocess.exit(2);\n`,
            "utf8",
        );
        chmodSync(binPath, 0o755);

        const result = await spawnTool("failing-tool", [], {
            cwd: dir,
            env: { PATH: process.env.PATH },
        });

        expect(result.code).toBe(2);
        expect(result.output).toBe("boom");
    });
});

describe("cli package entrypoints", () => {
    it("declares a node shebang on every bin CLI source", () => {
        const pkgPath = fileURLToPath(new URL("../../../package.json", import.meta.url));
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));

        expect(pkg.engines?.node).toBeTruthy();
        for (const distBin of Object.values(pkg.bin)) {
            const srcBin = path.resolve(
                path.dirname(pkgPath),
                String(distBin)
                    .replace(/^\.\/dist\//, "src/")
                    .replace(/\.js$/, ".ts"),
            );
            const firstLine = readFileSync(srcBin, "utf8").split("\n", 1)[0];
            expect(firstLine).toMatch(/^#!\s*\/usr\/bin\/env node$/);
        }
    });
});
