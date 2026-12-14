<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\Monorepo;

final class ReleaseGuard
{
    public const string ENGINE_TAG_PREFIX = 'engine-';

    private const string HARNESS = 'component-modern-frontend/vite';
    private const string ENGINE_PACKAGE = 'mage-obsidian';

    public static function violations(string $root, string $tag): array
    {
        $engineOnly = str_starts_with($tag, self::ENGINE_TAG_PREFIX);
        $version = $engineOnly ? substr($tag, strlen(self::ENGINE_TAG_PREFIX)) : $tag;
        if (preg_match('/^(\d+)\.(\d+)\.\d+$/', $version, $parts) !== 1) {
            return [sprintf('"%s" is not a X.Y.Z or %sX.Y.Z tag', $tag, self::ENGINE_TAG_PREFIX)];
        }

        if ($engineOnly) {
            return self::npmVersionViolations($root, $version);
        }

        $constraint = sprintf('^%s.%s', $parts[1], $parts[2]);
        $alias = sprintf('%s.x-dev', $parts[1]);
        $manifests = self::manifests($root, 'composer.json');
        $internal = array_column($manifests, 'name');
        $violations = [];

        foreach ($manifests as $directory => $manifest) {
            foreach (['require', 'require-dev'] as $section) {
                foreach ($manifest[$section] ?? [] as $dependency => $required) {
                    if (in_array($dependency, $internal, true) && $required !== $constraint) {
                        $violations[] = sprintf('%s requires %s %s, expected %s', $directory, $dependency, $required, $constraint);
                    } elseif (is_string($required) && self::isDevConstraint($required)) {
                        $violations[] = sprintf('%s requires %s %s, dev constraints are not allowed in a release', $directory, $dependency, $required);
                    }
                }
            }
            $branchAlias = $manifest['extra']['branch-alias']['dev-master'] ?? 'nothing';
            if ($branchAlias !== $alias) {
                $violations[] = sprintf('%s aliases dev-master to %s, expected %s', $directory, $branchAlias, $alias);
            }
        }

        return [
            ...$violations,
            ...self::npmVersionViolations($root, $version),
            ...self::harnessViolations($root, $version),
        ];
    }

    private static function npmVersionViolations(string $root, string $version): array
    {
        $violations = [];
        foreach (self::manifests($root, 'package.json') as $directory => $package) {
            if (($package['private'] ?? false) === true) {
                continue;
            }
            if (($package['version'] ?? 'none') !== $version) {
                $violations[] = sprintf('%s is at version %s, expected %s', $directory, $package['version'] ?? 'none', $version);
            }
        }

        return $violations;
    }

    private static function harnessViolations(string $root, string $version): array
    {
        $manifestPath = sprintf('%s/packages/%s/package.json', $root, self::HARNESS);
        if (!is_file($manifestPath)) {
            return [];
        }

        $manifest = json_decode((string) file_get_contents($manifestPath), true, 512, JSON_THROW_ON_ERROR);
        $required = $manifest['dependencies'][self::ENGINE_PACKAGE] ?? 'nothing';
        $violations = [];
        if ($required !== '^' . $version) {
            $violations[] = sprintf('%s requires %s %s, expected ^%s', self::HARNESS, self::ENGINE_PACKAGE, $required, $version);
        }

        $lockfilePath = sprintf('%s/packages/%s/pnpm-lock.yaml', $root, self::HARNESS);
        $lockfile = is_file($lockfilePath) ? (string) file_get_contents($lockfilePath) : '';
        if (!str_contains($lockfile, sprintf("\n  %s@%s:", self::ENGINE_PACKAGE, $version))) {
            $violations[] = sprintf('%s lockfile does not install %s@%s', self::HARNESS, self::ENGINE_PACKAGE, $version);
        }

        return $violations;
    }

    private static function manifests(string $root, string $file): array
    {
        $manifests = [];
        foreach (glob(sprintf('%s/packages/*/%s', $root, $file)) ?: [] as $path) {
            $manifests[basename(dirname($path))] = json_decode((string) file_get_contents($path), true, 512, JSON_THROW_ON_ERROR);
        }
        ksort($manifests);

        return $manifests;
    }

    private static function isDevConstraint(string $constraint): bool
    {
        return preg_match('/(^|[\s|,])dev-|(\.x-dev|@dev)($|[\s|,])/i', $constraint) === 1;
    }
}
