<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendCli\Test\Unit\Console\Command;

use MageObsidian\ModernFrontend\Model\Config\ConfigProvider;
use MageObsidian\ModernFrontend\Service\Dev\DevServerProcess;
use MageObsidian\ModernFrontend\Service\Dev\DevWorkflow;
use MageObsidian\ModernFrontend\Service\Dev\HttpProberInterface;
use MageObsidian\ModernFrontendCli\Console\Command\FrontendHmrCommand;
use MageObsidian\ModernFrontendCli\Console\DevelopmentOnly;
use Magento\Framework\App\Cache\TypeListInterface;
use Magento\Framework\App\Config\ScopeConfigInterface;
use Magento\Framework\App\Config\Storage\WriterInterface;
use Magento\Framework\App\DeploymentConfig;
use Magento\Framework\App\DeploymentConfig\Writer as DeploymentConfigWriter;
use Magento\Framework\App\State;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Tester\CommandTester;

final class FrontendHmrCommandTest extends TestCase
{
    private WriterInterface&MockObject $databaseWriter;
    private DeploymentConfigWriter&MockObject $envWriter;
    private ?int $pinnedValue = null;

    protected function setUp(): void
    {
        if (!class_exists(ConfigProvider::class)) {
            $this->markTestSkipped('the framework package is not installed beside this one');
        }
        $this->databaseWriter = $this->createMock(WriterInterface::class);
        $this->envWriter = $this->createMock(DeploymentConfigWriter::class);
    }

    public function testShowWarnsThatAnEnabledFlagIsIgnoredInProductionMode(): void
    {
        $output = $this->show(State::MODE_PRODUCTION, true, false);

        $this->assertStringContainsString('will be ignored because the system is in production mode', $output);
    }

    public function testShowExplainsThatDefaultModeIgnoresAFlagThatIsNotPinned(): void
    {
        $output = $this->show(State::MODE_DEFAULT, true, false);

        $this->assertStringContainsString('ignored in default mode', $output);
        $this->assertStringContainsString('mage-obsidian:frontend:hmr --enable', $output);
        $this->assertStringContainsString('is currently disabled', $output);
    }

    public function testShowReportsAPinnedFlagInDefaultModeAsEnabledWithoutWarning(): void
    {
        $output = $this->show(State::MODE_DEFAULT, true, true);

        $this->assertStringContainsString('is currently enabled', $output);
        $this->assertStringNotContainsString('ignored', $output);
    }

    public function testShowDoesNotWarnInDeveloperMode(): void
    {
        $output = $this->show(State::MODE_DEVELOPER, true, false);

        $this->assertStringContainsString('is currently enabled', $output);
        $this->assertStringNotContainsString('ignored', $output);
    }

    public function testEnableInDefaultModeWritesEnvPhpAndSaysSo(): void
    {
        $this->envWriter->expects($this->once())->method('saveConfig')->with([
            'app_env' => ['system' => ['default' => ['mage_obsidian' => ['hmr' => ['enabled' => 1]]]]],
        ])->willReturnCallback($this->recordEnvWrite(...));
        $this->databaseWriter->expects($this->never())->method('save');

        $tester = $this->tester(State::MODE_DEFAULT, false);

        $this->assertSame(Command::SUCCESS, $tester->execute(['--enable' => true]));
        $this->assertStringContainsString('app/etc/env.php', preg_replace('/\s+/', ' ', $tester->getDisplay()));
    }

    public function testDisableInDefaultModeWritesZeroToEnvPhp(): void
    {
        $this->envWriter->expects($this->once())->method('saveConfig')->with([
            'app_env' => ['system' => ['default' => ['mage_obsidian' => ['hmr' => ['enabled' => 0]]]]],
        ])->willReturnCallback($this->recordEnvWrite(...));
        $this->databaseWriter->expects($this->never())->method('save');

        $this->assertSame(
            Command::SUCCESS,
            $this->tester(State::MODE_DEFAULT, true)->execute(['--disable' => true])
        );
    }

    public function testEnableInDeveloperModeWritesTheDatabaseFlagAndStaysQuietAboutEnvPhp(): void
    {
        $this->databaseWriter->expects($this->once())->method('save')->with(ConfigProvider::HMR_ENABLED, '1');
        $this->envWriter->expects($this->never())->method('saveConfig');

        $tester = $this->tester(State::MODE_DEVELOPER, false);

        $this->assertSame(Command::SUCCESS, $tester->execute(['--enable' => true]));
        $this->assertStringNotContainsString('env.php', $tester->getDisplay());
    }

    public function testDisableInDeveloperModeFollowsAnEnvPhpPin(): void
    {
        $this->envWriter->expects($this->once())->method('saveConfig')->willReturnCallback($this->recordEnvWrite(...));
        $this->databaseWriter->expects($this->never())->method('save');

        $this->assertSame(
            Command::SUCCESS,
            $this->tester(State::MODE_DEVELOPER, true)->execute(['--disable' => true])
        );
    }

    public function testDefaultModeDisableThenDeveloperModeEnableKeepsWritingEnvPhp(): void
    {
        $this->envWriter->method('saveConfig')->willReturnCallback($this->recordEnvWrite(...));
        $this->databaseWriter->expects($this->never())->method('save');
        $this->pinnedValue = 1;

        $disable = $this->tester(State::MODE_DEFAULT, true);
        $this->assertSame(Command::SUCCESS, $disable->execute(['--disable' => true]));
        $this->assertSame(0, $this->pinnedValue);
        $this->assertStringContainsString('has been disabled', $disable->getDisplay());

        $enable = $this->tester(State::MODE_DEVELOPER, false);
        $this->assertSame(Command::SUCCESS, $enable->execute(['--enable' => true]));
        $this->assertSame(1, $this->pinnedValue);
        $display = preg_replace('/\s+/', ' ', $enable->getDisplay());
        $this->assertStringContainsString('has been enabled', $display);
        $this->assertStringContainsString('app/etc/env.php', $display);
    }

    public function testEnableInDeveloperModeWithAZeroPinnedInEnvPhpWritesEnvPhp(): void
    {
        $this->envWriter->method('saveConfig')->willReturnCallback($this->recordEnvWrite(...));
        $this->databaseWriter->expects($this->never())->method('save');
        $this->pinnedValue = 0;

        $tester = $this->tester(State::MODE_DEVELOPER, false);

        $this->assertSame(Command::SUCCESS, $tester->execute(['--enable' => true]));
        $this->assertSame(1, $this->pinnedValue);
        $this->assertStringContainsString('has been enabled', $tester->getDisplay());
    }

    public function testEnableReportsTheEffectiveStateWhenThePinnedValueDoesNotChange(): void
    {
        $this->envWriter->expects($this->once())->method('saveConfig');
        $this->databaseWriter->expects($this->never())->method('save');
        $this->pinnedValue = 0;

        $tester = $this->tester(State::MODE_DEVELOPER, false);
        $exit = $tester->execute(['--enable' => true]);
        $display = preg_replace('/\s+/', ' ', $tester->getDisplay());

        $this->assertSame(Command::FAILURE, $exit);
        $this->assertStringContainsString('HMR is still disabled', $display);
        $this->assertStringNotContainsString('has been enabled', $display);
    }

    public function testEnableRefusesInProductionModeWithoutWriting(): void
    {
        $this->databaseWriter->expects($this->never())->method('save');
        $this->envWriter->expects($this->never())->method('saveConfig');

        $tester = $this->tester(State::MODE_PRODUCTION, false);

        $this->assertSame(Command::FAILURE, $tester->execute(['--enable' => true]));
        $this->assertStringContainsString('outside production mode', $tester->getDisplay());
    }

    public function testDisableRemainsAllowedInProductionMode(): void
    {
        $this->databaseWriter->expects($this->once())->method('save')->with(ConfigProvider::HMR_ENABLED, '0');

        $this->assertSame(
            Command::SUCCESS,
            $this->tester(State::MODE_PRODUCTION, false)->execute(['--disable' => true])
        );
    }

    public static function modes(): array
    {
        return [
            'developer' => [State::MODE_DEVELOPER],
            'default' => [State::MODE_DEFAULT],
        ];
    }

    #[DataProvider('modes')]
    public function testWithoutAnActionItFailsWithUsage(string $mode): void
    {
        $this->assertSame(Command::FAILURE, $this->tester($mode, false)->execute([]));
    }

    private function recordEnvWrite(array $data): void
    {
        $this->pinnedValue = $data['app_env']['system']['default']['mage_obsidian']['hmr']['enabled'];
    }

    private function show(string $mode, bool $requested, bool $pinned): string
    {
        $tester = $this->tester($mode, $pinned, $requested);
        $tester->execute(['--show' => true]);

        return preg_replace('/\s+/', ' ', $tester->getDisplay());
    }

    private function tester(string $mode, bool $pinned, bool $requested = false): CommandTester
    {
        $state = $this->createStub(State::class);
        $state->method('getMode')->willReturn($mode);
        $scopeConfig = $this->createStub(ScopeConfigInterface::class);
        $scopeConfig->method('getValue')->willReturn($requested ? '1' : '0');
        $deploymentConfig = $this->createStub(DeploymentConfig::class);
        if ($pinned) {
            $this->pinnedValue ??= 1;
        }
        $deploymentConfig->method('get')->willReturnCallback(fn (): ?int => $this->pinnedValue);
        $configProvider = new ConfigProvider($scopeConfig, $state, $deploymentConfig);

        $workflow = new DevWorkflow(
            $this->databaseWriter,
            $this->createStub(TypeListInterface::class),
            $this->createStub(DevServerProcess::class),
            $this->createStub(HttpProberInterface::class),
            $configProvider,
            $this->envWriter,
            $state
        );

        return new CommandTester(
            new FrontendHmrCommand($state, $configProvider, $workflow, new DevelopmentOnly($state))
        );
    }
}
