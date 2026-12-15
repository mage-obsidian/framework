<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\Monorepo\Test;

use MageObsidian\Monorepo\ExitGate\ArchiveInspectorInterface;

final class FakeArchiveInspector implements ArchiveInspectorInterface
{
    public function __construct(
        private array $entries = [],
        private readonly array $default = ['LICENSE', 'NOTICE', 'composer.json'],
    ) {
    }

    public function withEntries(string $archiveName, array $entries): void
    {
        $this->entries[$archiveName] = $entries;
    }

    public function entries(string $archivePath): array
    {
        return $this->entries[basename($archivePath)] ?? $this->default;
    }
}
