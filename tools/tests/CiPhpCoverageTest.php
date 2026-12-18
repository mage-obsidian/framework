<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\Monorepo\Test;

use PHPUnit\Framework\TestCase;
use SimpleXMLElement;

final class CiPhpCoverageTest extends TestCase
{
    private const string ROOT = __DIR__ . '/../..';

    public function testEveryGroupExcludedFromTheDefaultRunHasItsOwnCiStep(): void
    {
        $config = new SimpleXMLElement((string)file_get_contents(self::ROOT . '/phpunit.xml'));
        $excluded = array_map('strval', $config->xpath('/phpunit/groups/exclude/group') ?: []);
        $workflow = (string)file_get_contents(self::ROOT . '/.github/workflows/ci.yml');

        self::assertNotSame([], $excluded);
        foreach ($excluded as $group) {
            self::assertMatchesRegularExpression(
                '/run:\s*vendor\/bin\/phpunit\s+--group\s+' . preg_quote($group, '/') . '\b/',
                $workflow,
                sprintf('phpunit group "%s" is excluded from the default run and never runs in CI', $group)
            );
        }
    }
}
