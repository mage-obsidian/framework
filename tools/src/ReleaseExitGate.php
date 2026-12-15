<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2026 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */

declare(strict_types=1);

namespace MageObsidian\Monorepo;

use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;
use MageObsidian\Monorepo\ExitGate\ArchiveInspectorInterface;
use MageObsidian\Monorepo\ExitGate\ClockInterface;
use MageObsidian\Monorepo\ExitGate\CommandResult;
use MageObsidian\Monorepo\ExitGate\CommandRunnerInterface;
use MageObsidian\Monorepo\ExitGate\CriterionResult;
use MageObsidian\Monorepo\ExitGate\GateReport;
use RecursiveDirectoryIterator;
use RecursiveIteratorIterator;
use SplFileInfo;
use Throwable;

final class ReleaseExitGate
{
    public const array CRITERION_KEYS = [
        1 => 'openspec',
        2 => 'candidate-gate',
        3 => 'storefront-verification',
        4 => 'wiring',
        5 => 'supply-chain',
        6 => 'docs',
        7 => 'demo-rehearsal',
        8 => 'release-sequence',
    ];

    public const array REQUIRED_REPOSITORIES = ['framework', 'storefront', 'theme-default', 'storefront-verification', 'docs'];

    public const array COMPLETION_TYPES = ['git-tag', 'branch-merged'];

    public const array REQUIREMENT_TYPES = ['npm-package', 'file-contains', 'file-lacks'];

    private array $heads = [];

    private array $candidateCommits = [];

    private array $stepCompletion = [];

    public function __construct(
        private readonly array $manifest,
        private readonly string $manifestPath,
        private readonly string $root,
        private readonly CommandRunnerInterface $runner,
        private readonly ClockInterface $clock,
        private readonly ArchiveInspectorInterface $archives,
        private readonly string $workDirectory,
        private readonly array $pathOverrides = [],
    ) {
        $violations = self::manifestViolations($manifest);
        if ($violations !== []) {
            throw new InvalidArgumentException(sprintf('invalid exit gate manifest %s: %s', $manifestPath, implode('; ', $violations)));
        }
    }

    public static function manifestViolations(array $manifest): array
    {
        $line = is_string($manifest['line'] ?? null) ? $manifest['line'] : null;
        $violations = ReleaseLine::validateManifestData($manifest, $line);
        if ($violations !== []) {
            return $violations;
        }

        $version = $manifest['version'] ?? null;
        if (!is_string($version) || ReleaseLine::lineFromVersion($version) !== $line) {
            $violations[] = sprintf('manifest "version" must be an X.Y.Z version of line "%s"', (string) $line);
        }
        if (!self::filled($manifest['docsBranch'] ?? null)) {
            $violations[] = 'manifest "docsBranch" must be a non-empty string';
        }

        $repositories = $manifest['repositories'] ?? null;
        if (!is_array($repositories)) {
            $violations[] = 'manifest "repositories" must be an object';
            $repositories = [];
        }
        foreach (self::REQUIRED_REPOSITORIES as $key) {
            $repository = $repositories[$key] ?? null;
            if (!is_array($repository) || !self::filled($repository['path'] ?? null)) {
                $violations[] = sprintf('repository "%s" must declare a non-empty "path"', $key);
            }
        }

        $violations = [...$violations, ...self::criteriaViolations($manifest)];
        $violations = [...$violations, ...self::sectionViolations($manifest, $repositories)];

        return [...$violations, ...self::sequenceViolations($manifest, $repositories)];
    }

    public function evaluate(?string $step = null): GateReport
    {
        $this->heads = [];
        $this->candidateCommits = [];
        $this->stepCompletion = [];

        $criteria = [
            $this->evaluateOpenSpec(),
            $this->evaluateCandidateGate(),
            $this->evaluateStorefrontVerification(),
            $this->evaluateWiring(),
            $this->evaluateSupplyChain(),
            $this->evaluateDocs(),
            $this->evaluateDemoRehearsal(),
            $this->evaluateReleaseSequence($step),
        ];

        return new GateReport($this->version(), $this->manifestPath, $step, $criteria, $this->sequenceStatus());
    }

    public function evaluateOpenSpec(): CriterionResult
    {
        $config = $this->manifest['openspec'];
        $root = $this->openspecRoot();
        $violations = [];

        $open = [];
        $required = [];
        foreach ($this->manifest['changes'] as $change) {
            $id = trim((string) $change['id']);
            $status = (string) $change['status'];
            if ($status === 'dropped') {
                continue;
            }
            $required[] = $id;
            if (!in_array($status, ReleaseLine::CLOSED_STATUSES, true)) {
                $open[] = sprintf('%s (%s)', $id, $status);
            }
        }
        if ($open !== []) {
            $violations[] = sprintf('release train has %d open change(s) in the manifest: %s', count($open), implode(', ', $open));
        }

        $expected = (int) $config['expectedChanges'];
        if (count($this->manifest['changes']) !== $expected) {
            $violations[] = sprintf('manifest lists %d change(s), expected exactly %d', count($this->manifest['changes']), $expected);
        }

        $changesDir = $root . '/' . trim((string) $config['changesDir'], '/');
        $archiveDir = $root . '/' . trim((string) $config['archiveDir'], '/');
        $specsDir = $root . '/' . trim((string) $config['specsDir'], '/');
        $archived = $this->archivedChangeDirectories($archiveDir);

        $syncedCapabilities = [];
        foreach ($required as $id) {
            if (is_dir($changesDir . '/' . $id)) {
                $violations[] = sprintf('change "%s" is still open under %s', $id, $changesDir . '/' . $id);
                continue;
            }
            $archivedDir = $archived[$id] ?? null;
            if ($archivedDir === null) {
                $violations[] = sprintf('change "%s" is not archived under %s', $id, $archiveDir);
                continue;
            }
            foreach ($this->specCapabilities($archivedDir . '/specs') as $capability) {
                if (!is_file($specsDir . '/' . $capability . '/spec.md')) {
                    $violations[] = sprintf('spec "%s" of archived change "%s" is not synced into %s', $capability, $id, $specsDir);
                } else {
                    $syncedCapabilities[$capability] = true;
                }
            }
        }

        $validation = $this->runner->run((array) $config['validateCommand'], $root);
        if (!$validation->succeeded()) {
            $violations[] = sprintf('%s failed (exit %d): %s', implode(' ', (array) $config['validateCommand']), $validation->exitCode, $this->tail($validation->output));
        }

        if (($config['strictSyncedSpecs'] ?? false) === true) {
            foreach (array_keys($syncedCapabilities) as $capability) {
                $strict = $this->runner->run(['openspec', 'validate', $capability, '--type', 'spec', '--strict'], $root);
                if (!$strict->succeeded()) {
                    $violations[] = sprintf('openspec validate %s --type spec --strict failed (exit %d): %s', $capability, $strict->exitCode, $this->tail($strict->output));
                }
            }
        }

        return $this->result(1, $violations);
    }

    public function evaluateCandidateGate(): CriterionResult
    {
        $config = $this->manifest['candidateGate'];
        $version = (string) $config['version'];
        $violations = [];

        $receiptPath = $this->candidateReceiptPath();
        $now = $this->clock->now()->getTimestamp();
        $maxAge = (int) ($config['maxAgeSeconds'] ?? CandidateGate::DEFAULT_MAX_AGE_SECONDS);

        foreach ((array) $config['repositories'] as $repo) {
            $commit = $this->candidateCommit((string) $repo);
            if ($commit === null) {
                $violations[] = sprintf('cannot resolve HEAD of repository "%s"', (string) $repo);
                continue;
            }
            $violations = [...$violations, ...CandidateGate::violations(
                $receiptPath,
                $version,
                $this->commitKey((string) $repo),
                $commit,
                $now,
                $maxAge,
                [(string) $config['profile']],
            )];
        }
        $violations = array_values(array_unique($violations));

        $golden = (array) ($config['golden'] ?? []);
        if ($violations === [] && ($golden['required'] ?? false) === true) {
            $violations = [...$violations, ...$this->goldenViolations($golden)];
        }

        return $this->result(2, $violations);
    }

    public function evaluateStorefrontVerification(): CriterionResult
    {
        $config = $this->manifest['storefrontVerification'];
        $repo = (string) $config['repo'];
        $repoPath = $this->repoPath($repo);
        $violations = [];

        $head = $this->head($repo);
        if ($head === null) {
            $violations[] = sprintf('cannot resolve HEAD of repository "%s"', $repo);
        }

        $gapsPath = $repoPath . '/' . ltrim((string) $config['knownGapsPath'], '/');
        $gapsDigest = is_file($gapsPath) ? hash_file('sha256', $gapsPath) : null;
        $violations = [...$violations, ...$this->knownGapsViolations($gapsPath, (array) $config['knownGapsBlockingStatuses'])];

        if (($config['enforcePerfBudgets'] ?? false) === true) {
            $budgets = $repoPath . '/' . ltrim((string) $config['perfBudgetsPath'], '/');
            if (!is_file($budgets)) {
                $violations[] = sprintf('performance budgets file %s does not exist', $budgets);
            }
        }

        foreach ((array) $config['environments'] as $environment => $mode) {
            $path = $repoPath . '/' . ltrim(str_replace(['{version}', '{env}'], [$this->version(), (string) $environment], (string) $config['receiptPattern']), '/');
            [$data, $problems] = $this->readReceipt($path, sprintf('storefront-verification receipt for "%s"', (string) $environment));
            $violations = [...$violations, ...$problems];
            if ($data === null) {
                continue;
            }
            $violations = [...$violations, ...$this->environmentViolations((string) $environment, (string) $mode, $data, $head, $gapsDigest, $config)];
        }

        return $this->result(3, $violations);
    }

    public function evaluateWiring(): CriterionResult
    {
        $wiring = $this->manifest['wiring'];
        $group = (string) $wiring['group'];
        $strict = ($wiring['requireEveryMatrixCell'] ?? false) === true;

        [$data, $violations] = $this->readReceipt($this->candidateReceiptPath(), 'candidate receipt');
        if ($data === null) {
            return $this->result(4, $violations);
        }

        $cells = $data['cells'] ?? null;
        if (!is_array($cells) || $cells === []) {
            return $this->result(4, [...$violations, 'candidate receipt contains no matrix cells to check for @group ' . $group]);
        }

        foreach ($cells as $cell) {
            $id = is_array($cell) ? (string) ($cell['id'] ?? 'unknown') : 'unknown';
            $result = is_array($cell) ? ($cell[$group] ?? null) : null;
            if (!is_array($result)) {
                if ($strict) {
                    $violations[] = sprintf('matrix cell "%s" has no @group %s result', $id, $group);
                }
                continue;
            }
            if (($result['status'] ?? null) !== 'pass') {
                $violations[] = sprintf('matrix cell "%s" @group %s status is %s, expected pass', $id, $group, (string) ($result['status'] ?? 'missing'));
            }
            if (!is_int($result['tests'] ?? null) || $result['tests'] <= 0) {
                $violations[] = sprintf('matrix cell "%s" @group %s ran no tests', $id, $group);
            }
            if (($result['failures'] ?? null) !== 0) {
                $violations[] = sprintf('matrix cell "%s" @group %s has %s failure(s)', $id, $group, (string) ($result['failures'] ?? 'unknown'));
            }
        }

        return $this->result(4, $violations);
    }

    public function evaluateSupplyChain(): CriterionResult
    {
        $config = $this->manifest['supplyChain'];

        $violations = [
            ...$this->monorepoBuilderViolations((array) $config['monorepoBuilder']),
            ...$this->archiveViolations((array) $config['archive']),
            ...$this->waiverViolations((array) $config['audit']),
            ...$this->auditViolations((array) $config['audit']),
            ...$this->provenanceViolations((array) $config['npmProvenance']),
        ];

        return $this->result(5, $violations);
    }

    public function evaluateDocs(): CriterionResult
    {
        $config = $this->manifest['docs'];
        $repoPath = $this->repoPath((string) $config['repo']);
        $violations = [];
        $python = is_file($repoPath . '/.venv/bin/python3') ? $repoPath . '/.venv/bin/python3' : 'python3';
        $mkdocs = is_file($repoPath . '/.venv/bin/mkdocs') ? $repoPath . '/.venv/bin/mkdocs' : 'mkdocs';
        $siteDir = isset($config['siteDir']) && is_string($config['siteDir']) && trim($config['siteDir']) !== ''
            ? $config['siteDir']
            : null;

        if (($config['strictBuild'] ?? false) === true) {
            $buildArgv = [$mkdocs, 'build', '--strict'];
            if ($siteDir !== null) {
                $buildArgv[] = '-d';
                $buildArgv[] = $siteDir;
            }
            $result = $this->runner->run($buildArgv, $repoPath);
            if (!$result->succeeded()) {
                $violations[] = sprintf('mkdocs build --strict failed (exit %d): %s', $result->exitCode, $this->tail($result->output));
            }
        }

        foreach ((array) $config['checks'] as $check) {
            if (is_array($check)) {
                $name = (string) ($check['name'] ?? '');
                $args = array_map(static fn (mixed $v): string => (string) $v, (array) ($check['args'] ?? []));
            } else {
                $name = (string) $check;
                $args = [];
            }
            $argv = [$python, '-m', 'docs_checks', $name, ...$args];
            $result = $this->runner->run($argv, $repoPath, ['PYTHONPATH' => 'scripts']);
            if (!$result->succeeded()) {
                $violations[] = sprintf('docs_checks %s failed (exit %d): %s', $name, $result->exitCode, $this->tail($result->output));
            }
        }

        return $this->result(6, $violations);
    }

    public function evaluateDemoRehearsal(): CriterionResult
    {
        $config = $this->manifest['demoRehearsal'];
        $version = $this->version();
        $path = $this->demoReceiptPath();

        [$data, $violations] = $this->readReceipt($path, 'demo rehearsal receipt');
        if ($data === null) {
            return $this->result(7, [...$violations, sprintf('run the non-publishing rehearsal of deploy-demo.sh for %s and record its receipt at %s', $version, $path)]);
        }

        if (($data['schema_version'] ?? null) !== 1) {
            $violations[] = sprintf('demo rehearsal receipt schema_version is %s, expected 1', (string) ($data['schema_version'] ?? 'missing'));
        }
        if (($data['version'] ?? null) !== $version) {
            $violations[] = sprintf('demo rehearsal receipt version is %s, expected %s', (string) ($data['version'] ?? 'missing'), $version);
        }
        if (($data['status'] ?? null) !== 'pass') {
            $violations[] = sprintf('demo rehearsal status is %s, expected pass', (string) ($data['status'] ?? 'missing'));
        }
        $modes = (array) $config['allowedModes'];
        if (!in_array($data['mode'] ?? null, $modes, true)) {
            $violations[] = sprintf('demo rehearsal mode "%s" is not accepted (expected one of: %s)', (string) ($data['mode'] ?? 'missing'), implode(', ', $modes));
        }
        if (($data['published'] ?? null) !== false) {
            $violations[] = 'demo rehearsal receipt must record published=false (no tags pushed, live demo untouched)';
        }

        foreach ((array) $config['repositories'] as $repo) {
            $expected = $this->candidateCommit((string) $repo);
            $recorded = $data['commits'][$this->commitKey((string) $repo)] ?? null;
            if ($expected === null || !is_string($recorded) || $recorded !== $expected) {
                $violations[] = sprintf(
                    'demo rehearsal commit for %s is %s, expected HEAD %s',
                    (string) $repo,
                    is_string($recorded) ? $recorded : 'missing',
                    $expected ?? 'unresolved',
                );
            }
        }

        $violations = [...$violations, ...$this->freshnessViolations($data['generated_at'] ?? null, (int) ($config['maxAgeSeconds'] ?? CandidateGate::DEFAULT_MAX_AGE_SECONDS), 'demo rehearsal receipt')];

        return $this->result(7, $violations);
    }

    public function evaluateReleaseSequence(?string $step = null): CriterionResult
    {
        $sequence = $this->manifest['releaseSequence'];
        $ids = array_column($sequence, 'id');
        $violations = [];

        $target = null;
        if ($step !== null) {
            $target = array_search($step, $ids, true);
            if ($target === false) {
                return $this->result(8, [sprintf('unknown release step "%s" (known: %s)', $step, implode(', ', $ids))], $this->planNotes());
            }
        }

        $completed = array_map(fn (array $entry): bool => $this->isStepCompleted($entry), $sequence);

        foreach ($sequence as $index => $entry) {
            if (!$completed[$index]) {
                continue;
            }
            foreach ($sequence as $priorIndex => $prior) {
                if ($priorIndex < $index && !$completed[$priorIndex]) {
                    $violations[] = sprintf('out-of-order tags: "%s" is already cut but its predecessor "%s" is not', $entry['id'], $prior['id']);
                }
            }
        }

        if ($target !== null) {
            $entry = $sequence[$target];
            foreach ($sequence as $priorIndex => $prior) {
                if ($priorIndex < $target && !$completed[$priorIndex]) {
                    $violations[] = sprintf('step "%s" cannot run before "%s" is completed', $entry['id'], $prior['id']);
                }
            }
            if ($completed[$target]) {
                $violations[] = sprintf('step "%s" is already completed', $entry['id']);
            }
            $violations = [...$violations, ...$this->requirementViolations($entry)];
        }

        return $this->result(8, array_values(array_unique($violations)), $this->planNotes());
    }

    private static function criteriaViolations(array $manifest): array
    {
        $criteria = $manifest['exitCriteria'] ?? null;
        if (!is_array($criteria) || !array_is_list($criteria)) {
            return ['manifest "exitCriteria" must be a JSON array'];
        }

        $violations = [];
        $seen = [];
        foreach ($criteria as $criterion) {
            $id = is_array($criterion) ? ($criterion['id'] ?? null) : null;
            if (!is_int($id) || !isset(self::CRITERION_KEYS[$id])) {
                $violations[] = 'exit criterion must have an "id" between 1 and 8';
                continue;
            }
            $seen[$id] = true;
            if (($criterion['key'] ?? null) !== self::CRITERION_KEYS[$id]) {
                $violations[] = sprintf('exit criterion %d must use key "%s"', $id, self::CRITERION_KEYS[$id]);
            }
            if (!self::filled($criterion['title'] ?? null)) {
                $violations[] = sprintf('exit criterion %d must have a non-empty "title"', $id);
            }
            if (!is_bool($criterion['required'] ?? null)) {
                $violations[] = sprintf('exit criterion %d must declare boolean "required"', $id);
            }
        }
        foreach (array_keys(self::CRITERION_KEYS) as $id) {
            if (!isset($seen[$id])) {
                $violations[] = sprintf('exit criterion %d is not defined', $id);
            }
        }

        return $violations;
    }

    private static function sectionViolations(array $manifest, array $repositories): array
    {
        $violations = [];
        $require = static function (string $section, array $keys) use ($manifest, &$violations): ?array {
            $data = $manifest[$section] ?? null;
            if (!is_array($data) || array_is_list($data)) {
                $violations[] = sprintf('manifest "%s" must be a JSON object', $section);

                return null;
            }
            foreach ($keys as $key => $type) {
                $value = $data[$key] ?? null;
                $valid = match ($type) {
                    'string' => self::filled($value),
                    'int' => is_int($value),
                    'list' => is_array($value) && $value !== [] && array_is_list($value),
                    'object' => is_array($value) && $value !== [] && !array_is_list($value),
                    default => $value !== null,
                };
                if (!$valid) {
                    $violations[] = sprintf('manifest "%s.%s" must be a valid %s', $section, $key, $type);
                }
            }

            return $data;
        };

        $require('openspec', [
            'root' => 'string', 'changesDir' => 'string', 'archiveDir' => 'string', 'specsDir' => 'string',
            'expectedChanges' => 'int', 'validateCommand' => 'list',
        ]);
        $candidate = $require('candidateGate', [
            'profile' => 'string', 'version' => 'string', 'repositories' => 'list',
        ]);
        if ($candidate !== null && !in_array($candidate['profile'] ?? null, CandidateGate::ALLOWED_PROFILES, true)) {
            $violations[] = 'manifest "candidateGate.profile" must be one of: ' . implode(', ', CandidateGate::ALLOWED_PROFILES);
        }
        $require('storefrontVerification', [
            'repo' => 'string', 'environments' => 'object', 'receiptPattern' => 'string', 'maxCspViolations' => 'int',
            'perfBudgetsPath' => 'string', 'knownGapsPath' => 'string', 'knownGapsBlockingStatuses' => 'list',
        ]);
        $require('wiring', ['group' => 'string']);
        $supply = $require('supplyChain', ['monorepoBuilder' => 'object', 'archive' => 'object', 'audit' => 'object', 'npmProvenance' => 'object']);
        if ($supply !== null) {
            $archive = (array) ($supply['archive'] ?? []);
            if (!is_array($archive['requiredFiles'] ?? null) || $archive['requiredFiles'] === []) {
                $violations[] = 'manifest "supplyChain.archive.requiredFiles" must list the files every archive must carry';
            }
        }
        $require('docs', ['repo' => 'string', 'checks' => 'list']);
        $require('demoRehearsal', ['allowedModes' => 'list', 'repositories' => 'list']);

        foreach (['candidateGate' => ['repositories'], 'demoRehearsal' => ['repositories']] as $section => $keys) {
            foreach ($keys as $key) {
                foreach ((array) ($manifest[$section][$key] ?? []) as $repo) {
                    $violations = [...$violations, ...self::repositoryReference($repositories, $repo, $section . '.' . $key, true)];
                }
            }
        }
        foreach (['storefrontVerification' => 'repo', 'docs' => 'repo'] as $section => $key) {
            $violations = [...$violations, ...self::repositoryReference($repositories, $manifest[$section][$key] ?? null, $section . '.' . $key, false)];
        }
        foreach (['monorepoBuilder', 'archive'] as $key) {
            foreach ((array) ($manifest['supplyChain'][$key]['repos'] ?? []) as $repo) {
                $violations = [...$violations, ...self::repositoryReference($repositories, $repo, 'supplyChain.' . $key . '.repos', false)];
            }
        }
        foreach ((array) ($manifest['supplyChain']['audit']['commands'] ?? []) as $command) {
            $violations = [...$violations, ...self::repositoryReference($repositories, $command['repo'] ?? null, 'supplyChain.audit.commands', false)];
        }
        $violations = [...$violations, ...self::repositoryReference($repositories, $manifest['supplyChain']['npmProvenance']['repo'] ?? null, 'supplyChain.npmProvenance.repo', false)];

        return $violations;
    }

    private static function sequenceViolations(array $manifest, array $repositories): array
    {
        $sequence = $manifest['releaseSequence'] ?? null;
        if (!is_array($sequence) || $sequence === [] || !array_is_list($sequence)) {
            return ['manifest "releaseSequence" must be a non-empty JSON array'];
        }

        $violations = [];
        $seen = [];
        foreach ($sequence as $index => $entry) {
            $id = is_array($entry) ? ($entry['id'] ?? null) : null;
            if (!self::filled($id)) {
                $violations[] = sprintf('release step at index %d must have a non-empty "id"', $index);
                continue;
            }
            if (isset($seen[$id])) {
                $violations[] = sprintf('duplicate release step "%s"', $id);
            }
            $seen[$id] = true;
            if (!self::filled($entry['command'] ?? null)) {
                $violations[] = sprintf('release step "%s" must document its "command"', $id);
            }
            $violations = [...$violations, ...self::repositoryReference($repositories, $entry['repo'] ?? null, 'releaseSequence.' . $id, false)];

            $completion = $entry['completion'] ?? null;
            $type = is_array($completion) ? ($completion['type'] ?? null) : null;
            if (!in_array($type, self::COMPLETION_TYPES, true)) {
                $violations[] = sprintf('release step "%s" must declare a completion of type: %s', $id, implode(', ', self::COMPLETION_TYPES));
            } elseif ($type === 'git-tag' && !self::filled($completion['tag'] ?? null)) {
                $violations[] = sprintf('release step "%s" git-tag completion needs a "tag"', $id);
            } elseif ($type === 'branch-merged' && (!self::filled($completion['branch'] ?? null) || !self::filled($completion['into'] ?? null))) {
                $violations[] = sprintf('release step "%s" branch-merged completion needs "branch" and "into"', $id);
            }

            foreach ((array) ($entry['requires'] ?? []) as $requirement) {
                if (!is_array($requirement) || !in_array($requirement['type'] ?? null, self::REQUIREMENT_TYPES, true)) {
                    $violations[] = sprintf('release step "%s" has a requirement of unknown type', $id);
                }
            }
        }

        return $violations;
    }

    private static function repositoryReference(array $repositories, mixed $repo, string $where, bool $needsCommitKey): array
    {
        if (!is_string($repo) || !isset($repositories[$repo])) {
            return [sprintf('"%s" references unknown repository "%s"', $where, is_scalar($repo) ? (string) $repo : 'missing')];
        }
        if ($needsCommitKey && !self::filled($repositories[$repo]['commitKey'] ?? null)) {
            return [sprintf('repository "%s" needs a "commitKey" to be used by "%s"', $repo, $where)];
        }

        return [];
    }

    private static function filled(mixed $value): bool
    {
        return is_string($value) && trim($value) !== '';
    }

    private function result(int $id, array $violations, array $notes = []): CriterionResult
    {
        $definition = [];
        foreach ($this->manifest['exitCriteria'] as $criterion) {
            if ($criterion['id'] === $id) {
                $definition = $criterion;
            }
        }

        return new CriterionResult(
            $id,
            (string) $definition['key'],
            (string) $definition['title'],
            (bool) $definition['required'],
            array_values($violations),
            $notes,
        );
    }

    private function version(): string
    {
        return (string) $this->manifest['version'];
    }

    private function resolvePath(string $path): string
    {
        if (str_starts_with($path, '~/')) {
            return rtrim((string) getenv('HOME'), '/') . substr($path, 1);
        }
        if (str_starts_with($path, '/')) {
            return $path;
        }

        return rtrim($this->root, '/') . '/' . $path;
    }

    private function repoPath(string $repo): string
    {
        if (isset($this->pathOverrides[$repo])) {
            return $this->resolvePath((string) $this->pathOverrides[$repo]);
        }

        return $this->resolvePath((string) $this->manifest['repositories'][$repo]['path']);
    }

    private function openspecRoot(): string
    {
        if (isset($this->pathOverrides['openspec'])) {
            return $this->resolvePath((string) $this->pathOverrides['openspec']);
        }

        return $this->resolvePath((string) $this->manifest['openspec']['root']);
    }

    private function commitKey(string $repo): string
    {
        return (string) $this->manifest['repositories'][$repo]['commitKey'];
    }

    private function git(string $repo, array $arguments): CommandResult
    {
        $path = $this->repoPath($repo);

        return $this->runner->run(['git', '-C', $path, ...$arguments], $path);
    }

    private function head(string $repo): ?string
    {
        if (!array_key_exists($repo, $this->heads)) {
            $this->heads[$repo] = $this->resolveCommit($repo, 'HEAD');
        }

        return $this->heads[$repo];
    }

    private function resolveCommit(string $repo, string $revision): ?string
    {
        $result = $this->git($repo, ['rev-parse', '-q', '--verify', $revision]);
        $commit = trim($result->output);
        if (!$result->succeeded() || preg_match('/^[0-9a-f]{6,64}$/', $commit) !== 1) {
            return null;
        }

        return $commit;
    }

    private function candidateCommit(string $repo): ?string
    {
        if (array_key_exists($repo, $this->candidateCommits)) {
            return $this->candidateCommits[$repo];
        }

        $commit = $this->head($repo);
        $tags = [$this->version(), 'engine-' . $this->version()];
        for ($depth = 0; $commit !== null && $depth < count($tags); $depth++) {
            $isRelease = false;
            foreach ($tags as $tag) {
                if ($this->resolveCommit($repo, 'refs/tags/' . $tag . '^{commit}') === $commit) {
                    $isRelease = true;
                    break;
                }
            }
            if (!$isRelease) {
                break;
            }
            $commit = $this->resolveCommit($repo, $commit . '^');
        }

        return $this->candidateCommits[$repo] = $commit;
    }

    private function candidateReceiptPath(): string
    {
        $configured = $this->manifest['candidateGate']['receiptPath'] ?? null;
        if (is_string($configured) && $configured !== '') {
            return $this->resolvePath($configured);
        }

        return CandidateGate::defaultReceiptPath((string) $this->manifest['candidateGate']['version']);
    }

    private function demoReceiptPath(): string
    {
        $configured = $this->manifest['demoRehearsal']['receiptPath'] ?? null;
        if (is_string($configured) && $configured !== '') {
            return $this->resolvePath($configured);
        }
        $override = getenv('MAGE_OBSIDIAN_DEMO_REHEARSAL_RECEIPT');
        if (is_string($override) && $override !== '') {
            return $override;
        }
        $directory = getenv('MAGE_OBSIDIAN_DEMO_REHEARSAL_RECEIPT_DIR');
        if (!is_string($directory) || $directory === '') {
            $directory = rtrim((string) getenv('HOME'), '/') . '/.local/state/mage-obsidian/demo-rehearsals';
        }

        return rtrim($directory, '/') . '/' . $this->version() . '.json';
    }

    private function readReceipt(string $path, string $label): array
    {
        if (!is_file($path)) {
            return [null, [sprintf('%s is missing at %s', $label, $path)]];
        }

        try {
            $data = json_decode((string) file_get_contents($path), true, 512, JSON_THROW_ON_ERROR);
        } catch (Throwable $e) {
            return [null, [sprintf('%s %s is unreadable JSON: %s', $label, $path, $e->getMessage())]];
        }
        if (!is_array($data) || array_is_list($data)) {
            return [null, [sprintf('%s %s must decode to a JSON object', $label, $path)]];
        }

        $digest = $data['digest'] ?? null;
        if (!is_string($digest) || $digest === '') {
            return [null, [sprintf('%s is missing digest', $label)]];
        }
        if (!hash_equals(CandidateGate::computeDigest($data), $digest)) {
            return [null, [sprintf('%s digest mismatch (tampered or corrupted receipt)', $label)]];
        }

        return [$data, []];
    }

    private function freshnessViolations(mixed $generatedAt, int $maxAge, string $label): array
    {
        if (!is_string($generatedAt) || $generatedAt === '') {
            return [sprintf('%s is missing generated_at timestamp', $label)];
        }

        try {
            $timestamp = (new DateTimeImmutable($generatedAt, new DateTimeZone('UTC')))->getTimestamp();
        } catch (Throwable) {
            return [sprintf('%s generated_at "%s" is not a valid timestamp', $label, $generatedAt)];
        }

        $now = $this->clock->now()->getTimestamp();
        if ($now - $timestamp > $maxAge) {
            return [sprintf('%s generated_at %s is older than %d seconds', $label, $generatedAt, $maxAge)];
        }
        if ($timestamp - $now > 300) {
            return [sprintf('%s generated_at %s is in the future', $label, $generatedAt)];
        }

        return [];
    }

    private function goldenViolations(array $golden): array
    {
        $repo = (string) ($golden['repo'] ?? 'framework');
        $commit = $this->candidateCommit($repo);
        if ($commit === null) {
            return [sprintf('cannot resolve HEAD of repository "%s" for the golden cell check', $repo)];
        }

        $checkName = (string) ($golden['checkName'] ?? 'Golden Cell');
        $result = $this->runner->run([
            'gh',
            'api',
            sprintf('repos/:owner/:repo/commits/%s/check-runs', $commit),
            '--jq',
            sprintf('.check_runs[] | select(.name | test("%s"; "i")) | .conclusion', $checkName),
        ], $this->repoPath($repo));

        if (!$result->succeeded()) {
            return [sprintf('could not query GitHub Actions for commit %s: %s', $commit, $this->tail($result->output))];
        }
        $conclusions = array_values(array_filter(array_map('trim', explode("\n", $result->output))));
        if (!in_array('success', $conclusions, true)) {
            return [sprintf('GitHub Actions "%s" check is not green for commit %s', $checkName, $commit)];
        }

        return [];
    }

    private function knownGapsViolations(string $path, array $blockingStatuses): array
    {
        if (!is_file($path)) {
            return [sprintf('known gaps registry %s does not exist', $path)];
        }

        try {
            $data = json_decode((string) file_get_contents($path), true, 512, JSON_THROW_ON_ERROR);
        } catch (Throwable $e) {
            return [sprintf('known gaps registry %s is unreadable JSON: %s', $path, $e->getMessage())];
        }
        $entries = is_array($data) ? ($data['entries'] ?? null) : null;
        if (!is_array($entries) || !array_is_list($entries)) {
            return [sprintf('known gaps registry %s must contain an "entries" array', $path)];
        }

        $violations = [];
        foreach ($entries as $entry) {
            $status = is_array($entry) ? ($entry['status'] ?? null) : null;
            if (is_string($status) && in_array($status, $blockingStatuses, true)) {
                $violations[] = sprintf('known gap "%s" is still %s', (string) ($entry['id'] ?? 'unknown'), $status);
            }
        }

        return $violations;
    }

    private function environmentViolations(string $environment, string $mode, array $data, ?string $head, string|false|null $gapsDigest, array $config): array
    {
        $label = sprintf('storefront-verification "%s"', $environment);
        $violations = [];

        if (($data['schema_version'] ?? null) !== 1) {
            $violations[] = sprintf('%s receipt schema_version is %s, expected 1', $label, (string) ($data['schema_version'] ?? 'missing'));
        }
        if (($data['environment'] ?? null) !== $environment) {
            $violations[] = sprintf('%s receipt belongs to environment %s', $label, (string) ($data['environment'] ?? 'missing'));
        }
        if (($data['version'] ?? null) !== $this->version()) {
            $violations[] = sprintf('%s receipt version is %s, expected %s', $label, (string) ($data['version'] ?? 'missing'), $this->version());
        }
        $recordedMode = $data['mode'] ?? null;
        if ($recordedMode !== $mode && !($mode === 'smoke' && $recordedMode === 'full')) {
            $violations[] = sprintf('%s receipt mode is %s, expected %s', $label, (string) ($recordedMode ?? 'missing'), $mode);
        }
        if (($data['status'] ?? null) !== 'pass') {
            $violations[] = sprintf('%s status is %s, expected pass', $label, (string) ($data['status'] ?? 'missing'));
        }
        $recorded = $data['commit'] ?? null;
        if ($head === null || !is_string($recorded) || $recorded !== $head) {
            $violations[] = sprintf('%s receipt commit is %s, expected HEAD %s', $label, is_string($recorded) ? $recorded : 'missing', $head ?? 'unresolved');
        }

        $csp = $data['cspViolations'] ?? null;
        if (!is_int($csp) || $csp > (int) $config['maxCspViolations']) {
            $violations[] = sprintf('%s reports %s CSP violation(s), allowed %d', $label, is_int($csp) ? (string) $csp : 'unknown', (int) $config['maxCspViolations']);
        }
        $e2e = $data['e2eRegressions'] ?? null;
        if (!is_int($e2e) || $e2e !== 0) {
            $violations[] = sprintf('%s reports %s E2E regression(s), expected 0', $label, is_int($e2e) ? (string) $e2e : 'unknown');
        }
        if (($config['enforcePerfBudgets'] ?? false) === true) {
            $perf = $data['perfRegressions'] ?? null;
            if (!is_int($perf) || $perf !== 0) {
                $violations[] = sprintf('%s reports %s performance budget regression(s), expected 0', $label, is_int($perf) ? (string) $perf : 'unknown');
            }
        }
        if (is_string($gapsDigest) && ($data['knownGapsSha256'] ?? null) !== $gapsDigest) {
            $violations[] = sprintf('%s receipt was recorded against a different known-gaps.json (registry changed since the run)', $label);
        }

        return $violations;
    }

    private function archivedChangeDirectories(string $archiveDir): array
    {
        $archived = [];
        foreach (glob($archiveDir . '/*', GLOB_ONLYDIR) ?: [] as $directory) {
            if (preg_match('/^\d{4}-\d{2}-\d{2}-(.+)$/', basename($directory), $matches) === 1) {
                $archived[$matches[1]] = $directory;
            }
        }

        return $archived;
    }

    private function specCapabilities(string $specsRoot): array
    {
        if (!is_dir($specsRoot)) {
            return [];
        }

        $capabilities = [];
        $prefix = rtrim($specsRoot, '/') . '/';
        $iterator = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($specsRoot));
        foreach ($iterator as $file) {
            if (!$file instanceof SplFileInfo || !$file->isFile() || $file->getFilename() !== 'spec.md') {
                continue;
            }
            $dir = dirname($file->getPathname());
            if (!str_starts_with($dir, $prefix)) {
                continue;
            }
            $relative = substr($dir, strlen($prefix));
            if ($relative !== '') {
                $capabilities[] = $relative;
            }
        }
        sort($capabilities);

        return $capabilities;
    }

    private function monorepoBuilderViolations(array $config): array
    {
        $violations = [];
        foreach ((array) $config['repos'] as $repo) {
            $result = $this->runner->run(['vendor/bin/monorepo-builder', 'validate'], $this->repoPath((string) $repo));
            if (!$result->succeeded()) {
                $violations[] = sprintf('monorepo-builder validate failed in %s (exit %d): %s', (string) $repo, $result->exitCode, $this->tail($result->output));
            }
        }

        return $violations;
    }

    private function archiveViolations(array $config): array
    {
        if (!is_dir($this->workDirectory) && !@mkdir($this->workDirectory, 0777, true) && !is_dir($this->workDirectory)) {
            return [sprintf('cannot create archive work directory %s', $this->workDirectory)];
        }

        $violations = [];
        $exempt = (array) ($config['exemptPackages'] ?? []);
        $perPackage = is_array($config['packageRequiredFiles'] ?? null) ? $config['packageRequiredFiles'] : [];
        foreach ((array) $config['repos'] as $repo) {
            $pattern = $this->repoPath((string) $repo) . '/' . trim((string) $config['packagesGlob'], '/') . '/composer.json';
            foreach (glob($pattern) ?: [] as $manifest) {
                $package = basename(dirname($manifest));
                $qualified = $repo . '/' . $package;
                if (in_array($package, $exempt, true) || in_array($qualified, $exempt, true)) {
                    continue;
                }
                $extra = (array) ($perPackage[$qualified] ?? $perPackage[$package] ?? []);
                $requiredFiles = array_values(array_unique([...(array) $config['requiredFiles'], ...$extra]));
                $violations = [...$violations, ...$this->packageArchiveViolations((string) $repo, $package, dirname($manifest), $requiredFiles)];
            }
        }

        return $violations;
    }

    private function packageArchiveViolations(string $repo, string $package, string $directory, array $requiredFiles): array
    {
        $name = $repo . '-' . $package;
        $result = $this->runner->run([
            'composer', 'archive', '--format=zip', '--dir', $this->workDirectory, '--file', $name, '--working-dir', $directory,
        ], $directory);
        if (!$result->succeeded()) {
            return [sprintf('composer archive failed for %s/%s (exit %d): %s', $repo, $package, $result->exitCode, $this->tail($result->output))];
        }

        $entries = array_map(static fn (string $entry): string => ltrim($entry, './'), $this->archives->entries($this->workDirectory . '/' . $name . '.zip'));
        if ($entries === []) {
            return [sprintf('archive of %s/%s is empty or unreadable', $repo, $package)];
        }

        $violations = [];
        foreach ($requiredFiles as $file) {
            if (!in_array((string) $file, $entries, true)) {
                $violations[] = sprintf('archive of %s/%s is missing %s', $repo, $package, (string) $file);
            }
        }

        return $violations;
    }

    private function waiverViolations(array $config): array
    {
        $path = $this->repoPath('framework') . '/' . ltrim((string) ($config['exceptionsPath'] ?? ''), '/');
        if (!is_file($path)) {
            return [];
        }

        try {
            $data = json_decode((string) file_get_contents($path), true, 512, JSON_THROW_ON_ERROR);
        } catch (Throwable $e) {
            return [sprintf('audit exceptions %s are unreadable JSON: %s', $path, $e->getMessage())];
        }
        if (!is_array($data)) {
            return [sprintf('audit exceptions %s must decode to a JSON object', $path)];
        }

        $today = $this->clock->now()->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d');
        $violations = [];
        foreach (['composer', 'pnpm'] as $section) {
            foreach ((array) ($data[$section] ?? []) as $index => $entry) {
                $label = sprintf('%s waiver %s (%s)', $section, is_array($entry) ? (string) ($entry['advisory'] ?? '#' . $index) : '#' . $index, is_array($entry) ? (string) ($entry['package'] ?? 'unknown') : 'unknown');
                $expiresAt = is_array($entry) ? ($entry['expiresAt'] ?? null) : null;
                $parsed = is_string($expiresAt) ? DateTimeImmutable::createFromFormat('!Y-m-d', $expiresAt, new DateTimeZone('UTC')) : false;
                if ($parsed === false || $parsed->format('Y-m-d') !== $expiresAt) {
                    $violations[] = sprintf('%s has an invalid expiresAt (expected YYYY-MM-DD)', $label);
                } elseif ($expiresAt <= $today) {
                    $violations[] = sprintf('%s expired on %s (today UTC is %s)', $label, $expiresAt, $today);
                }
            }
        }

        return $violations;
    }

    private function auditViolations(array $config): array
    {
        $violations = [];
        foreach ((array) ($config['commands'] ?? []) as $command) {
            $argv = array_map('strval', (array) ($command['argv'] ?? []));
            $repo = (string) ($command['repo'] ?? 'framework');
            $result = $this->runner->run($argv, $this->repoPath($repo));
            if (!$result->succeeded()) {
                $violations[] = sprintf('%s failed in %s (exit %d): %s', implode(' ', $argv), $repo, $result->exitCode, $this->tail($result->output));
            }
        }

        return $violations;
    }

    private function provenanceViolations(array $config): array
    {
        $repo = (string) $config['repo'];
        $repoPath = $this->repoPath($repo);
        $violations = [];

        $packagePath = $repoPath . '/' . trim((string) $config['package'], '/') . '/package.json';
        $package = is_file($packagePath) ? json_decode((string) file_get_contents($packagePath), true) : null;
        if (!is_array($package)) {
            $violations[] = sprintf('npm package manifest %s is missing or unreadable', $packagePath);
        } else {
            if (($package['private'] ?? false) === true) {
                $violations[] = sprintf('npm package %s is private and cannot be published with provenance', (string) ($package['name'] ?? $packagePath));
            }
            $repository = $package['repository'] ?? null;
            $url = is_array($repository) ? ($repository['url'] ?? null) : $repository;
            if (!self::filled($url)) {
                $violations[] = sprintf('npm package %s has no repository url, which provenance requires', (string) ($package['name'] ?? $packagePath));
            }
        }

        $workflowPath = $repoPath . '/' . ltrim((string) ($config['workflow'] ?? ''), '/');
        $workflow = is_file($workflowPath) ? (string) file_get_contents($workflowPath) : null;
        if ($workflow === null) {
            $violations[] = sprintf('release workflow %s does not exist', $workflowPath);
        } else {
            foreach ((array) ($config['workflowMustContain'] ?? []) as $needle) {
                if (!str_contains($workflow, (string) $needle)) {
                    $violations[] = sprintf('release workflow %s does not contain "%s" required for npm provenance', $workflowPath, (string) $needle);
                }
            }
        }

        $dryRun = $config['dryRun'] ?? null;
        if (is_array($dryRun) && $dryRun !== []) {
            $argv = array_map('strval', $dryRun);
            $result = $this->runner->run($argv, $repoPath . '/' . trim((string) $config['package'], '/'));
            if (!$result->succeeded()) {
                $violations[] = sprintf('%s failed (exit %d): %s', implode(' ', $argv), $result->exitCode, $this->tail($result->output));
            }
        }

        return $violations;
    }

    private function isStepCompleted(array $step): bool
    {
        $id = (string) $step['id'];
        if (isset($this->stepCompletion[$id])) {
            return $this->stepCompletion[$id];
        }

        $repo = (string) $step['repo'];
        $completion = (array) $step['completion'];
        if ($completion['type'] === 'git-tag') {
            $tag = (string) $completion['tag'];
            $done = $this->git($repo, ['rev-parse', '-q', '--verify', 'refs/tags/' . $tag])->succeeded()
                || $this->git($repo, ['ls-remote', '--exit-code', '--tags', 'origin', 'refs/tags/' . $tag])->succeeded();
        } else {
            $done = $this->git($repo, ['merge-base', '--is-ancestor', (string) $completion['branch'], (string) $completion['into']])->succeeded();
        }

        return $this->stepCompletion[$id] = $done;
    }

    private function requirementViolations(array $step): array
    {
        $violations = [];
        foreach ((array) ($step['requires'] ?? []) as $requirement) {
            switch ($requirement['type']) {
                case 'npm-package':
                    $spec = sprintf('%s@%s', (string) $requirement['name'], (string) $requirement['version']);
                    $result = $this->runner->run(['npm', 'view', $spec, 'version'], $this->root);
                    if (!$result->succeeded() || trim($result->output) !== (string) $requirement['version']) {
                        $violations[] = sprintf('step "%s" requires %s to be published on npm first', (string) $step['id'], $spec);
                    }
                    break;
                case 'file-contains':
                case 'file-lacks':
                    $violations = [...$violations, ...$this->fileRequirementViolations($step, $requirement)];
                    break;
            }
        }

        return $violations;
    }

    private function fileRequirementViolations(array $step, array $requirement): array
    {
        $violations = [];
        $needle = (string) $requirement['needle'];
        $mustContain = $requirement['type'] === 'file-contains';
        foreach ((array) $requirement['paths'] as $relative) {
            $path = $this->repoPath((string) $requirement['repo']) . '/' . ltrim((string) $relative, '/');
            $content = is_file($path) ? (string) file_get_contents($path) : null;
            if ($content === null) {
                $violations[] = sprintf('step "%s" requires %s, which does not exist', (string) $step['id'], $path);
            } elseif (str_contains($content, $needle) !== $mustContain) {
                $violations[] = sprintf('step "%s" requires %s to %s "%s"', (string) $step['id'], $path, $mustContain ? 'contain' : 'not contain', $needle);
            }
        }

        return $violations;
    }

    private function sequenceStatus(): array
    {
        $status = [];
        foreach ($this->manifest['releaseSequence'] as $entry) {
            $status[] = [
                'id' => (string) $entry['id'],
                'repo' => (string) $entry['repo'],
                'command' => (string) $entry['command'],
                'completed' => $this->isStepCompleted($entry),
            ];
        }

        return $status;
    }

    private function planNotes(): array
    {
        $notes = [];
        foreach ($this->manifest['releaseSequence'] as $index => $entry) {
            $notes[] = sprintf('%d. %s: %s', $index + 1, (string) $entry['id'], (string) $entry['command']);
        }

        return $notes;
    }

    private function tail(string $output): string
    {
        $lines = array_values(array_filter(array_map('trim', explode("\n", $output)), static fn (string $line): bool => $line !== ''));
        $tail = implode(' | ', array_slice($lines, -2));

        return $tail === '' ? 'no output' : mb_substr($tail, 0, 240);
    }
}
