import label, { format, untouched } from "Vendor_InterceptorTarget::js/pricing";

export async function run() {
    return {
        format: await format("10"),
        label: await label("sale"),
        untouched: untouched("x"),
    };
}
