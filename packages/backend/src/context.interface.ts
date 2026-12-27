export interface ContextWindowDimensions {
  windowHeight: number;
  windowWidth: number;
}

export interface SessionContext {
  limits: {
    maxProfiles: number | null;
  };
  profileNamespace: string;
}

export type SessionContextResolver = (request: unknown) => SessionContext;

export type ProfileActivityLogger = (options: Record<string, unknown>) => Promise<void>;

export interface ExtendedPluginOptions {
  logProfileActivity?: ProfileActivityLogger;
  resolveSessionContext?: SessionContextResolver;
}
