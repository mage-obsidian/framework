<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\Monorepo\ExitGate;

final class ProcessCommandRunner implements CommandRunnerInterface
{
    public function run(array $command, string $workingDirectory, array $environment = []): CommandResult
    {
        if ($command === [] || !is_dir($workingDirectory)) {
            return new CommandResult(127, sprintf('cannot run command in %s', $workingDirectory));
        }

        $process = @proc_open(
            $command,
            [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']],
            $pipes,
            $workingDirectory,
            $environment === [] ? null : array_merge(getenv(), $environment),
        );
        if (!is_resource($process)) {
            return new CommandResult(127, sprintf('cannot start %s', (string) $command[0]));
        }

        fclose($pipes[0]);
        $output = $this->drain([$pipes[1], $pipes[2]]);

        return new CommandResult(proc_close($process), $output);
    }

    private function drain(array $streams): string
    {
        foreach ($streams as $stream) {
            stream_set_blocking($stream, false);
        }

        $output = '';
        while ($streams !== []) {
            $read = $streams;
            $write = null;
            $except = null;
            if (stream_select($read, $write, $except, 1) === false) {
                break;
            }
            foreach ($read as $stream) {
                $chunk = (string) fread($stream, 8192);
                $output .= $chunk;
                if ($chunk === '' && feof($stream)) {
                    fclose($stream);
                    unset($streams[array_search($stream, $streams, true)]);
                }
            }
        }

        return $output;
    }
}
