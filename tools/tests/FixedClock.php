<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\Monorepo\Test;

use DateTimeImmutable;
use DateTimeZone;
use MageObsidian\Monorepo\ExitGate\ClockInterface;

final class FixedClock implements ClockInterface
{
    public function __construct(private readonly string $moment = '2026-12-14T00:00:00Z')
    {
    }

    public function now(): DateTimeImmutable
    {
        return new DateTimeImmutable($this->moment, new DateTimeZone('UTC'));
    }
}
