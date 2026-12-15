<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\Monorepo\ExitGate;

final class CriterionResult
{
    public function __construct(
        public readonly int $id,
        public readonly string $key,
        public readonly string $title,
        public readonly bool $required,
        public readonly array $violations,
        public readonly array $notes = [],
    ) {
    }

    public function passed(): bool
    {
        return $this->violations === [];
    }

    public function blocking(): bool
    {
        return $this->required && !$this->passed();
    }

    public function toArray(): array
    {
        return [
            'id' => $this->id,
            'key' => $this->key,
            'title' => $this->title,
            'required' => $this->required,
            'status' => $this->passed() ? 'pass' : 'fail',
            'violations' => $this->violations,
            'notes' => $this->notes,
        ];
    }
}
