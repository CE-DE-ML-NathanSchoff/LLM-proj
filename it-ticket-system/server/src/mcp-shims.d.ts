/**
 * mcp-password-reset does not ship .d.ts for `deliver.js`; keep ambient types here.
 * `rag-kit/retrieve-loader` is typed via tsconfig paths → node_modules/rag-kit/dist/retrieveLoader.
 */
declare module 'mcp-password-reset/delivery' {
  export const ResetPasswordSchema: {
    safeParse: (data: unknown) => {
      success: boolean;
      data?: unknown;
      error?: { message: string };
    };
  };
  export function deliverPasswordReset(input: unknown): Promise<unknown>;
}
