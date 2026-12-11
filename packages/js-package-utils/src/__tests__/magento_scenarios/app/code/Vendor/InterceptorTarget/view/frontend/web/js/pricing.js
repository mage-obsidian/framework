import { currencySymbol } from "Vendor_InterceptorTarget::js/currency";

export function format(value) {
    return `${currencySymbol}${value}`;
}

export function untouched(value) {
    return `untouched:${value}`;
}

export default function label(text) {
    return `label:${text}`;
}
