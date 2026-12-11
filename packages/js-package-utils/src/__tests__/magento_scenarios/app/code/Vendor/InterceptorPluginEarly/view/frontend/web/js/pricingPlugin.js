export function beforeFormat(subject, value) {
    return [`${value}|before:early`];
}

export async function aroundFormat(subject, proceed, value) {
    return `early(${await proceed(value)})`;
}

export function afterFormat(subject, result) {
    return `${result}|after:early`;
}

export function afterDefault(subject, result) {
    return `${result}|after:early`;
}
