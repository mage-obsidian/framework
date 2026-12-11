export default {
    interceptors: {
        "Vendor_InterceptorPluginEarly::pricing": {
            target: "Vendor_InterceptorTarget::js/pricing.js",
            interceptor: "Vendor_InterceptorPluginEarly::js/pricingPlugin.js",
            sortOrder: 10,
        },
    },
};
