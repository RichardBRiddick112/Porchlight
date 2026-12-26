export const newId = () => globalThis.crypto.randomUUID().slice(0, 8);
