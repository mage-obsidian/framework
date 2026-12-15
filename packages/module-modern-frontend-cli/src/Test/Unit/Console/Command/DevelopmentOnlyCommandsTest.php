<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendCli\Test\Unit\Console\Command;

use MageObsidian\ModernFrontend\Api\ConfigManagerInterface;
use MageObsidian\ModernFrontend\Model\Config\ConfigProvider;
use MageObsidian\ModernFrontend\Service\ConfigManager;
use MageObsidian\ModernFrontend\Service\Dev\DevServerProcess;
use MageObsidian\ModernFrontend\Service\Dev\DevWorkflow;
use MageObsidian\ModernFrontend\Service\Dev\HttpProberInterface;
use MageObsidian\ModernFrontend\Service\I18n\CsvDictionary;
use MageObsidian\ModernFrontend\Service\I18n\TwigPhraseExtractor;
use MageObsidian\ModernFrontend\Service\I18n\VuePhraseExtractor;
use MageObsidian\ModernFrontendCli\Console\Command\CriticalCssCommand;
use MageObsidian\ModernFrontendCli\Console\Command\FrontendDevCommand;
use MageObsidian\ModernFrontendCli\Console\Command\FrontendHmrCommand;
use MageObsidian\ModernFrontendCli\Console\Command\GenerateComponentCommand;
use MageObsidian\ModernFrontendCli\Console\Command\GenerateModuleCommand;
use MageObsidian\ModernFrontendCli\Console\Command\GenerateThemeCommand;
use MageObsidian\ModernFrontendCli\Console\Command\I18nCollectCommand;
use MageObsidian\ModernFrontendCli\Console\DevelopmentOnly;
use MageObsidian\ModernFrontendCli\Service\ScaffoldGenerator;
use Magento\Deploy\Model\ModeFactory;
use Magento\Framework\App\Cache\TypeListInterface;
use Magento\Framework\App\Config\ScopeConfigInterface;
use Magento\Framework\App\Config\Storage\WriterInterface;
use Magento\Framework\App\Filesystem\DirectoryList;
use Magento\Framework\App\State;
use Magento\Framework\Filesystem\DriverInterface;
use Magento\Framework\HTTP\Client\Curl;
use Magento\Framework\View\Asset\Repository as AssetRepository;
use Magento\Store\Model\App\Emulation;
use Magento\Store\Model\StoreManagerInterface;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Tester\CommandTester;

final class DevelopmentOnlyCommandsTest extends TestCase
{
    protected function setUp(): void
    {
        if (!interface_exists(ConfigManagerInterface::class)) {
            $this->markTestSkipped('the framework package is not installed beside this one');
        }
    }

    private function state(string $mode): State
    {
        $state = $this->createStub(State::class);
        $state->method('getMode')->willReturn($mode);

        return $state;
    }

    private function silentGenerator(): ScaffoldGenerator
    {
        $generator = $this->createMock(ScaffoldGenerator::class);
        $generator->expects($this->never())->method('write');
        $generator->expects($this->never())->method('render');

        return $generator;
    }

    public function testGenerateModuleRefusesInProductionWithoutWriting(): void
    {
        $directoryList = $this->createStub(DirectoryList::class);
        $command = new GenerateModuleCommand(
            $directoryList,
            $this->silentGenerator(),
            new DevelopmentOnly($this->state(State::MODE_PRODUCTION))
        );
        $tester = new CommandTester($command);

        $this->assertSame(Command::FAILURE, $tester->execute(['name' => 'Acme_Catalog']));
        $this->assertStringContainsString('outside production mode', $tester->getDisplay());
    }

    public function testGenerateThemeRefusesInProductionWithoutWriting(): void
    {
        $command = new GenerateThemeCommand(
            $this->createStub(DirectoryList::class),
            $this->silentGenerator(),
            new DevelopmentOnly($this->state(State::MODE_PRODUCTION))
        );
        $tester = new CommandTester($command);

        $this->assertSame(Command::FAILURE, $tester->execute(['path' => 'Acme/aurora']));
    }

    public function testGenerateComponentRefusesInProductionWithoutWriting(): void
    {
        $command = new GenerateComponentCommand(
            $this->state(State::MODE_PRODUCTION),
            $this->createStub(ConfigManager::class),
            $this->silentGenerator(),
            new DevelopmentOnly($this->state(State::MODE_PRODUCTION))
        );
        $tester = new CommandTester($command);

        $this->assertSame(Command::FAILURE, $tester->execute(['name' => 'Button', '--module' => 'Acme_Catalog']));
    }

    public function testI18nCollectRefusesInProductionWithoutWriting(): void
    {
        $driver = $this->createMock(DriverInterface::class);
        $driver->expects($this->never())->method('filePutContents');
        $driver->expects($this->never())->method('createDirectory');
        $state = $this->state(State::MODE_PRODUCTION);
        $command = new I18nCollectCommand(
            $state,
            $this->createStub(ConfigManagerInterface::class),
            $this->createStub(VuePhraseExtractor::class),
            $this->createStub(TwigPhraseExtractor::class),
            $this->createStub(CsvDictionary::class),
            $driver,
            new DevelopmentOnly($state)
        );
        $tester = new CommandTester($command);

        $this->assertSame(Command::FAILURE, $tester->execute([]));
    }

    public function testGenerateModuleStillWorksInDefaultMode(): void
    {
        $directoryList = $this->createStub(DirectoryList::class);
        $directoryList->method('getRoot')->willReturn('/magento');
        $generator = $this->createMock(ScaffoldGenerator::class);
        $generator->method('render')->willReturn('');
        $generator->expects($this->exactly(4))->method('write')->willReturn(true);
        $command = new GenerateModuleCommand(
            $directoryList,
            $generator,
            new DevelopmentOnly($this->state(State::MODE_DEFAULT))
        );
        $tester = new CommandTester($command);

        $this->assertSame(Command::SUCCESS, $tester->execute(['name' => 'Acme_Catalog']));
    }

    public function testGenerateModuleStillWorksInDeveloperMode(): void
    {
        $directoryList = $this->createStub(DirectoryList::class);
        $directoryList->method('getRoot')->willReturn('/magento');
        $generator = $this->createMock(ScaffoldGenerator::class);
        $generator->method('render')->willReturn('');
        $generator->expects($this->exactly(4))->method('write')->willReturn(true);
        $command = new GenerateModuleCommand(
            $directoryList,
            $generator,
            new DevelopmentOnly($this->state(State::MODE_DEVELOPER))
        );
        $tester = new CommandTester($command);

        $this->assertSame(Command::SUCCESS, $tester->execute(['name' => 'Acme_Catalog']));
    }

    public function testGenerateThemeStillWorksInDefaultMode(): void
    {
        $directoryList = $this->createStub(DirectoryList::class);
        $directoryList->method('getRoot')->willReturn('/magento');
        $generator = $this->createMock(ScaffoldGenerator::class);
        $generator->method('render')->willReturn('');
        $generator->expects($this->exactly(6))->method('write')->willReturn(true);
        $command = new GenerateThemeCommand(
            $directoryList,
            $generator,
            new DevelopmentOnly($this->state(State::MODE_DEFAULT))
        );
        $tester = new CommandTester($command);

        $this->assertSame(Command::SUCCESS, $tester->execute(['path' => 'Acme/aurora']));
    }

    public function testGenerateThemeStillWorksInDeveloperMode(): void
    {
        $directoryList = $this->createStub(DirectoryList::class);
        $directoryList->method('getRoot')->willReturn('/magento');
        $generator = $this->createMock(ScaffoldGenerator::class);
        $generator->method('render')->willReturn('');
        $generator->expects($this->exactly(6))->method('write')->willReturn(true);
        $command = new GenerateThemeCommand(
            $directoryList,
            $generator,
            new DevelopmentOnly($this->state(State::MODE_DEVELOPER))
        );
        $tester = new CommandTester($command);

        $this->assertSame(Command::SUCCESS, $tester->execute(['path' => 'Acme/aurora']));
    }

    private function configManagerForComponent(): ConfigManager
    {
        $configManager = $this->createStub(ConfigManager::class);
        $configManager->method('isModuleEnabled')->willReturn(true);
        $configManager->method('get')->willReturn([
            'modules' => ['Acme_Catalog' => ['src' => '/magento/app/code/Acme/Catalog']],
            'themes' => [],
        ]);

        return $configManager;
    }

    public function testGenerateComponentStillWorksInDefaultMode(): void
    {
        $generator = $this->createMock(ScaffoldGenerator::class);
        $generator->method('render')->willReturn('');
        $generator->expects($this->once())->method('write')->willReturn(true);
        $command = new GenerateComponentCommand(
            $this->state(State::MODE_DEFAULT),
            $this->configManagerForComponent(),
            $generator,
            new DevelopmentOnly($this->state(State::MODE_DEFAULT))
        );
        $tester = new CommandTester($command);

        $this->assertSame(Command::SUCCESS, $tester->execute(['name' => 'Button', '--module' => 'Acme_Catalog']));
    }

    public function testGenerateComponentStillWorksInDeveloperMode(): void
    {
        $generator = $this->createMock(ScaffoldGenerator::class);
        $generator->method('render')->willReturn('');
        $generator->expects($this->once())->method('write')->willReturn(true);
        $command = new GenerateComponentCommand(
            $this->state(State::MODE_DEVELOPER),
            $this->configManagerForComponent(),
            $generator,
            new DevelopmentOnly($this->state(State::MODE_DEVELOPER))
        );
        $tester = new CommandTester($command);

        $this->assertSame(Command::SUCCESS, $tester->execute(['name' => 'Button', '--module' => 'Acme_Catalog']));
    }

    private function i18nCommand(State $state): I18nCollectCommand
    {
        $configManager = $this->createStub(ConfigManagerInterface::class);
        $configManager->method('get')->willReturn(['modules' => [], 'themes' => []]);

        return new I18nCollectCommand(
            $state,
            $configManager,
            $this->createStub(VuePhraseExtractor::class),
            $this->createStub(TwigPhraseExtractor::class),
            $this->createStub(CsvDictionary::class),
            $this->createStub(DriverInterface::class),
            new DevelopmentOnly($state)
        );
    }

    public function testI18nCollectStillWorksInDefaultMode(): void
    {
        $tester = new CommandTester($this->i18nCommand($this->state(State::MODE_DEFAULT)));

        $this->assertSame(Command::SUCCESS, $tester->execute([]));
        $this->assertStringNotContainsString('outside production mode', $tester->getDisplay());
    }

    public function testI18nCollectStillWorksInDeveloperMode(): void
    {
        $tester = new CommandTester($this->i18nCommand($this->state(State::MODE_DEVELOPER)));

        $this->assertSame(Command::SUCCESS, $tester->execute([]));
        $this->assertStringNotContainsString('outside production mode', $tester->getDisplay());
    }

    private function devWorkflow(?WriterInterface $writer = null): DevWorkflow
    {
        return new DevWorkflow(
            $writer ?? $this->createStub(WriterInterface::class),
            $this->createStub(TypeListInterface::class),
            $this->createStub(DevServerProcess::class),
            $this->createStub(HttpProberInterface::class),
            $this->createStub(ConfigProvider::class)
        );
    }

    public function testFrontendDevRefusesInProductionWithoutSwitchingDeployMode(): void
    {
        $state = $this->state(State::MODE_PRODUCTION);
        $modeFactory = $this->createMock(ModeFactory::class);
        $modeFactory->expects($this->never())->method('create');
        $driver = $this->createMock(DriverInterface::class);
        $driver->expects($this->never())->method('filePutContents');
        $writer = $this->createMock(WriterInterface::class);
        $writer->expects($this->never())->method('save');

        $command = new FrontendDevCommand(
            $this->createStub(ConfigProvider::class),
            $this->createStub(DirectoryList::class),
            $driver,
            $this->createStub(DevServerProcess::class),
            $this->createStub(HttpProberInterface::class),
            $this->devWorkflow($writer),
            $this->createStub(ConfigManagerInterface::class),
            $state,
            $modeFactory,
            new DevelopmentOnly($state)
        );
        $tester = new CommandTester($command);

        $this->assertSame(Command::FAILURE, $tester->execute(['--up' => true, '--theme' => 'Acme/aurora']));
        $this->assertStringContainsString('outside production mode', $tester->getDisplay());
    }

    public function testFrontendDevShowWorksOutsideProductionMode(): void
    {
        $state = $this->state(State::MODE_DEVELOPER);
        $configProvider = $this->createStub(ConfigProvider::class);
        $configProvider->method('getViteEnvVars')->willReturn(['VITE_SERVER_HOST' => '127.0.0.1']);

        $command = new FrontendDevCommand(
            $configProvider,
            $this->createStub(DirectoryList::class),
            $this->createStub(DriverInterface::class),
            $this->createStub(DevServerProcess::class),
            $this->createStub(HttpProberInterface::class),
            $this->devWorkflow(),
            $this->createStub(ConfigManagerInterface::class),
            $state,
            $this->createStub(ModeFactory::class),
            new DevelopmentOnly($state)
        );
        $tester = new CommandTester($command);

        $this->assertSame(Command::SUCCESS, $tester->execute(['--show' => true]));
        $this->assertStringContainsString('VITE_SERVER_HOST', $tester->getDisplay());
    }

    public function testCriticalCssRefusesInProductionWithoutEmulatingOrWriting(): void
    {
        $state = $this->createMock(State::class);
        $state->method('getMode')->willReturn(State::MODE_PRODUCTION);
        $state->expects($this->never())->method('emulateAreaCode');
        $driver = $this->createMock(DriverInterface::class);
        $driver->expects($this->never())->method('filePutContents');
        $httpClient = $this->createMock(Curl::class);
        $httpClient->expects($this->never())->method('get');

        $command = new CriticalCssCommand(
            $state,
            $this->createStub(Emulation::class),
            $this->createStub(StoreManagerInterface::class),
            $this->createStub(AssetRepository::class),
            $this->createStub(ConfigProvider::class),
            $httpClient,
            $driver,
            $this->createStub(DirectoryList::class),
            new DevelopmentOnly($state)
        );
        $tester = new CommandTester($command);

        $this->assertSame(Command::FAILURE, $tester->execute([]));
        $this->assertStringContainsString('outside production mode', $tester->getDisplay());
    }

    public function testFrontendHmrEnableRefusesInProductionWhileDisableSucceeds(): void
    {
        $state = $this->state(State::MODE_PRODUCTION);
        $writer = $this->createMock(WriterInterface::class);
        $writer->expects($this->once())->method('save')->with(ConfigProvider::HMR_ENABLED, false);

        $command = new FrontendHmrCommand(
            $state,
            $this->createStub(ScopeConfigInterface::class),
            $writer,
            new DevelopmentOnly($state)
        );
        $tester = new CommandTester($command);

        $this->assertSame(Command::FAILURE, $tester->execute(['--enable' => true]));
        $this->assertStringContainsString('outside production mode', $tester->getDisplay());

        $this->assertSame(Command::SUCCESS, $tester->execute(['--disable' => true]));
    }
}
