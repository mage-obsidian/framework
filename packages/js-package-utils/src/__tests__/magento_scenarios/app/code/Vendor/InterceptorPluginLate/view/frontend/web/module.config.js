export default {
    interceptors: {
        "Vendor_InterceptorPluginLate::pricing": {
            target: "Vendor_InterceptorTarget::js/pricing.js",
            interceptor: "Vendor_InterceptorPluginLate::js/pricingPlugin.js",
            sortOrder: 20,
        },
        "Vendor_InterceptorPluginLate::disabled": {
            target: "Vendor_InterceptorTarget::js/pricing.js",
            interceptor: "Vendor_InterceptorPluginLate::js/disabledPlugin.js",
            sortOrder: 1,
            active: false,
        },
    },
};
