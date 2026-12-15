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
use Magento\Framework\App\PageCache\Identifier;
use Magento\Framework\App\State;
use Magento\Framework\Exception\LocalizedException;
use Magento\Framework\Filesystem\DriverInterface;
use Magento\Framework\Module\ModuleListInterface;
use Magento\Framework\ObjectManager\ConfigLoaderInterface;
use Magento\Framework\Phrase;
use Magento\Store\Model\Store;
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

final class FrontendDoctorCommandTest extends TestCase
{
    protected function setUp(): void
    {
        if (!interface_exists(ConfigManagerInterface::class)) {
            $this->markTestSkipped('the framework package is not installed beside this one');
        }
    }

    public function testWarnsWhenTailwindCliVersionDiffersFromInstalledOxideWithoutDownloading(): void
    {
        $tailwind = $this->createStub(TailwindCli::class);
        $tailwind->method('getBinaryPath')->willReturn('/magento/bin/tailwindcss');
        $tailwind->method('isAvailable')->willReturn(true);
        $tailwind->method('getVersion')->willReturn('4.2.0');

        $files = [
            '/magento/vite/.env' => "VITE_SERVER_HOST=127.0.0.1\nVITE_SERVER_PORT=5173\nVITE_SERVER_SECURE=0\nVITE_HMR_PATH=/@vite\nMAGENTO_HOST=shop.test\nVITE_SERVER_ALLOWED_HOSTS=shop.test\n",
            '/magento/vite/package.json' => '{"dependencies":{"mage-obsidian":"^4.4.2"}}',
            '/magento/vite/node_modules/mage-obsidian/package.json' => '{"name":"mage-obsidian","version":"4.4.2"}',
            '/magento/vite/node_modules/.pnpm/@tailwindcss+oxide@4.3.1/node_modules/@tailwindcss/oxide/package.json' => '{"name":"@tailwindcss/oxide","version":"4.3.1"}',
        ];
        $dirs = [
            '/magento/vite/node_modules/.pnpm' => [
                '/magento/vite/node_modules/.pnpm/@tailwindcss+oxide@4.3.1',
            ],
        ];

        $tester = new CommandTester($this->doctorCommand($tailwind, $files, $dirs));
        $exitCode = $tester->execute([]);
        $display = preg_replace('/\s+/', ' ', $tester->getDisplay()) ?? '';

        $this->assertSame(Command::SUCCESS, $exitCode);
        $this->assertStringContainsString('! WARN', $display);
        $this->assertStringContainsString('4.2.0', $display);
        $this->assertStringContainsString('4.3.1', $display);
        $this->assertStringContainsString('@tailwindcss/oxide', $display);
    }

    public function testReportsErrorWhenTailwindBinaryEscapesMagentoRoot(): void
    {
        $tailwind = $this->createStub(TailwindCli::class);
        $tailwind->method('getBinaryPath')->willThrowException(
            new LocalizedException(new Phrase('Tailwind CLI binary path "/opt/tw" resolves outside the Magento root directory.'))
        );

        $files = [
            '/magento/vite/.env' => "VITE_SERVER_HOST=127.0.0.1\nVITE_SERVER_PORT=5173\nVITE_SERVER_SECURE=0\nVITE_HMR_PATH=/@vite\nMAGENTO_HOST=shop.test\nVITE_SERVER_ALLOWED_HOSTS=shop.test\n",
            '/magento/vite/package.json' => '{"dependencies":{"mage-obsidian":"^4.4.2"}}',
            '/magento/vite/node_modules/mage-obsidian/package.json' => '{"name":"mage-obsidian","version":"4.4.2"}',
        ];

        $tester = new CommandTester($this->doctorCommand($tailwind, $files, []));
        $exitCode = $tester->execute([]);
        $display = preg_replace('/\s+/', ' ', $tester->getDisplay()) ?? '';

        $this->assertSame(Command::FAILURE, $exitCode);
        $this->assertStringContainsString('outside the Magento root', $display);
    }

    public function testRendersModuleCoverageMatrixSectionAndSummary(): void
    {
        $tailwind = $this->createStub(TailwindCli::class);
        $tailwind->method('isAvailable')->willReturn(true);
        $tailwind->method('getBinaryPath')->willReturn('/magento/bin/tailwindcss');
        $tailwind->method('getVersion')->willReturn('4.1.0');

        $files = [
            '/magento/vite/package.json' => '{"dependencies":{"mage-obsidian":"^4.5.0"}}',
            '/magento/vite/node_modules/mage-obsidian/package.json' => '{"version":"4.5.0"}',
        ];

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

        $tester = new CommandTester($this->doctorCommand($tailwind, $files, [], $coverageProvider));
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

    public function testWarnsWithoutFailingWhenWithdrawIncompletableMethodsIsZero(): void
    {
        $tester = new CommandTester($this->healthyDoctorCommand('0'));
        $exitCode = $tester->execute([]);
        $display = preg_replace('/\s+/', ' ', $tester->getDisplay()) ?? '';

        $this->assertSame(Command::SUCCESS, $exitCode);
        $this->assertStringContainsString('! WARN', $display);
        $this->assertStringContainsString('Checkout payment withdrawal', $display);
        $this->assertStringContainsString(DevDiagnostics::WITHDRAW_INCOMPLETABLE_METHODS_PATH . ' 1', $display);
    }

    public function testWarnsWhenWithdrawIncompletableMethodsIsZeroOnlyInAStoreView(): void
    {
        $tester = new CommandTester($this->healthyDoctorCommand(null, ['b2b' => '0']));
        $tester->execute([]);
        $display = preg_replace('/\s+/', ' ', $tester->getDisplay()) ?? '';

        $this->assertStringContainsString('Checkout payment withdrawal', $display);
        $this->assertStringContainsString('! WARN', $display);
    }

    public function testStaysSilentWhenWithdrawIncompletableMethodsIsOne(): void
    {
        $tester = new CommandTester($this->healthyDoctorCommand('1'));
        $exitCode = $tester->execute([]);
        $display = preg_replace('/\s+/', ' ', $tester->getDisplay()) ?? '';

        $this->assertSame(Command::SUCCESS, $exitCode);
        $this->assertStringNotContainsString('! WARN', $display);
        $this->assertStringContainsString('Checkout payment withdrawal', $display);
    }

    public function testStaysSilentWhenWithdrawIncompletableMethodsIsUnset(): void
    {
        $tester = new CommandTester($this->healthyDoctorCommand(null));
        $exitCode = $tester->execute([]);
        $display = preg_replace('/\s+/', ' ', $tester->getDisplay()) ?? '';

        $this->assertSame(Command::SUCCESS, $exitCode);
        $this->assertStringNotContainsString('! WARN', $display);
    }

    private function healthyDoctorCommand(?string $withdrawDefault, array $withdrawByStore = []): FrontendDoctorCommand
    {
        $tailwind = $this->createStub(TailwindCli::class);
        $tailwind->method('isAvailable')->willReturn(true);
        $tailwind->method('getBinaryPath')->willReturn('/magento/bin/tailwindcss');
        $tailwind->method('getVersion')->willReturn('4.1.0');

        $files = [
            '/magento/vite/.env' => "VITE_SERVER_HOST=127.0.0.1\nVITE_SERVER_PORT=5173\nVITE_SERVER_SECURE=0\nVITE_HMR_PATH=/@vite\nMAGENTO_HOST=shop.test\nVITE_SERVER_ALLOWED_HOSTS=shop.test\n",
            '/magento/vite/package.json' => '{"dependencies":{"mage-obsidian":"^4.5.0"}}',
            '/magento/vite/node_modules/mage-obsidian/package.json' => '{"version":"4.5.0"}',
        ];

        return $this->doctorCommand($tailwind, $files, [], null, $withdrawDefault, $withdrawByStore);
    }

    private function doctorCommand(
        TailwindCli $tailwind,
        array $files,
        array $dirs,
        ?ModuleCoverageProvider $coverageProvider = null,
        ?string $withdrawDefault = null,
        array $withdrawByStore = []
    ): FrontendDoctorCommand {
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

        $driver = $this->createStub(DriverInterface::class);
        $driver->method('isExists')->willReturnCallback(
            static fn (string $path): bool => isset($files[$path]) || isset($dirs[$path])
        );
        $driver->method('isDirectory')->willReturnCallback(
            static fn (string $path): bool => isset($dirs[$path])
        );
        $driver->method('readDirectory')->willReturnCallback(
            static fn (string $path): array => $dirs[$path] ?? []
        );
        $driver->method('fileGetContents')->willReturnCallback(
            static fn (string $path): string => $files[$path] ?? ''
        );

        $diConfigLoader = $this->createStub(ConfigLoaderInterface::class);
        $diConfigLoader->method('load')->willReturn([
            'preferences' => [DevDiagnostics::PAGE_CACHE_IDENTIFIER_INTERFACE => Identifier::class],
        ]);

        $scopeConfig = $this->createStub(ScopeConfigInterface::class);
        $scopeConfig->method('getValue')->willReturnCallback(
            static function (string $path, ?string $scope = null, ?string $code = null) use (
                $withdrawDefault,
                $withdrawByStore
            ): ?string {
                if ($path === DevDiagnostics::WITHDRAW_INCOMPLETABLE_METHODS_PATH) {
                    return $code === null ? $withdrawDefault : ($withdrawByStore[$code] ?? $withdrawDefault);
                }

                return '2';
            }
        );

        $stores = [];
        foreach (array_keys($withdrawByStore) as $code) {
            $store = $this->createStub(Store::class);
            $store->method('getCode')->willReturn($code);
            $stores[] = $store;
        }
        $storeManager = $this->createStub(StoreManagerInterface::class);
        $storeManager->method('getStores')->willReturn($stores);

        $cmsDelta = $this->createStub(DeltaStylesheet::class);
        $cmsDelta->method('state')->willReturn(['classes' => 0, 'bytes' => 0, 'themes' => 0, 'unresolved' => [], 'hash' => '']);
        $cmsDelta->method('baselineStatuses')->willReturn([]);

        $moduleList = $this->createStub(ModuleListInterface::class);
        $moduleList->method('getNames')->willReturn([]);

        return new FrontendDoctorCommand(
            $state,
            $configProvider,
            $configManager,
            $this->createStub(HttpProberInterface::class),
            new DevDiagnostics(),
            $directoryList,
            $driver,
            $diConfigLoader,
            $scopeConfig,
            $storeManager,
            $tailwind,
            $cmsDelta,
            $moduleList,
            new AdobeCommerceInventory(),
            $coverageProvider
        );
    }
}
