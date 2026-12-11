export function beforeFormat(subject, value) {
    return [`${value}|before:late`];
}

export async function aroundFormat(subject, proceed, value) {
    return `late(${await proceed(value)})`;
}

export function afterFormat(subject, result) {
    return `${result}|after:late`;
}

export function afterDefault(subject, result) {
    return `${result}|after:late`;
}
