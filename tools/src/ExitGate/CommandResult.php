<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\Monorepo\ExitGate;

final class CommandResult
{
    public function __construct(
        public readonly int $exitCode,
        public readonly string $output = '',
    ) {
    }

    public function succeeded(): bool
    {
        return $this->exitCode === 0;
    }
}
