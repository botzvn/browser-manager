declare module "express" {
  interface Request {
    [key: string]: unknown;
    originalUrl: string;
  }

  interface Response {
    json(body: unknown): Response;
    sendFile(path: string): void;
    setHeader(name: string, value: string): void;
    status(code: number): Response;
  }

  type NextFunction = (error?: unknown) => void;
  type RequestHandler = (request: Request, response: Response, next: NextFunction) => unknown;

  interface Router {
    delete(path: string, handler: (...args: never[]) => unknown): Router;
    get(path: string, handler: (...args: never[]) => unknown): Router;
    patch(path: string, handler: (...args: never[]) => unknown): Router;
    post(path: string, handler: (...args: never[]) => unknown): Router;
    put(path: string, handler: (...args: never[]) => unknown): Router;
    use(...args: unknown[]): Router;
  }

  interface Express extends Router {
    (request: Request, response: Response, next?: NextFunction): unknown;
  }

  interface ExpressFactory {
    (): Express;
    json(options?: { limit?: string }): RequestHandler;
    Router(): Router;
    static(root: string): RequestHandler;
  }

  function Router(): Router;

  const express: ExpressFactory;

  export { express as default, Express, NextFunction, Request, RequestHandler, Response, Router };
}
