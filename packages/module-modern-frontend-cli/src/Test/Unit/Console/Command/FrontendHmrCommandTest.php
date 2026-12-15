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
use MageObsidian\ModernFrontendCli\Console\Command\FrontendHmrCommand;
use MageObsidian\ModernFrontendCli\Console\DevelopmentOnly;
use Magento\Framework\App\Config\ScopeConfigInterface;
use Magento\Framework\App\Config\Storage\WriterInterface;
use Magento\Framework\App\State;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Tester\CommandTester;

final class FrontendHmrCommandTest extends TestCase
{
    protected function setUp(): void
    {
        if (!class_exists(ConfigProvider::class)) {
            $this->markTestSkipped('the framework package is not installed beside this one');
        }
    }

    public function testShowWarnsThatAnEnabledFlagIsIgnoredInProductionMode(): void
    {
        $output = $this->show(State::MODE_PRODUCTION, true);

        $this->assertStringContainsString('will be ignored because the system is in production mode', $output);
    }

    public static function modesThatRunHmr(): array
    {
        return [
            'developer' => [State::MODE_DEVELOPER],
            'default' => [State::MODE_DEFAULT],
        ];
    }

    #[DataProvider('modesThatRunHmr')]
    public function testShowDoesNotWarnOutsideProductionMode(string $mode): void
    {
        $output = $this->show($mode, true);

        $this->assertStringNotContainsString('will be ignored', $output);
    }

    public function testEnableRefusesInProductionModeWithoutSaving(): void
    {
        $state = $this->createStub(State::class);
        $state->method('getMode')->willReturn(State::MODE_PRODUCTION);
        $writer = $this->createMock(WriterInterface::class);
        $writer->expects($this->never())->method('save');

        $tester = new CommandTester(
            new FrontendHmrCommand(
                $state,
                $this->createStub(ScopeConfigInterface::class),
                $writer,
                new DevelopmentOnly($state)
            )
        );

        $this->assertSame(Command::FAILURE, $tester->execute(['--enable' => true]));
        $this->assertStringContainsString('outside production mode', $tester->getDisplay());
    }

    public function testDisableRemainsAllowedInProductionMode(): void
    {
        $state = $this->createStub(State::class);
        $state->method('getMode')->willReturn(State::MODE_PRODUCTION);
        $writer = $this->createMock(WriterInterface::class);
        $writer->expects($this->once())->method('save')->with(ConfigProvider::HMR_ENABLED, false);

        $tester = new CommandTester(
            new FrontendHmrCommand(
                $state,
                $this->createStub(ScopeConfigInterface::class),
                $writer,
                new DevelopmentOnly($state)
            )
        );

        $this->assertSame(Command::SUCCESS, $tester->execute(['--disable' => true]));
    }

    #[DataProvider('modesThatRunHmr')]
    public function testEnableWorksOutsideProductionMode(string $mode): void
    {
        $state = $this->createStub(State::class);
        $state->method('getMode')->willReturn($mode);
        $writer = $this->createMock(WriterInterface::class);
        $writer->expects($this->once())->method('save')->with(ConfigProvider::HMR_ENABLED, true);

        $tester = new CommandTester(
            new FrontendHmrCommand(
                $state,
                $this->createStub(ScopeConfigInterface::class),
                $writer,
                new DevelopmentOnly($state)
            )
        );

        $this->assertSame(Command::SUCCESS, $tester->execute(['--enable' => true]));
    }

    private function show(string $mode, bool $enabled): string
    {
        $state = $this->createStub(State::class);
        $state->method('getMode')->willReturn($mode);
        $scopeConfig = $this->createStub(ScopeConfigInterface::class);
        $scopeConfig->method('getValue')->willReturn($enabled ? '1' : '0');

        $tester = new CommandTester(
            new FrontendHmrCommand(
                $state,
                $scopeConfig,
                $this->createStub(WriterInterface::class),
                new DevelopmentOnly($state)
            )
        );
        $tester->execute(['--show' => true]);

        return preg_replace('/\s+/', ' ', $tester->getDisplay());
    }
}
