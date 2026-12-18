<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontend\Test\Unit\Service\Dev;

use Magento\Framework\App\Cache\TypeListInterface;
use Magento\Framework\App\Config\Storage\WriterInterface;
use Magento\Framework\App\DeploymentConfig\Writer as DeploymentConfigWriter;
use Magento\Framework\App\State;
use MageObsidian\ModernFrontend\Model\Config\ConfigProvider;
use MageObsidian\ModernFrontend\Service\Dev\DevServerProcess;
use MageObsidian\ModernFrontend\Service\Dev\DevWorkflow;
use MageObsidian\ModernFrontend\Service\Dev\HmrTarget;
use MageObsidian\ModernFrontend\Service\Dev\HttpProberInterface;
use MageObsidian\ModernFrontend\Service\Dev\ProbeResult;
use MageObsidian\ModernFrontend\Service\Dev\ViteEnvFile;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;

class DevWorkflowTest extends TestCase
{
    private WriterInterface&MockObject $configWriter;
    private TypeListInterface&MockObject $cacheTypeList;
    private DevServerProcess&MockObject $devServerProcess;
    private HttpProberInterface&MockObject $prober;
    private ConfigProvider&MockObject $configProvider;
    private DeploymentConfigWriter&MockObject $deploymentConfigWriter;
    private State&MockObject $state;
    private DevWorkflow $workflow;

    protected function setUp(): void
    {
        $this->configWriter = $this->createMock(WriterInterface::class);
        $this->cacheTypeList = $this->createMock(TypeListInterface::class);
        $this->devServerProcess = $this->createMock(DevServerProcess::class);
        $this->prober = $this->createMock(HttpProberInterface::class);
        $this->configProvider = $this->createMock(ConfigProvider::class);
        $this->configProvider->method('getViteEnvVars')->willReturn([
            ViteEnvFile::VAR_SERVER_HOST => 'vite',
            ViteEnvFile::VAR_SERVER_PORT => '5173',
        ]);

        $this->deploymentConfigWriter = $this->createMock(DeploymentConfigWriter::class);
        $this->state = $this->createMock(State::class);
        $this->state->method('getMode')->willReturn(State::MODE_DEVELOPER);

        $this->workflow = new DevWorkflow(
            $this->configWriter,
            $this->cacheTypeList,
            $this->devServerProcess,
            $this->prober,
            $this->configProvider,
            $this->deploymentConfigWriter,
            $this->state
        );
    }

    private function workflowIn(string $mode, bool $pinned): DevWorkflow
    {
        $state = $this->createStub(State::class);
        $state->method('getMode')->willReturn($mode);
        $configProvider = $this->createStub(ConfigProvider::class);
        $configProvider->method('isHmrPinned')->willReturn($pinned);

        return new DevWorkflow(
            $this->configWriter,
            $this->cacheTypeList,
            $this->devServerProcess,
            $this->prober,
            $configProvider,
            $this->deploymentConfigWriter,
            $state
        );
    }

    public static function envPhpTargets(): array
    {
        return [
            'default mode' => [State::MODE_DEFAULT, false],
            'default mode already pinned' => [State::MODE_DEFAULT, true],
            'developer mode with a pin in env.php' => [State::MODE_DEVELOPER, true],
        ];
    }

    #[DataProvider('envPhpTargets')]
    public function testSetHmrWritesEnvPhpWhereTheDatabaseFlagWouldBeIgnored(string $mode, bool $pinned): void
    {
        $saved = [];
        $this->deploymentConfigWriter->expects($this->exactly(2))
            ->method('saveConfig')
            ->willReturnCallback(function (array $data) use (&$saved): void {
                $saved[] = $data;
            });
        $this->configWriter->expects($this->never())->method('save');
        $this->cacheTypeList->expects($this->exactly(4))->method('cleanType');
        $workflow = $this->workflowIn($mode, $pinned);

        $this->assertSame(HmrTarget::DeploymentConfig, $workflow->setHmr(true));
        $this->assertSame(HmrTarget::DeploymentConfig, $workflow->setHmr(false));
        $this->assertSame(
            [
                ['app_env' => ['system' => ['default' => ['mage_obsidian' => ['hmr' => ['enabled' => 1]]]]]],
                ['app_env' => ['system' => ['default' => ['mage_obsidian' => ['hmr' => ['enabled' => 0]]]]]],
            ],
            $saved
        );
    }

    public function testSetHmrWritesTheDatabaseInDeveloperModeWithoutAPin(): void
    {
        $this->configWriter->expects($this->once())->method('save')->with(ConfigProvider::HMR_ENABLED, '1');
        $this->deploymentConfigWriter->expects($this->never())->method('saveConfig');

        $this->assertSame(HmrTarget::Database, $this->workflowIn(State::MODE_DEVELOPER, false)->setHmr(true));
    }

    public function testSetHmrEnabledPersistsFlagAndFlushesGatingCaches(): void
    {
        $this->configWriter->expects($this->once())
            ->method('save')
            ->with(ConfigProvider::HMR_ENABLED, '1');
        $this->cacheTypeList->expects($this->exactly(2))
            ->method('cleanType')
            ->willReturnCallback(function (string $type): void {
                $this->assertContains($type, ['config', 'full_page']);
            });

        $this->workflow->setHmr(true);
    }

    public function testSetHmrDisabledPersistsZero(): void
    {
        $this->configWriter->expects($this->once())
            ->method('save')
            ->with(ConfigProvider::HMR_ENABLED, '0');

        $this->workflow->setHmr(false);
    }

    public function testIsDevServerReachableProbesConfiguredUrl(): void
    {
        $this->prober->expects($this->once())
            ->method('probe')
            ->with('http://vite:5173/@vite/client')
            ->willReturn(new ProbeResult(true, 200, 'application/javascript'));

        $this->assertTrue($this->workflow->isDevServerReachable());
    }

    public function testIsDevServerReachableFalseWhenNotJavaScript(): void
    {
        $this->prober->method('probe')->willReturn(new ProbeResult(false, 502, 'text/html', 'bad gateway'));

        $this->assertFalse($this->workflow->isDevServerReachable());
    }

    public function testEnsureRunningLeavesAReachableServerAlone(): void
    {
        $this->prober->method('probe')->willReturn(new ProbeResult(true, 200, 'application/javascript'));
        $this->devServerProcess->expects($this->never())->method('start');

        $this->assertSame(['action' => 'already-running'], $this->workflow->ensureDevServerRunning('Acme/aurora', false));
    }

    public function testEnsureRunningSkipsWhenUnreachableAndNoStart(): void
    {
        $this->prober->method('probe')->willReturn(new ProbeResult(false, 0, '', 'refused'));
        $this->devServerProcess->expects($this->never())->method('start');

        $this->assertSame(['action' => 'skipped'], $this->workflow->ensureDevServerRunning('Acme/aurora', true));
    }

    public function testEnsureRunningSpawnsWhenUnreachable(): void
    {
        $this->prober->method('probe')->willReturn(new ProbeResult(false, 0, '', 'refused'));
        $info = ['pid' => 4321, 'theme' => 'Acme/aurora', 'log' => '/var/log/dev.log'];
        $this->devServerProcess->expects($this->once())
            ->method('start')
            ->with('Acme/aurora')
            ->willReturn($info);

        $this->assertSame(
            ['action' => 'started', 'info' => $info],
            $this->workflow->ensureDevServerRunning('Acme/aurora', false)
        );
    }
}
