<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\Monorepo\Test;

use MageObsidian\Monorepo\ExitGate\CommandResult;
use MageObsidian\Monorepo\ExitGate\CommandRunnerInterface;

final class FakeCommandRunner implements CommandRunnerInterface
{
    public array $calls = [];

    private array $rules = [];

    public function on(string $fragment, int $exitCode = 0, string $output = ''): void
    {
        array_unshift($this->rules, [$fragment, new CommandResult($exitCode, $output)]);
    }

    public function run(array $command, string $workingDirectory, array $environment = []): CommandResult
    {
        $line = implode(' ', $command);
        $this->calls[] = $line;
        foreach ($this->rules as [$fragment, $result]) {
            if (str_contains($line, $fragment)) {
                return $result;
            }
        }

        return new CommandResult(0);
    }

    public function ran(string $fragment): bool
    {
        foreach ($this->calls as $call) {
            if (str_contains($call, $fragment)) {
                return true;
            }
        }

        return false;
    }
}
