export function encryptSession(value: string, key: string, binding: string): Promise<string>;
export function decryptSession(value: string, key: string, binding: string): Promise<string>;