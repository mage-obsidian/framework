<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendTwig\Test\Unit;

use PHPUnit\Framework\TestCase;

class ComposerManifestTest extends TestCase
{
    private const string FIRST_TWIG_WITHOUT_KNOWN_ADVISORIES = '3.31.1';

    public function testTwigFloorExcludesEveryReleaseWithAKnownAdvisory(): void
    {
        $manifest = json_decode(
            (string)file_get_contents(__DIR__ . '/../../../composer.json'),
            true,
            512,
            JSON_THROW_ON_ERROR
        );

        $constraint = $manifest['require']['twig/twig'] ?? '';
        $this->assertMatchesRegularExpression('/^\^\d+\.\d+(\.\d+)?$/', $constraint);

        $floor = implode('.', array_pad(explode('.', substr($constraint, 1)), 3, '0'));
        $this->assertTrue(
            version_compare($floor, self::FIRST_TWIG_WITHOUT_KNOWN_ADVISORIES, '>='),
            sprintf('twig/twig floor %s still allows an advisory fixed in %s.', $floor, self::FIRST_TWIG_WITHOUT_KNOWN_ADVISORIES)
        );
    }
}
