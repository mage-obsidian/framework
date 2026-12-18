<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\ModernFrontendCli\Console\Command;

use MageObsidian\ModernFrontend\Model\Config\ConfigProvider;
use MageObsidian\ModernFrontend\Service\Dev\DevWorkflow;
use MageObsidian\ModernFrontend\Service\Dev\HmrTarget;
use Magento\Framework\Exception\FileSystemException;
use Magento\Framework\Exception\LocalizedException;
use Magento\Framework\App\State;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;
use MageObsidian\ModernFrontendCli\Console\DevelopmentOnly;
use MageObsidian\ModernFrontendCli\Utils\CustomSymfonyStyle;

class FrontendHmrCommand extends Command
{
    public function __construct(
        private readonly State $state,
        private readonly ConfigProvider $configProvider,
        private readonly DevWorkflow $devWorkflow,
        private readonly DevelopmentOnly $developmentOnly
    ) {
        parent::__construct();
    }

    /**
     * Configures the command.
     *
     * @return void
     */
    protected function configure(): void
    {
        $this->setName('mage-obsidian:frontend:hmr')
             ->setDescription('Manage Hot Module Replacement (HMR) configuration for modules and themes compatible with the modern frontend.')
             ->addOption(
                 'show',
                 null,
                 InputOption::VALUE_NONE,
                 'Show the current status of Hot Module Replacement (HMR).'
             )
             ->addOption('enable', null, InputOption::VALUE_NONE, 'Enable Hot Module Replacement (HMR).')
             ->addOption('disable', null, InputOption::VALUE_NONE, 'Disable Hot Module Replacement (HMR).');

        parent::configure();
    }

    /**
     * Executes the command.
     *
     * @param InputInterface $input
     * @param OutputInterface $output
     *
     * @return int
     */
    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        if ($input->getOption('enable') && $this->developmentOnly->refuses($output)) {
            return Command::FAILURE;
        }

        $io = new CustomSymfonyStyle($input, $output);

        try {
            $this->state->setAreaCode('global');

            switch (true) {
                case $input->getOption('show'):
                    $this->showConfig($io);
                    break;
                case $input->getOption('enable'):
                    $this->report($io, true, $this->devWorkflow->setHmr(true));
                    break;
                case $input->getOption('disable'):
                    $this->report($io, false, $this->devWorkflow->setHmr(false));
                    break;
                default:
                    $this->showUsage($io);
                    return Command::FAILURE;
            }
        } catch (FileSystemException|LocalizedException $e) {
            $io->error('An error occurred: ' . $e->getMessage());
            return Command::FAILURE;
        }

        return Command::SUCCESS;
    }

    /**
     * Show the current status of Hot Module Replacement (HMR).
     *
     * @param CustomSymfonyStyle $io
     */
    private function showConfig(CustomSymfonyStyle $io): void
    {
        $mode = $this->state->getMode();
        $requested = $this->configProvider->isHmrRequested();
        $effective = $this->configProvider->isHmrEnabled();
        $io->info(sprintf(
            'Hot Module Replacement (HMR) is currently %s (flag %s, %s mode).',
            $effective ? 'enabled' : 'disabled',
            $requested ? 'on' : 'off',
            $mode
        ));
        if ($requested && $mode === State::MODE_PRODUCTION) {
            $io->warning('Hot Module Replacement (HMR) is enabled but will be ignored because the system is in production mode.');
        }
        if ($requested && $mode === State::MODE_DEFAULT && !$this->configProvider->isHmrPinned()) {
            $io->warning(
                'The HMR flag is set in the database but ignored in default mode: outside developer mode it only counts '
                . 'when pinned in app/etc/env.php. Run bin/magento mage-obsidian:frontend:hmr --enable to pin it.'
            );
        }
    }

    /**
     * Tell the operator what was written and where it takes effect.
     *
     * @param CustomSymfonyStyle $io
     * @param bool $enabled
     * @param HmrTarget $target
     */
    private function report(CustomSymfonyStyle $io, bool $enabled, HmrTarget $target): void
    {
        $io->success(sprintf(
            'Hot Module Replacement (HMR) has been %s and the config and full page caches were flushed.',
            $enabled ? 'enabled' : 'disabled'
        ));
        if ($target === HmrTarget::DeploymentConfig) {
            $io->note(
                'Written to app/etc/env.php (system/default/mage_obsidian/hmr/enabled): outside developer mode '
                . 'the flag only counts when it is pinned there, and the admin field becomes read-only.'
            );
        }
    }

    /**
     * Displays the usage message when no options are specified.
     *
     * @param CustomSymfonyStyle $io
     *
     * @return void
     */
    private function showUsage(CustomSymfonyStyle $io): void
    {
        $io->title('MageObsidian Frontend HMR Manager');
        $io->warning('No valid option specified. Please choose an action.');

        $io->section('Available Actions');
        $io->listing([
            '<info>--show</info>    : Show the current status of HMR.',
            '<info>--enable</info>  : Enable Hot Module Replacement.',
            '<info>--disable</info> : Disable Hot Module Replacement.',
        ]);

        $io->section('Usage Examples');
        $io->listing([
            'bin/magento mage-obsidian:frontend:hmr --show',
            'bin/magento mage-obsidian:frontend:hmr --enable',
            'bin/magento mage-obsidian:frontend:hmr --disable',
        ]);
    }
}
