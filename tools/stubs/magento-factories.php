<?php

declare(strict_types=1);

namespace Magento\Cms\Model\ResourceModel\Block {
    if (!class_exists(CollectionFactory::class, false)) {
        class CollectionFactory
        {
            public function create(array $data = []): Collection
            {
                throw new \LogicException('Stub factory');
            }
        }
    }
}

namespace Magento\Cms\Model\ResourceModel\Page {
    if (!class_exists(CollectionFactory::class, false)) {
        class CollectionFactory
        {
            public function create(array $data = []): Collection
            {
                throw new \LogicException('Stub factory');
            }
        }
    }
}

namespace Magento\Csp\Model\Mode\Data {
    if (!class_exists(ModeConfiguredFactory::class, false)) {
        class ModeConfiguredFactory
        {
            public function create(array $data = []): ModeConfigured
            {
                throw new \LogicException('Stub factory');
            }
        }
    }
}

namespace Magento\Deploy\Model {
    if (!class_exists(ModeFactory::class, false)) {
        class ModeFactory
        {
            public function create(array $data = []): Mode
            {
                throw new \LogicException('Stub factory');
            }
        }
    }
}

namespace Magento\Framework\Config {
    if (!class_exists(ThemeFactory::class, false)) {
        class ThemeFactory
        {
            public function create(array $data = []): Theme
            {
                throw new \LogicException('Stub factory');
            }
        }
    }
}

namespace Magento\Framework\HTTP\Client {
    if (!class_exists(CurlFactory::class, false)) {
        class CurlFactory
        {
            public function create(array $data = []): Curl
            {
                throw new \LogicException('Stub factory');
            }
        }
    }
}
