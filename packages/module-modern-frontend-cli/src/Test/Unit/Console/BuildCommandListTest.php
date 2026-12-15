<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendCli\Test\Unit\Console;

use Magento\Framework\Console\CommandLocator;
use Magento\Framework\Module\ModuleListInterface;
use Magento\Framework\ObjectManagerInterface;
use MageObsidian\ModernFrontendCli\Console\BuildCommandList;
use MageObsidian\ModernFrontendCli\Console\Command\FrontendConfigCommand;
use PHPUnit\Framework\TestCase;

class BuildCommandListTest extends TestCase
{
    public function testReturnsFrontendConfigCommandWhenModulesAreEnabled(): void
    {
        $command = $this->createStub(FrontendConfigCommand::class);
        $objectManager = $this->createMock(ObjectManagerInterface::class);
        $objectManager->expects($this->once())
            ->method('get')
            ->with(FrontendConfigCommand::class)
            ->willReturn($command);

        $moduleList = $this->createStub(ModuleListInterface::class);
        $moduleList->method('has')->willReturn(true);

        $list = new BuildCommandList($objectManager, $moduleList);

        $this->assertSame([$command], $list->getCommands());
    }

    public function testReturnsEmptyListBeforeModulesAreEnabledInConfig(): void
    {
        $objectManager = $this->createMock(ObjectManagerInterface::class);
        $objectManager->expects($this->never())->method('get');

        $moduleList = $this->createStub(ModuleListInterface::class);
        $moduleList->method('has')->willReturn(false);

        $list = new BuildCommandList($objectManager, $moduleList);

        $this->assertSame([], $list->getCommands());
    }

    public function testCliCommandsFileRegistersBuildCommandListAndIsAutoloaded(): void
    {
        require __DIR__ . '/../../../cli_commands.php';
        require __DIR__ . '/../../../cli_commands.php';

        $matches = array_values(array_filter(
            CommandLocator::getCommands(),
            static fn (string $class): bool => $class === BuildCommandList::class
        ));
        $this->assertSame([BuildCommandList::class], $matches);

        $composer = json_decode(
            (string)file_get_contents(__DIR__ . '/../../../../composer.json'),
            true,
            512,
            JSON_THROW_ON_ERROR
        );
        $this->assertContains('src/cli_commands.php', $composer['autoload']['files'] ?? []);

        $diXml = (string)file_get_contents(__DIR__ . '/../../../etc/di.xml');
        $this->assertStringNotContainsString(FrontendConfigCommand::class, $diXml);
    }
}
