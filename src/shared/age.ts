import { bech32 } from '@scure/base';
import { armor, Encrypter } from 'age-encryption';
import { HTTPException } from 'hono/http-exception';

export function ageRecipient(input: unknown): string {
    try {
        if (typeof input === 'string' && /^age1[a-z0-9]{58}$/.test(input)) {
            const decoded = bech32.decode(input);
            if (decoded.prefix === 'age' && bech32.fromWords(decoded.words).length === 32) return input;
        }
    } catch { /* Return the same message for malformed values. */ }
    throw new HTTPException(400, { message: '请输入有效的 Age x25519 公钥（age1…）。' });
}

export async function armorYaml(yaml: string, recipient: string): Promise<string> {
    const age = new Encrypter();
    age.addRecipient(ageRecipient(recipient));
    return armor.encode(await age.encrypt(yaml));
}
