<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\Monorepo\ExitGate;

final class GateReport
{
    public function __construct(
        public readonly string $version,
        public readonly string $manifestPath,
        public readonly ?string $step,
        public readonly array $criteria,
        public readonly array $sequence,
    ) {
    }

    public function passed(): bool
    {
        foreach ($this->criteria as $criterion) {
            if ($criterion->blocking()) {
                return false;
            }
        }

        return true;
    }

    public function criterion(int $id): ?CriterionResult
    {
        foreach ($this->criteria as $criterion) {
            if ($criterion->id === $id) {
                return $criterion;
            }
        }

        return null;
    }

    public function toArray(): array
    {
        return [
            'version' => $this->version,
            'manifest' => $this->manifestPath,
            'step' => $this->step,
            'passed' => $this->passed(),
            'criteria' => array_map(static fn (CriterionResult $criterion): array => $criterion->toArray(), $this->criteria),
            'releaseSequence' => $this->sequence,
        ];
    }

    public function toJson(): string
    {
        return json_encode($this->toArray(), JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    }

    public function render(): string
    {
        $lines = [sprintf('Release exit gate %s (%s)', $this->version, $this->manifestPath), ''];
        $lines[] = sprintf(' %-3s %-34s %-9s %s', '#', 'Criterion', 'Status', 'Violations');
        foreach ($this->criteria as $criterion) {
            $status = $criterion->passed() ? 'PASS' : ($criterion->required ? 'FAIL' : 'WARN');
            $lines[] = sprintf(' %-3d %-34s %-9s %d', $criterion->id, $criterion->title, $status, count($criterion->violations));
        }

        foreach ($this->criteria as $criterion) {
            if ($criterion->violations === []) {
                continue;
            }
            $lines[] = '';
            $lines[] = sprintf('[%d] %s', $criterion->id, $criterion->title);
            foreach ($criterion->violations as $violation) {
                $lines[] = '  - ' . $violation;
            }
        }

        $lines[] = '';
        $lines[] = 'Cut sequence (criterion 8):';
        foreach ($this->sequence as $index => $entry) {
            $lines[] = sprintf(
                '  %d. %-22s %-9s %s',
                $index + 1,
                $entry['id'],
                $entry['completed'] ? '[done]' : '[pending]',
                $entry['command'],
            );
        }

        $lines[] = '';
        $lines[] = $this->passed()
            ? sprintf('RESULT: PASS%s', $this->step !== null ? sprintf(' (step %s authorized)', $this->step) : '')
            : 'RESULT: BLOCKED';

        return implode("\n", $lines) . "\n";
    }
}
