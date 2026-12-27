declare module "jsonwebtoken" {
  interface JwtPayload {
    [key: string]: unknown;
  }

  interface VerifyOptions {
    algorithms?: string[];
  }

  function verify(token: string, secretOrPublicKey: string, options?: VerifyOptions): string | JwtPayload;

  const jwt: {
    verify: typeof verify;
  };

  export default jwt;
  export { JwtPayload, VerifyOptions, verify };
}
