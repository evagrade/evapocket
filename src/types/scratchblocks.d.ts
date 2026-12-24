declare module 'scratchblocks' {
  interface ScratchblocksParseOptions {
    languages?: string[];
  }
  interface ScratchblocksRenderOptions {
    style?: 'scratch2' | 'scratch3' | 'scratch3-high-contrast';
    scale?: number;
  }
  interface ScratchblocksApi {
    parse(code: string, options?: ScratchblocksParseOptions): unknown;
    render(doc: unknown, options?: ScratchblocksRenderOptions): SVGSVGElement;
    loadLanguages(locales: Record<string, unknown>): void;
  }
  const scratchblocks: ScratchblocksApi;
  export default scratchblocks;
}

declare module 'scratchblocks/locales/*.json' {
  const locale: Record<string, unknown>;
  export default locale;
}
