<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendCli\Test\Unit\Console\Command;

use Magento\Framework\App\State;
use Magento\Framework\FlagManager;
use MageObsidian\ModernFrontend\Service\Cms\DeltaStylesheet;
use MageObsidian\ModernFrontend\Service\Cms\PendingDelta;
use MageObsidian\ModernFrontend\Service\Cms\TailwindCli;
use MageObsidian\ModernFrontendCli\Console\Command\CmsJitCommand;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Tester\CommandTester;

class CmsJitCommandTest extends TestCase
{
    protected function setUp(): void
    {
        if (!class_exists(DeltaStylesheet::class)) {
            $this->markTestSkipped('the framework package is not installed beside this one');
        }
    }

    public function testPendingOptionExitsCleanlyWithoutRebuildingWhenFlagIsClean(): void
    {
        $flagManager = $this->createMock(FlagManager::class);
        $flagManager->method('getFlagData')->with(PendingDelta::FLAG_CODE)->willReturn(null);
        $flagManager->expects($this->never())->method('deleteFlag');

        $delta = $this->createMock(DeltaStylesheet::class);
        $delta->expects($this->never())->method('regenerate');

        $tailwind = $this->createStub(TailwindCli::class);
        $tailwind->method('isAvailable')->willReturn(true);

        $command = new CmsJitCommand(
            $this->createStub(State::class),
            $delta,
            $tailwind,
            new PendingDelta($flagManager, $delta)
        );

        $tester = new CommandTester($command);
        $exitCode = $tester->execute(['--pending' => true]);

        $this->assertSame(Command::SUCCESS, $exitCode);
        $this->assertStringContainsString('No pending CMS delta changes', $tester->getDisplay());
    }

    public function testPendingOptionCompilesAndClearsFlagWhenSucceeded(): void
    {
        $flagManager = $this->createMock(FlagManager::class);
        $flagManager->method('getFlagData')->with(PendingDelta::FLAG_CODE)->willReturn(12345);
        $flagManager->expects($this->once())->method('deleteFlag')->with(PendingDelta::FLAG_CODE)->willReturn(true);

        $delta = $this->createMock(DeltaStylesheet::class);
        $delta->method('relativePath')->willReturn('mage-obsidian/cms/Vendor_theme/on-the-fly.css');
        $delta->expects($this->once())->method('regenerate')->willReturn([
            'classes' => 2,
            'unresolved' => [],
            'bytes' => 84,
            'themes' => 1,
            'failed' => 0,
            'skipped' => false,
        ]);

        $tailwind = $this->createStub(TailwindCli::class);
        $tailwind->method('isAvailable')->willReturn(true);

        $command = new CmsJitCommand(
            $this->createStub(State::class),
            $delta,
            $tailwind,
            new PendingDelta($flagManager, $delta)
        );

        $tester = new CommandTester($command);
        $exitCode = $tester->execute(['--pending' => true]);

        $this->assertSame(Command::SUCCESS, $exitCode);
        $this->assertStringContainsString('2 class(es) generated on the fly', $tester->getDisplay());
    }

    public function testPendingOptionRetainsFlagAndReturnsFailureWhenCompilationFails(): void
    {
        $flagManager = $this->createMock(FlagManager::class);
        $flagManager->method('getFlagData')->with(PendingDelta::FLAG_CODE)->willReturn(12345);
        $flagManager->expects($this->never())->method('deleteFlag');

        $delta = $this->createMock(DeltaStylesheet::class);
        $delta->expects($this->once())->method('regenerate')->willReturn([
            'classes' => 0,
            'unresolved' => [],
            'bytes' => 0,
            'themes' => 1,
            'failed' => 1,
            'skipped' => false,
        ]);

        $tailwind = $this->createStub(TailwindCli::class);
        $tailwind->method('isAvailable')->willReturn(false);
        $tailwind->method('getBinaryPath')->willReturn('/magento/bin/tailwindcss');

        $command = new CmsJitCommand(
            $this->createStub(State::class),
            $delta,
            $tailwind,
            new PendingDelta($flagManager, $delta)
        );

        $tester = new CommandTester($command);
        $exitCode = $tester->execute(['--pending' => true]);

        $this->assertSame(Command::FAILURE, $exitCode);
        $this->assertStringContainsString('pending flag retained', $tester->getDisplay());
    }
}
