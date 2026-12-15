<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendTwig\Model\Template\Runtime;

use Magento\Framework\Escaper;
use Stringable;
use Twig\Extension\RuntimeExtensionInterface;
use Twig\Markup;
use Twig\Runtime\EscaperRuntime;

final class HtmlEscaperRuntime implements RuntimeExtensionInterface
{
    public function __construct(
        private readonly EscaperRuntime $twigEscaper,
        private readonly Escaper $magentoEscaper
    ) {
    }

    public function escape(
        mixed $string,
        string $strategy = 'html',
        ?string $charset = null,
        bool $autoescape = false
    ): mixed {
        if ($strategy !== 'html') {
            return $this->twigEscaper->escape($string, $strategy, $charset, $autoescape);
        }

        if ($autoescape && $string instanceof Markup) {
            return $string->isSafeFor('html')
                ? (string)$string
                : $this->escape((string)$string, 'html', $charset, false);
        }

        if (!is_string($string)) {
            if ($string instanceof Stringable) {
                if ($autoescape && $this->isSafeObject($string)) {
                    return (string)$string;
                }
                $string = (string)$string;
            } else {
                return $string;
            }
        }

        if ($string === '') {
            return '';
        }

        $configured = $this->twigEscaper->getEscapers()['html'] ?? null;
        if ($configured !== null) {
            return (string)$configured($string, $charset ?? 'UTF-8');
        }

        return (string)$this->magentoEscaper->escapeHtml($string);
    }

    private function isSafeObject(Stringable $object): bool
    {
        $class = $object::class;
        if (!isset($this->twigEscaper->safeClasses[$class])) {
            $this->twigEscaper->safeClasses[$class] = [];
            foreach (class_parents($object) + class_implements($object) as $parent) {
                if (isset($this->twigEscaper->safeClasses[$parent])) {
                    $this->twigEscaper->addSafeClass($class, $this->twigEscaper->safeClasses[$parent]);
                }
            }
        }

        return isset($this->twigEscaper->safeLookup['html'][$class])
            || isset($this->twigEscaper->safeLookup['all'][$class]);
    }
}
