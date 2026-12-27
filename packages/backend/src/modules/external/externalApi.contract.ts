type HttpMethod = "DELETE" | "GET" | "POST" | "PUT";

interface ApiField {
  description: string;
  name: string;
  required?: boolean;
  type: string;
}

interface ApiBody {
  contentType: "application/json";
  fields: readonly ApiField[];
}

interface ExternalApiOperation {
  description: string;
  method: HttpMethod;
  path: string;
  pathParams?: readonly ApiField[];
  requestBody?: ApiBody;
  responseExample?: Record<string, unknown>;
  successStatus?: number;
}

const jsonBody = (fields: readonly ApiField[]): ApiBody => ({ contentType: "application/json", fields });

const profileInputFields: ApiField[] = [
  { name: "id", type: "string", description: "Optional ID; defaults to a generated UUID" },
  { name: "name", type: "string", description: "Profile name" },
  { name: "os", type: "string", description: "Emulated operating system" },
  { name: "browser", type: "object", description: "{ type }" },
  { name: "group", type: "object", description: "{ id }" },
  { name: "metadata", type: "object", description: "{ notes, tags }" },
  {
    description: "{ type, host, port, username, password, resetUrl }",
    name: "proxy",
    type: "object",
  },
  { name: "platform", type: "object", description: "{ url, tabs, username, password, twoFactor }" },
  { name: "fingerprint", type: "object", description: "Fingerprint overrides" },
  { name: "cookies", type: "object[]", description: "Cookie list" },
  {
    description: "{ startupArgs, resourceSavingMode, renderingMode, renderingStrategy, memoryMode, runtimeScaleMode, runtimeScale }",
    name: "settings",
    type: "object",
  },
];

const idParam: ApiField[] = [{ name: "id", type: "string", required: true, description: "Profile ID" }];
const proxyIdParam: ApiField[] = [{ name: "id", type: "string", required: true, description: "Proxy ID" }];
const groupIdParam: ApiField[] = [{ name: "id", type: "string", required: true, description: "Group ID" }];

/** Canonical public v1 operation catalog used by OpenAPI and parity tests. */
export const externalApiOperations = [
  { method: "GET", path: "/profiles", description: "List profiles" },
  {
    method: "POST",
    path: "/profiles",
    description: "Create a profile",
    successStatus: 201,
    requestBody: jsonBody(profileInputFields),
  },
  {
    method: "POST",
    path: "/profiles/create-and-start",
    description: "Create and start a profile",
    successStatus: 201,
    requestBody: jsonBody(profileInputFields),
  },
  { method: "GET", path: "/profiles/tags", description: "List profile tags" },
  { method: "GET", path: "/profiles/trash", description: "List profiles in the trash" },
  {
    method: "POST",
    path: "/profiles/status",
    description: "Get status for multiple profiles",
    requestBody: jsonBody([{ name: "ids", type: "string[]", required: true, description: "Profile IDs" }]),
  },
  {
    description: "Get WebGL options",
    method: "GET",
    path: "/profiles/webgl-options",
  },
  {
    description: "Get profile configuration options",
    method: "GET",
    path: "/profiles/config-options",
  },
  {
    description: "Get profile details",
    method: "GET",
    path: "/profiles/:id",
    pathParams: idParam,
  },
  {
    description: "Get profile cookies",
    method: "GET",
    path: "/profiles/:id/cookies",
    pathParams: idParam,
  },
  {
    description: "Set profile cookies",
    method: "PUT",
    path: "/profiles/:id/cookies",
    pathParams: idParam,
    requestBody: jsonBody([{ name: "cookies", type: "object[]", required: true, description: "Cookie list" }]),
  },
  {
    method: "PUT",
    path: "/profiles/:id",
    description: "Update a profile",
    pathParams: idParam,
    requestBody: jsonBody(profileInputFields),
  },
  {
    description: "Move a profile to the trash",
    method: "DELETE",
    path: "/profiles/:id",
    pathParams: idParam,
  },
  {
    description: "Restore a profile",
    method: "POST",
    path: "/profiles/:id/restore",
    pathParams: idParam,
  },
  {
    description: "Permanently delete a profile",
    method: "DELETE",
    path: "/profiles/:id/force",
    pathParams: idParam,
  },
  {
    description: "Clear browser data",
    method: "POST",
    path: "/profiles/:id/clear-data",
    pathParams: idParam,
  },
  {
    description: "Start a profile",
    method: "POST",
    path: "/profiles/:id/start",
    pathParams: idParam,
  },
  { method: "POST", path: "/profiles/:id/stop", description: "Stop a profile", pathParams: idParam },
  {
    description: "Get profile status",
    method: "GET",
    path: "/profiles/:id/status",
    pathParams: idParam,
  },
  {
    description: "Start the remote viewer",
    method: "POST",
    path: "/profiles/:id/view/start",
    pathParams: idParam,
  },
  {
    description: "Stop the remote viewer",
    method: "POST",
    path: "/profiles/:id/view/stop",
    pathParams: idParam,
  },
  {
    description: "Get remote viewer status",
    method: "GET",
    path: "/profiles/:id/view/status",
    pathParams: idParam,
  },
  {
    method: "POST",
    path: "/profiles/:id/transfer-owner",
    description: "Transfer profile ownership",
    pathParams: idParam,
    requestBody: jsonBody([{ name: "newOwnerId", type: "string", required: true, description: "New owner user ID" }]),
  },
  {
    description: "Get CDP connection information",
    method: "GET",
    path: "/profiles/:id/cdp",
    pathParams: idParam,
    responseExample: {
      cdpUrl: "/api/v1/profiles/profile-id/cdp",
      usage: "playwright.chromium.connectOverCDP('https://manager.example/api/v1/profiles/profile-id/cdp')",
      connection: {
        endpoint: "/api/v1/profiles/profile-id/cdp",
        transport: "cdp",
      },
    },
  },
  {
    description: "Get CDP version metadata",
    method: "GET",
    path: "/profiles/:id/cdp/json/version",
    pathParams: idParam,
  },
  {
    description: "List CDP targets",
    method: "GET",
    path: "/profiles/:id/cdp/json",
    pathParams: idParam,
  },
  {
    description: "List CDP targets",
    method: "GET",
    path: "/profiles/:id/cdp/json/list",
    pathParams: idParam,
  },

  { method: "GET", path: "/groups", description: "List groups" },
  {
    method: "POST",
    path: "/groups",
    description: "Create a group",
    successStatus: 201,
    requestBody: jsonBody([
      { name: "name", type: "string", required: true, description: "Group name" },
      { name: "color", type: "string", description: "Group color" },
    ]),
  },
  { method: "PUT", path: "/groups/:id", description: "Update a group", pathParams: groupIdParam },
  { method: "DELETE", path: "/groups/:id", description: "Delete a group", pathParams: groupIdParam },

  { method: "GET", path: "/proxy", description: "List proxies" },
  {
    method: "POST",
    path: "/proxy",
    description: "Import proxies",
    successStatus: 201,
    requestBody: jsonBody([{ name: "proxies", type: "object[]", required: true, description: "Proxy list" }]),
  },
  { method: "PUT", path: "/proxy/:id", description: "Update a proxy", pathParams: proxyIdParam },
  { method: "DELETE", path: "/proxy/:id", description: "Delete a proxy", pathParams: proxyIdParam },
  { method: "POST", path: "/proxy/check", description: "Check proxies" },
] satisfies readonly ExternalApiOperation[];
