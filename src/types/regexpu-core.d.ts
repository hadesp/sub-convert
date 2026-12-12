declare module 'regexpu-core' {
  export default function rewritePattern(
    pattern: string,
    flags: string,
    options: { modifiers: 'transform'; onNewFlags?: (flags: string) => void }
  ): string;
}
