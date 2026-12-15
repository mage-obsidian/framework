<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontend\Test\Unit\Service\Dev;

use MageObsidian\ModernFrontend\Service\Dev\ModuleCoverageMatrix;
use PHPUnit\Framework\TestCase;

class ModuleCoverageMatrixTest extends TestCase
{
    public function testClassifiesCoveredAdoptedNativeObsidianAndUncoveredStorefrontModules(): void
    {
        $matrix = new ModuleCoverageMatrix();

        $result = $matrix->build(
            storefrontModules: [
                'Magento_Catalog',
                'Magento_Csp',
                'Magento_Wishlist',
                'ObsidianOS_Catalog',
            ],
            enabledCompatibleModules: [
                'ObsidianOS_Catalog' => [
                    'covers' => ['Magento_Catalog', 'Magento_NotInstalled'],
                    'adopts' => [],
                ],
                'ObsidianOS_ModernFrontend' => [
                    'covers' => [],
                    'adopts' => ['Magento_Csp'],
                ],
            ],
            allEnabledModules: [
                'Magento_Backend',
                'Magento_Catalog',
                'Magento_Csp',
                'Magento_Wishlist',
                'ObsidianOS_Catalog',
                'ObsidianOS_ModernFrontend',
            ]
        );

        $this->assertSame(
            [
                'covered' => 1,
                'adopted' => 1,
                'native-obsidian' => 2,
                'uncovered' => 1,
            ],
            $result['counts']
        );

        $this->assertSame(
            [
                ['module' => 'Magento_Catalog', 'status' => 'covered', 'by' => ['ObsidianOS_Catalog']],
                ['module' => 'Magento_Csp', 'status' => 'adopted', 'by' => ['ObsidianOS_ModernFrontend']],
                ['module' => 'Magento_Wishlist', 'status' => 'uncovered', 'by' => []],
                ['module' => 'ObsidianOS_Catalog', 'status' => 'native-obsidian', 'by' => []],
                ['module' => 'ObsidianOS_ModernFrontend', 'status' => 'native-obsidian', 'by' => []],
            ],
            $result['entries']
        );
    }
}
