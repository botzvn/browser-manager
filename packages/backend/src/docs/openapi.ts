import { readFileSync } from "node:fs";

import { config } from "../config.js";
import { externalApiOperations } from "../modules/external/externalApi.contract.js";

interface ApiField {
  description: string;
  name: string;
  required?: boolean;
  type: string;
}

interface DeveloperEndpoint {
  [key: string]: unknown;
  description: string;
  method: string;
  path: string;
  pathParams?: readonly ApiField[];
  queryParams?: readonly ApiField[];
  requestBody?: {
    contentType?: string;
    example?: unknown;
    fields: readonly ApiField[];
  };
  responseExample: unknown;
  successStatus?: number;
}

interface DeveloperDocs {
  [key: string]: unknown;
  basePath: string;
  baseUrl: string;
  description: string;
  docsPath: string;
  endpoints: DeveloperEndpoint[];
  examples: {
    curl: string;
  };
  name: string;
  version: string;
}

interface OpenApiSchema {
  description?: string;
  items?: OpenApiSchema;
  type: string;
}

interface OpenApiOperation {
  operationId: string;
  parameters: OpenApiParameter[];
  requestBody?: OpenApiRequestBody;
  responses: Record<string, OpenApiResponse>;
  security: { ExternalApiKey: readonly string[] }[];
  summary: string;
}

interface OpenApiParameter {
  description: string;
  in: "path" | "query";
  name: string;
  required: boolean;
  schema: OpenApiSchema;
}

interface OpenApiRequestBody {
  content: Record<
    string,
    {
      example?: unknown;
      schema: {
        properties: Record<string, OpenApiSchema>;
        required: string[];
        type: "object";
      };
    }
  >;
  required: true;
}

interface OpenApiResponse {
  content?: {
    "application/json": {
      example: unknown;
      schema: OpenApiSchema;
    };
  };
  description: string;
}

const rawDeveloperDocs = JSON.parse(
  readFileSync(new URL("./developer-docs.json", import.meta.url), "utf8"),
) as DeveloperDocs;
export const developerDocs = JSON.parse(JSON.stringify(rawDeveloperDocs)) as DeveloperDocs;

// Inject the server URL dynamically at runtime
developerDocs.baseUrl = `http://localhost:${config.port}`;
const endpointDetails = new Map(
  (developerDocs.endpoints || []).map((endpoint) => [`${endpoint.method.toUpperCase()} ${endpoint.path}`, endpoint]),
);
developerDocs.endpoints = externalApiOperations.map((operation) => ({
  ...(endpointDetails.get(`${operation.method} ${operation.path}`) || {}),
  ...operation,
  responseExample: operation.responseExample,
}));


function openApiType(type: string): OpenApiSchema {
  if (type === "number") return { type: "number" };
  if (type === "boolean") return { type: "boolean" };
  if (type === "object") return { type: "object" };
  if (type.endsWith("[]")) {
    const itemType = type.slice(0, -2);
    return { type: "array", items: openApiType(itemType) };
  }
  return { type: "string" };
}


function toOpenApiPath(path: string): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
}


function toOperation(endpoint: DeveloperEndpoint): OpenApiOperation {
  const parameters: OpenApiParameter[] = [
    ...(endpoint.pathParams || []).map((field) => ({
      name: field.name,
      in: "path" as const,
      required: true,
      description: field.description,
      schema: openApiType(field.type),
    })),
    ...(endpoint.queryParams || []).map((field) => ({
      name: field.name,
      in: "query" as const,
      required: field.required === true,
      description: field.description,
      schema: openApiType(field.type),
    })),
  ];

  const operation: OpenApiOperation = {
    summary: endpoint.description,
    operationId: `${endpoint.method.toLowerCase()}_${endpoint.path
      .replace(/:[A-Za-z0-9_]+/g, "by_id")
      .replace(/[^A-Za-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")}`,
    security: [{ ExternalApiKey: [] }],
    parameters,
    responses: {
      [endpoint.successStatus || 200]: {
        description: "Successful response",
        content: {
          "application/json": {
            schema: { type: "object" },
            example: endpoint.responseExample,
          },
        },
      },
      401: { description: "Missing or invalid External API Key" },
      404: { description: "Resource not found" },
    },
  };

  if (endpoint.requestBody) {
    operation.requestBody = {
      required: true,
      content: {
        [endpoint.requestBody.contentType || "application/json"]: {
          schema: {
            type: "object",
            required: endpoint.requestBody.fields.filter((field) => field.required).map((field) => field.name),
            properties: Object.fromEntries(
              endpoint.requestBody.fields.map((field) => [
                field.name,
                { ...openApiType(field.type), description: field.description },
              ]),
            ),
          },
          example: endpoint.requestBody.example,
        },
      },
    };
  }

  return operation;
}

const paths: Record<string, Record<string, OpenApiOperation>> = {};
for (const endpoint of developerDocs.endpoints) {
  const path = toOpenApiPath(endpoint.path);
  paths[path] ||= {};
  paths[path][endpoint.method.toLowerCase()] = toOperation(endpoint);
}

export const openApiSpec = {
  openapi: "3.1.0",
  info: {
    title: developerDocs.name,
    version: developerDocs.version,
    description: developerDocs.description,
  },
  servers: [{ url: developerDocs.basePath, description: "Current BotZVN Manager instance" }],
  security: [{ ExternalApiKey: [] }],
  components: {
    securitySchemes: {
      ExternalApiKey: {
        in: "header",
        name: "X-API-Key",
        type: "apiKey",
      },
    },
  },
  paths,
};
