export interface ProviderPools {
    aiBaseProviders: string[];
    backupProviders: string[];
    normalProviders: string[];
    aiFallbackProviders: string[];
    normalFallbackProviders: string[];
}

export function splitProviderPools(providers: string[], slots?: readonly number[]): ProviderPools {
    if (slots?.length === providers.length) {
        const aiBaseProviders = providers.filter((_, index) => slots[index] <= 3);
        const backupProviders = providers.filter((_, index) => slots[index] === 4);
        const normal = providers.filter((_, index) => slots[index] >= 5);
        const normalProviders = normal.length ? normal : backupProviders.length ? backupProviders : aiBaseProviders;
        return {
            aiBaseProviders, backupProviders, normalProviders,
            aiFallbackProviders: [...aiBaseProviders, ...backupProviders],
            normalFallbackProviders: [...new Set([...normalProviders, ...backupProviders])]
        };
    }
    const aiBaseProviders = providers.slice(0, Math.min(providers.length, 3));
    if (providers.length <= 3) {
        return {
            aiBaseProviders, backupProviders: [...providers], normalProviders: [...providers],
            aiFallbackProviders: [...providers], normalFallbackProviders: [...providers]
        };
    }
    const backupProviders = [providers[3]];
    const normalProviders = providers.length === 4 ? [...backupProviders] : providers.slice(4);
    return {
        aiBaseProviders, backupProviders, normalProviders,
        aiFallbackProviders: [...aiBaseProviders, ...backupProviders],
        normalFallbackProviders: providers.length === 4 ? [...backupProviders] : [...normalProviders, ...backupProviders]
    };
}
