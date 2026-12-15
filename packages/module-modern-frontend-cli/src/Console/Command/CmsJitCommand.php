<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\ModernFrontendCli\Console\Command;

use Magento\Framework\App\Area;
use Magento\Framework\App\State;
use Magento\Framework\Exception\LocalizedException;
use MageObsidian\ModernFrontend\Service\Cms\DeltaStylesheet;
use MageObsidian\ModernFrontend\Service\Cms\PendingDelta;
use MageObsidian\ModernFrontend\Service\Cms\TailwindCli;
use MageObsidian\ModernFrontendCli\Utils\CustomSymfonyStyle;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;

class CmsJitCommand extends Command
{
    private const string OPTION_SHOW = 'show';
    private const string OPTION_PENDING = 'pending';

    public function __construct(
        private readonly State $state,
        private readonly DeltaStylesheet $delta,
        private readonly TailwindCli $tailwind,
        private readonly ?PendingDelta $pendingDelta = null
    ) {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this->setName('mage-obsidian:cms:jit')
            ->setDescription('Rebuild the CSS for Tailwind classes written in CMS content after the last build.')
            ->addOption(self::OPTION_SHOW, null, InputOption::VALUE_NONE, 'Report the current state without rebuilding.')
            ->addOption(self::OPTION_PENDING, null, InputOption::VALUE_NONE, 'Rebuild only when the pending dirty flag is set.');

        parent::configure();
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $io = new CustomSymfonyStyle($input, $output);

        try {
            $this->state->setAreaCode(Area::AREA_FRONTEND);
        } catch (LocalizedException) {
        }

        if ($input->getOption(self::OPTION_PENDING) && !$input->getOption(self::OPTION_SHOW)) {
            return $this->executePending($io);
        }

        if (!$this->tailwind->isAvailable()) {
            $io->warning(
                'The Tailwind CLI is not at ' . $this->tailwind->getBinaryPath() . '. '
                . 'Classes written in CMS content after the last theme build will not be generated. '
                . 'See the CMS docs for the one-line install.'
            );
        }

        if ($input->getOption(self::OPTION_SHOW)) {
            $state = $this->delta->state();
        } else {
            $state = $this->delta->regenerate();
            if (!$state['skipped'] && ($state['failed'] ?? 0) === 0) {
                $this->pendingDelta?->clear();
            }
        }

        return $this->reportState($io, $state);
    }

    private function executePending(CustomSymfonyStyle $io): int
    {
        if ($this->pendingDelta === null || !$this->pendingDelta->isPending()) {
            $io->success('No pending CMS delta changes.');

            return Command::SUCCESS;
        }

        if (!$this->tailwind->isAvailable()) {
            $io->warning(
                'The Tailwind CLI is not at ' . $this->tailwind->getBinaryPath() . '. '
                . 'Classes written in CMS content after the last theme build will not be generated. '
                . 'See the CMS docs for the one-line install.'
            );
        }

        $result = $this->pendingDelta->compileIfPending();
        if ($result === null) {
            $io->success('No pending CMS delta changes.');

            return Command::SUCCESS;
        }

        if (!($result['cleared'] ?? false)) {
            $io->error('CMS delta compilation did not complete; pending flag retained for retry.');

            return Command::FAILURE;
        }

        return $this->reportState($io, $result);
    }

    private function reportState(CustomSymfonyStyle $io, array $state): int
    {
        $io->info('Stylesheet: pub/media/' . $this->delta->relativePath());
        $io->table(
            ['Classes', 'Bytes', 'Themes', 'Unresolved'],
            [[$state['classes'], $state['bytes'], $state['themes'] ?? 1, count($state['unresolved'])]]
        );

        if ($state['unresolved'] !== []) {
            $io->warning(
                'Tailwind generated no rule for these classes, so they will not apply: '
                . implode(', ', $state['unresolved'])
            );
        }

        if ($state['classes'] === 0) {
            $io->success('No delta: the build already covers every class in CMS content.');

            return Command::SUCCESS;
        }

        $io->success(sprintf('%d class(es) generated on the fly.', $state['classes']));

        return Command::SUCCESS;
    }
}
