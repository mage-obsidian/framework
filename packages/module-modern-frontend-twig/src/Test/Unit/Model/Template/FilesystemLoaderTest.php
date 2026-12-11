<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendTwig\Test\Unit\Model\Template;

use Magento\Framework\App\ObjectManager;
use Magento\Framework\Component\ComponentRegistrar;
use Magento\Framework\Component\ComponentRegistrarInterface;
use Magento\Framework\ObjectManagerInterface;
use Magento\Framework\View\FileSystem as ViewFileSystem;
use MageObsidian\ModernFrontendTwig\Model\Template\FilesystemLoader;
use MageObsidian\ModernFrontendTwig\Model\Template\TemplateHierarchy;
use MageObsidian\ModernFrontendTwig\Model\Template\TemplateNamespaces;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use ReflectionProperty;
use Twig\Error\LoaderError;

/**
 * The loader is where the three ways of naming a template meet: an absolute path
 * (what Magento hands the engine), a module reference resolved through the theme
 * fallback, and the two namespaced forms. Each has to reach the right file, and
 * a name that reaches none has to say why.
 */
class FilesystemLoaderTest extends TestCase
{
    private string $root;

    private string $file;

    protected function setUp(): void
    {
        $this->root = sys_get_temp_dir() . '/mage-obsidian-loader-' . uniqid('', true);
        $this->file = $this->write('modules/Acme_Demo/view/frontend/templates/x.twig', '<p>{{ label }}</p>');
    }

    protected function tearDown(): void
    {
        $this->removeTree($this->root);
    }

    private function write(string $relative, string $contents): string
    {
        $path = $this->root . '/' . $relative;
        @mkdir(dirname($path), 0o777, true);
        file_put_contents($path, $contents);

        return $path;
    }

    private function removeTree(string $directory): void
    {
        foreach (scandir($directory) ?: [] as $entry) {
            if ($entry === '.' || $entry === '..') {
                continue;
            }
            $path = $directory . '/' . $entry;
            is_dir($path) && !is_link($path) ? $this->removeTree($path) : @unlink($path);
        }
        @rmdir($directory);
    }

    private function registrar(): ComponentRegistrarInterface
    {
        $registrar = $this->createMock(ComponentRegistrarInterface::class);
        $registrar->method('getPaths')->willReturnCallback(
            fn(string $type): array => match ($type) {
                ComponentRegistrar::MODULE => ['Acme_Demo' => $this->root . '/modules/Acme_Demo'],
                ComponentRegistrar::THEME => ['frontend/Acme/child' => $this->root . '/themes/frontend/Acme/child/'],
                default => [],
            }
        );

        return $registrar;
    }

    private function loader(
        ?ViewFileSystem $viewFileSystem = null,
        ?TemplateNamespaces $namespaces = null,
        ?TemplateHierarchy $hierarchy = null
    ): FilesystemLoader {
        return new FilesystemLoader(
            $viewFileSystem ?? $this->createMock(ViewFileSystem::class),
            $namespaces ?? $this->createMock(TemplateNamespaces::class),
            $hierarchy ?? $this->passthroughHierarchy(),
            $this->registrar()
        );
    }

    private function passthroughHierarchy(): TemplateHierarchy
    {
        $hierarchy = $this->createMock(TemplateHierarchy::class);
        $hierarchy->method('rewrite')->willReturnCallback(static fn(string $code): string => $code);

        return $hierarchy;
    }

    private function resolvingTo(string $expectedName): ViewFileSystem
    {
        $viewFileSystem = $this->createMock(ViewFileSystem::class);
        $viewFileSystem->method('getTemplateFileName')
            ->willReturnCallback(fn(string $name): string|bool => $name === $expectedName ? $this->file : false);

        return $viewFileSystem;
    }

    private function expandingAlias(string $alias, string $expanded): TemplateNamespaces
    {
        $namespaces = $this->createMock(TemplateNamespaces::class);
        $namespaces->method('expand')
            ->willReturnCallback(static fn(string $name): ?string => $name === $alias ? $expanded : null);

        return $namespaces;
    }

    public function testAnAbsolutePathIsReadDirectly(): void
    {
        $source = $this->loader()->getSourceContext($this->file);

        $this->assertSame('<p>{{ label }}</p>', $source->getCode());
        $this->assertSame($this->file, $source->getPath());
    }

    public function testAModuleReferenceGoesThroughTheThemeFallback(): void
    {
        $loader = $this->loader($this->resolvingTo('Acme_Demo::html/x.twig'));

        $this->assertSame($this->file, $loader->getCacheKey('Acme_Demo::html/x.twig'));
    }

    public function testAnAliasIsExpandedBeforeTheFallback(): void
    {
        $loader = $this->loader(
            $this->resolvingTo('Acme_Demo::html/x.twig'),
            $this->expandingAlias('@demo/html/x.twig', 'Acme_Demo::html/x.twig')
        );

        $this->assertSame($this->file, $loader->getCacheKey('@demo/html/x.twig'));
    }

    public function testAnUnknownAliasIsReportedWithSuggestions(): void
    {
        $namespaces = $this->createMock(TemplateNamespaces::class);
        $namespaces->method('expand')->willReturn(null);
        $namespaces->method('suggest')->willReturn(['@demo']);

        $this->expectException(LoaderError::class);
        $this->expectExceptionMessage('Did you mean @demo?');

        $this->loader(null, $namespaces)->getCacheKey('@dmo/html/x.twig');
    }

    public function testALevelledNameBypassesTheFallback(): void
    {
        $viewFileSystem = $this->createMock(ViewFileSystem::class);
        $viewFileSystem->expects($this->never())->method('getTemplateFileName');

        $hierarchy = $this->createMock(TemplateHierarchy::class);
        $hierarchy->method('isLevelled')->willReturn(true);
        $hierarchy->method('resolveLevelled')->willReturn($this->file);

        $this->assertSame(
            $this->file,
            $this->loader($viewFileSystem, null, $hierarchy)->getCacheKey('@from:module:Acme_Demo::html/x.twig')
        );
    }

    public function testALevelledNameWithNoCopyAboveIsReported(): void
    {
        $hierarchy = $this->createMock(TemplateHierarchy::class);
        $hierarchy->method('isLevelled')->willReturn(true);
        $hierarchy->method('resolveLevelled')->willReturn(null);
        $hierarchy->method('templateOf')->willReturn('Acme_Demo::html/x.twig');

        $this->expectException(LoaderError::class);
        $this->expectExceptionMessage('Acme_Demo::html/x.twig');

        $this->loader(null, null, $hierarchy)->getCacheKey('@from:module:Acme_Demo::html/x.twig');
    }

    public function testTheSourceIsHandedToTheHierarchyForRewriting(): void
    {
        $hierarchy = $this->createMock(TemplateHierarchy::class);
        $hierarchy->expects($this->once())
            ->method('rewrite')
            ->with('<p>{{ label }}</p>', $this->file)
            ->willReturn('rewritten');

        $this->assertSame('rewritten', $this->loader(null, null, $hierarchy)->getSourceContext($this->file)->getCode());
    }

    public function testAnUnresolvableNameIsReported(): void
    {
        $this->expectException(LoaderError::class);
        $this->expectExceptionMessage('could not be resolved through the theme fallback');

        $this->loader()->getCacheKey('Acme_Demo::missing.twig');
    }

    public function testExistsAnswersFalseInsteadOfThrowing(): void
    {
        $this->assertFalse($this->loader()->exists('Acme_Demo::missing.twig'));
        $this->assertTrue($this->loader()->exists($this->file));
    }

    public function testFreshnessComparesTheResolvedFile(): void
    {
        $loader = $this->loader();

        $this->assertTrue($loader->isFresh($this->file, time() + 10));
        $this->assertFalse($loader->isFresh($this->file, filemtime($this->file) - 10));
    }

    public function testAnAbsolutePathInsideAThemeIsReadDirectly(): void
    {
        $file = $this->write('themes/frontend/Acme/child/Acme_Demo/templates/x.twig', 'theme');

        $this->assertSame('theme', $this->loader()->getSourceContext($file)->getCode());
    }

    public function testAnAbsolutePathOutsideEveryModuleAndThemeIsRejected(): void
    {
        $outside = $this->write('outside/secret.twig', 'secret');

        $this->assertFalse($this->loader()->exists($outside));

        $this->expectException(LoaderError::class);
        $this->expectExceptionMessage('not a file inside a registered module or theme');

        $this->loader()->getSourceContext($outside);
    }

    public function testAnAbsolutePathThatClimbsOutOfAModuleIsRejected(): void
    {
        $this->write('outside/secret.twig', 'secret');

        $this->expectException(LoaderError::class);

        $this->loader()->getSourceContext($this->root . '/modules/Acme_Demo/../../outside/secret.twig');
    }

    public function testAnAbsolutePathThatClimbsBackIntoAModuleIsReadFromItsRealLocation(): void
    {
        $climbing = $this->root . '/modules/Acme_Demo/view/../view/frontend/templates/x.twig';

        $this->assertSame($this->file, $this->loader()->getCacheKey($climbing));
    }

    public function testASymlinkInsideAModuleThatPointsOutsideIsRejected(): void
    {
        $outside = $this->write('outside/secret.twig', 'secret');
        $link = $this->root . '/modules/Acme_Demo/view/frontend/templates/link.twig';
        symlink($outside, $link);

        $this->assertFalse($this->loader()->exists($link));
    }

    public function testARelativePathIsNotReadFromTheWorkingDirectory(): void
    {
        $workingDirectory = (string)getcwd();
        chdir(dirname($this->file));

        try {
            $this->assertFalse($this->loader()->exists(basename($this->file)));
        } finally {
            chdir($workingDirectory);
        }
    }

    public static function climbingNames(): array
    {
        return [
            'module reference' => ['Acme_Demo::../../../../app/etc/env.php'],
            'nested module reference' => ['Acme_Demo::html/../../x.twig'],
            'alias' => ['@demo/../x.twig'],
            'levelled name' => ['@from:module:Acme_Demo::../x.twig'],
            'backslash' => ['Acme_Demo::html\\..\\x.twig'],
        ];
    }

    #[DataProvider('climbingNames')]
    public function testANameThatClimbsWithDotDotIsRejectedBeforeAnyLookup(string $name): void
    {
        $viewFileSystem = $this->createMock(ViewFileSystem::class);
        $viewFileSystem->expects($this->never())->method('getTemplateFileName');

        $namespaces = $this->createMock(TemplateNamespaces::class);
        $namespaces->expects($this->never())->method('expand');

        $hierarchy = $this->passthroughHierarchy();
        $hierarchy->expects($this->never())->method('resolveLevelled');

        $this->expectException(LoaderError::class);
        $this->expectExceptionMessage('may not climb out of its directory');

        $this->loader($viewFileSystem, $namespaces, $hierarchy)->getCacheKey($name);
    }

    public function testADotDotInsideAFileNameIsNotMistakenForClimbing(): void
    {
        $loader = $this->loader($this->resolvingTo('Acme_Demo::html/x..y.twig'));

        $this->assertSame($this->file, $loader->getCacheKey('Acme_Demo::html/x..y.twig'));
    }

    public function testFallsBackToTheObjectManagerForTheComponentRegistrar(): void
    {
        $objectManager = $this->createMock(ObjectManagerInterface::class);
        $objectManager->expects($this->once())
            ->method('get')
            ->with(ComponentRegistrarInterface::class)
            ->willReturn($this->registrar());

        $instance = new ReflectionProperty(ObjectManager::class, '_instance');
        $previous = $instance->getValue();
        ObjectManager::setInstance($objectManager);

        try {
            $loader = new FilesystemLoader(
                $this->createMock(ViewFileSystem::class),
                $this->createMock(TemplateNamespaces::class),
                $this->passthroughHierarchy()
            );

            $this->assertSame('<p>{{ label }}</p>', $loader->getSourceContext($this->file)->getCode());
        } finally {
            $instance->setValue(null, $previous);
        }
    }
}
