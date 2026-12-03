export interface ProviderPools {
    aiBaseProviders: string[];
    backupProviders: string[];
    normalProviders: string[];
    aiFallbackProviders: string[];
    normalFallbackProviders: string[];
}

export function splitProviderPools(providers: string[]): ProviderPools {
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
