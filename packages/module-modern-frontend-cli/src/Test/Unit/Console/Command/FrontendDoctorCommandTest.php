<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendCli\Test\Unit\Console\Command;

use Magento\Framework\App\Config\ScopeConfigInterface;
use Magento\Framework\App\Filesystem\DirectoryList;
use Magento\Framework\App\State;
use Magento\Framework\Filesystem\DriverInterface;
use Magento\Framework\Module\ModuleListInterface;
use Magento\Framework\ObjectManager\ConfigLoaderInterface;
use Magento\Store\Model\StoreManagerInterface;
use MageObsidian\ModernFrontend\Api\ConfigManagerInterface;
use MageObsidian\ModernFrontend\Api\Data\ConfigInterface;
use MageObsidian\ModernFrontend\Model\Config\ConfigProvider;
use MageObsidian\ModernFrontend\Service\Cms\DeltaStylesheet;
use MageObsidian\ModernFrontend\Service\Cms\TailwindCli;
use MageObsidian\ModernFrontend\Service\Dev\AdobeCommerceInventory;
use MageObsidian\ModernFrontend\Service\Dev\DevDiagnostics;
use MageObsidian\ModernFrontend\Service\Dev\HttpProberInterface;
use MageObsidian\ModernFrontend\Service\Dev\ModuleCoverageProvider;
use MageObsidian\ModernFrontendCli\Console\Command\FrontendDoctorCommand;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Tester\CommandTester;

class FrontendDoctorCommandTest extends TestCase
{
    protected function setUp(): void
    {
        if (!interface_exists(ConfigManagerInterface::class)) {
            $this->markTestSkipped('the framework package is not installed beside this one');
        }
    }

    public function testRendersModuleCoverageMatrixSectionAndSummary(): void
    {
        $state = $this->createStub(State::class);
        $state->method('getMode')->willReturn(State::MODE_PRODUCTION);

        $configProvider = $this->createStub(ConfigProvider::class);
        $configProvider->method('isHmrEnabled')->willReturn(false);

        $configManager = $this->createStub(ConfigManagerInterface::class);
        $configManager->method('hasConfig')->willReturn(true);
        $configManager->method('get')->willReturn([
            'schema_version' => ConfigInterface::SCHEMA_VERSION,
            'modules' => [],
            'themes' => [],
        ]);
        $configManager->method('detectDrift')->willReturn([
            'modules' => ['added' => [], 'removed' => [], 'changed' => []],
            'themes' => ['added' => [], 'removed' => [], 'changed' => []],
        ]);

        $directoryList = $this->createStub(DirectoryList::class);
        $directoryList->method('getRoot')->willReturn('/magento');

        $fileDriver = $this->createStub(DriverInterface::class);
        $fileDriver->method('isExists')->willReturnCallback(
            static fn(string $path): bool => in_array($path, [
                '/magento/vite/package.json',
                '/magento/vite/node_modules/mage-obsidian/package.json',
            ], true)
        );
        $fileDriver->method('fileGetContents')->willReturnCallback(
            static fn(string $path): string => match ($path) {
                '/magento/vite/package.json' => '{"dependencies":{"mage-obsidian":"^4.5.0"}}',
                '/magento/vite/node_modules/mage-obsidian/package.json' => '{"version":"4.5.0"}',
                default => '',
            }
        );

        $diConfigLoader = $this->createStub(ConfigLoaderInterface::class);
        $diConfigLoader->method('load')->willReturn([]);

        $scopeConfig = $this->createStub(ScopeConfigInterface::class);
        $scopeConfig->method('getValue')->willReturn('2');

        $storeManager = $this->createStub(StoreManagerInterface::class);
        $storeManager->method('getStores')->willReturn([]);

        $tailwind = $this->createStub(TailwindCli::class);
        $tailwind->method('isAvailable')->willReturn(true);
        $tailwind->method('getBinaryPath')->willReturn('/magento/bin/tailwindcss');
        $tailwind->method('getVersion')->willReturn('4.1.0');

        $cmsDelta = $this->createStub(DeltaStylesheet::class);
        $cmsDelta->method('state')->willReturn(['classes' => 0, 'unresolved' => [], 'bytes' => 0, 'hash' => '']);
        $cmsDelta->method('baselineStatuses')->willReturn([]);

        $moduleList = $this->createStub(ModuleListInterface::class);
        $moduleList->method('getNames')->willReturn([]);

        $coverageProvider = $this->createStub(ModuleCoverageProvider::class);
        $coverageProvider->method('collect')->willReturn([
            'entries' => [
                ['module' => 'Magento_Catalog', 'status' => 'covered', 'by' => ['MageObsidian_Catalog']],
                ['module' => 'Magento_Csp', 'status' => 'adopted', 'by' => ['MageObsidian_ModernFrontend']],
                ['module' => 'Magento_Wishlist', 'status' => 'uncovered', 'by' => []],
                ['module' => 'MageObsidian_Catalog', 'status' => 'native-obsidian', 'by' => []],
            ],
            'counts' => [
                'covered' => 1,
                'adopted' => 1,
                'native-obsidian' => 1,
                'uncovered' => 1,
            ],
        ]);

        $command = new FrontendDoctorCommand(
            $state,
            $configProvider,
            $configManager,
            $this->createStub(HttpProberInterface::class),
            new DevDiagnostics(),
            $directoryList,
            $fileDriver,
            $diConfigLoader,
            $scopeConfig,
            $storeManager,
            $tailwind,
            $cmsDelta,
            $moduleList,
            new AdobeCommerceInventory(),
            $coverageProvider
        );

        $tester = new CommandTester($command);
        $exitCode = $tester->execute([]);
        $display = $tester->getDisplay();

        $this->assertSame(Command::SUCCESS, $exitCode);
        $this->assertStringContainsString('Module Coverage', $display);
        $this->assertStringContainsString('Magento_Catalog', $display);
        $this->assertStringContainsString('covered', $display);
        $this->assertStringContainsString('adopted', $display);
        $this->assertStringContainsString('native-obsidian', $display);
        $this->assertStringContainsString('uncovered', $display);
        $this->assertStringContainsString(
            'Coverage summary: 1 covered, 1 adopted, 1 native-obsidian, 1 uncovered.',
            $display
        );
    }
}
