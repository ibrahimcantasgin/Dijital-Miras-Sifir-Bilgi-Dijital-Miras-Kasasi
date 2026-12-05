declare module 'secrets.js-grempe' {
  interface ShareComponents {
    bits: number;
    id: number;
    data: string;
  }
  interface Secrets {
    share(secretHex: string, numShares: number, threshold: number, padLength?: number): string[];
    combine(shares: string[], at?: number): string;
    extractShareComponents(share: string): ShareComponents;
    setRNG(rng: ((bits: number) => string) | string): boolean;
    init(bits?: number, rngType?: string): void;
  }
  const secrets: Secrets;
  export default secrets;
}
