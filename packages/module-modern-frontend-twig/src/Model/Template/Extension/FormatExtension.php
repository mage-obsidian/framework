<?php
/**
 * This file is part of the MageObsidian - ModernFrontend project.
 *
 * SPDX-FileCopyrightText: 2024 Jeanmarcos Juarez
 * SPDX-License-Identifier: MIT
 */
declare(strict_types=1);

namespace MageObsidian\ModernFrontendTwig\Model\Template\Extension;

use DateTime;
use DateTimeInterface;
use DateTimeZone;
use IntlDateFormatter;
use Magento\Framework\App\Config\ScopeConfigInterface;
use Magento\Framework\Filter\StripTags;
use Magento\Framework\Locale\LocaleFormatter;
use Magento\Framework\Stdlib\DateTime\TimezoneInterface;
use Magento\Framework\UrlInterface;
use Magento\Store\Model\ScopeInterface;
use Magento\Store\Model\StoreManagerInterface;
use Throwable;
use Twig\Extension\AbstractExtension;
use Twig\TwigFilter;
use Twig\TwigFunction;

/**
 * Framework-level formatting helpers for Twig, backed by Magento services (not by
 * the rendering block, unlike the bridge helpers). Commerce-specific formatting
 * (price/currency) lives in a separate extension in the storefront module.
 *
 * All output is plain text, so NONE of these are flagged safe — Twig's HTML
 * auto-escaping applies. Each helper tolerates null/empty input and returns an
 * empty string instead of throwing.
 */
class FormatExtension extends AbstractExtension
{
    private const DATE_FORMATS = [
        'short' => IntlDateFormatter::SHORT,
        'medium' => IntlDateFormatter::MEDIUM,
        'long' => IntlDateFormatter::LONG,
        'full' => IntlDateFormatter::FULL,
    ];

    /**
     * @param LocaleFormatter $localeFormatter
     * @param TimezoneInterface $timezone
     * @param StripTags $stripTags
     * @param ScopeConfigInterface $scopeConfig
     * @param UrlInterface $url
     * @param StoreManagerInterface $storeManager
     */
    public function __construct(
        private readonly LocaleFormatter $localeFormatter,
        private readonly TimezoneInterface $timezone,
        private readonly StripTags $stripTags,
        private readonly ScopeConfigInterface $scopeConfig,
        private readonly UrlInterface $url,
        private readonly StoreManagerInterface $storeManager
    ) {
    }

    /**
     * @inheritDoc
     */
    public function getFilters(): array
    {
        return [
            new TwigFilter('number', fn(mixed $value): string => $this->formatNumber($value)),
            new TwigFilter(
                'date_format',
                fn(mixed $value, string $format = 'medium', string $part = 'date'): string
                    => $this->formatDate($value, $format, $part)
            ),
            new TwigFilter(
                'stored_date',
                fn(mixed $value, string $format = 'medium', string $part = 'date'): string
                    => $this->storedDate($value, $format, $part)
            ),
            new TwigFilter(
                'strip_tags',
                fn(mixed $value): string => $value === null ? '' : $this->stripTags->filter((string)$value)
            ),
        ];
    }

    /**
     * @inheritDoc
     */
    public function getFunctions(): array
    {
        return [
            new TwigFunction(
                'config',
                fn(string $path, ?string $scope = null): string
                    => (string)$this->scopeConfig->getValue($path, $scope ?? ScopeInterface::SCOPE_STORE)
            ),
            new TwigFunction('url', fn(string $route, array $params = []): string => $this->url->getUrl($route, $params)),
            new TwigFunction('media_url', fn(string $path): string => $this->mediaUrl($path)),
        ];
    }

    private function formatNumber(mixed $value): string
    {
        if ($value === null || $value === '') {
            return '';
        }

        if (!is_numeric($value)) {
            return (string)$value;
        }

        return $this->localeFormatter->formatNumber($value + 0);
    }

    public function storedDate(mixed $value, string $format = 'medium', string $part = 'date'): string
    {
        if ($value === null || $value === '') {
            return '';
        }

        if ($value instanceof DateTimeInterface) {
            $utc = DateTime::createFromInterface($value)->setTimezone(new DateTimeZone('UTC'));
        } elseif (is_string($value)) {
            $raw = trim($value);
            if ($raw === '' || str_starts_with($raw, '0000-00-00')) {
                return '';
            }
            $utc = $this->parseUtcTimestamp($raw);
            if ($utc === null) {
                return '';
            }
        } else {
            return '';
        }

        return $this->formatLocalizedDate($this->timezone->date($utc), $format, $part);
    }

    private function formatDate(mixed $value, string $format, string $part): string
    {
        if ($value === null || $value === '') {
            return '';
        }

        if ($value instanceof DateTimeInterface) {
            return $this->formatLocalizedDate($this->timezone->date(DateTime::createFromInterface($value)), $format, $part);
        }

        if (is_string($value)) {
            $raw = trim($value);
            if ($raw === '' || str_starts_with($raw, '0000-00-00')) {
                return '';
            }
            if (preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/', $raw) === 1) {
                return $this->storedDate($raw, $format, $part);
            }
            if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $raw) === 1) {
                $parsed = $this->parseExactDate('!Y-m-d', 'Y-m-d', $raw);
                if ($parsed === null) {
                    return '';
                }

                return $this->formatLocalizedDate($this->timezone->date($parsed), $format, $part);
            }
        }

        try {
            $date = $this->timezone->date($value);
        } catch (Throwable) {
            return '';
        }

        return $this->formatLocalizedDate($date, $format, $part);
    }

    private function parseUtcTimestamp(string $raw): ?DateTime
    {
        if (preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/', $raw) !== 1) {
            return null;
        }

        return $this->parseExactDate('!Y-m-d H:i:s', 'Y-m-d H:i:s', $raw);
    }

    private function parseExactDate(string $createFormat, string $roundTripFormat, string $raw): ?DateTime
    {
        $parsed = DateTime::createFromFormat($createFormat, $raw, new DateTimeZone('UTC'));
        $errors = DateTime::getLastErrors();
        if (
            $parsed === false
            || ($errors !== false && ($errors['warning_count'] > 0 || $errors['error_count'] > 0))
            || $parsed->format($roundTripFormat) !== $raw
        ) {
            return null;
        }

        return $parsed;
    }

    private function formatLocalizedDate(DateTimeInterface $date, string $format, string $part): string
    {
        $style = self::DATE_FORMATS[$format] ?? IntlDateFormatter::MEDIUM;

        return match ($part) {
            'time' => $this->timezone->formatDateTime($date, IntlDateFormatter::NONE, $style),
            'datetime' => $this->timezone->formatDateTime($date, $style, $style),
            default => $this->timezone->formatDateTime($date, $style, IntlDateFormatter::NONE),
        };
    }

    private function mediaUrl(string $path): string
    {
        $base = $this->storeManager->getStore()->getBaseUrl(UrlInterface::URL_TYPE_MEDIA);

        return rtrim($base, '/') . '/' . ltrim($path, '/');
    }
}
