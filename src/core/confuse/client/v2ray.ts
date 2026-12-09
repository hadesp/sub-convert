import type { V2RayType } from '../../../types/V2Ray';
import { tryBase64Encode } from 'cloudflare-tools';

export class V2RayClient {
    public getConfig(vps: readonly string[]): V2RayType {
        return tryBase64Encode(vps.join('\n'));
    }
}
