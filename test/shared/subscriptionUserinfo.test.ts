import { describe, expect, it } from 'vitest';
import { userinfoFromNodeNames } from '../../src/shared/subscriptionUserinfo';

describe('subscription information nodes', () => {
    it('converts remaining quota to used bytes, including different units and zero remaining', () => {
        expect(userinfoFromNodeNames(['剩余流量：512 MiB / 1 GiB'])).toBe('upload=0; download=536870912; total=1073741824');
        expect(userinfoFromNodeNames(['剩余流量: 0 / 1 GB'])).toBe('upload=0; download=1073741824; total=1073741824');
        expect(userinfoFromNodeNames(['剩餘流量: 100 字節 / 200 字節'])).toBe('upload=0; download=100; total=200');
    });

    it('uses UTC+8 for timezone-less Chinese dates and respects explicit timezones', () => {
        expect(userinfoFromNodeNames(['到期时间: 2027-01-07 01:49'])).toBe('expire=1799257740');
        expect(userinfoFromNodeNames(['到期时间: 2027-01-06T17:49:00Z'])).toBe('expire=1799257740');
        expect(userinfoFromNodeNames(['到期时间: 2027-01-06 12:49:00-05:00'])).toBe('expire=1799257740');
    });

    it('does not infer unavailable values or accept inconsistent quota and impossible dates', () => {
        for (const name of ['日本 01', '美国-US-1-流量倍率:1', '剩余流量: 20 GB', '剩余流量: 2 GB / 1 GB',
            '剩余流量: 9999999999 GB / 99999999999 GB', '到期时间: 2027-02-30 10:00', '到期时间: 2027-01-07 25:00']) {
            expect(userinfoFromNodeNames([name])).toBeUndefined();
        }
    });
});
