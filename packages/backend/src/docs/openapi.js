import { createRequire } from "node:module";

import { config } from "../config.js";
import { externalApiOperations } from "../modules/external/externalApi.contract.js";

const require = createRequire(import.meta.url);

const rawDeveloperDocs = require("./developer-docs.json");
export const developerDocs = JSON.parse(JSON.stringify(rawDeveloperDocs));

// Inject the server URL dynamically at runtime
developerDocs.baseUrl = `http://localhost:${config.port}`;
const endpointDetails = new Map((developerDocs.endpoints || []).map((endpoint) => [`${endpoint.method.toUpperCase()} ${endpoint.path}`, endpoint]));
developerDocs.endpoints = externalApiOperations.map((operation) => ({
  ...(endpointDetails.get(`${operation.method} ${operation.path}`) || {}),
  ...operation,
  responseExample: operation.responseExample,
}));

function openApiType(type) {
  if (type === "number") return { type: "number" };
  if (type === "boolean") return { type: "boolean" };
  if (type === "object") return { type: "object" };
  if (type.endsWith("[]")) {
    const itemType = type.slice(0, -2);
    return { type: "array", items: openApiType(itemType) };
  }
  return { type: "string" };
}

function toOpenApiPath(path) {
  return path.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
}

function toOperation(endpoint) {
  const parameters = [
    ...(endpoint.pathParams || []).map((field) => ({
      name: field.name,
      in: "path",
      required: true,
      description: field.description,
      schema: openApiType(field.type),
    })),
    ...(endpoint.queryParams || []).map((field) => ({
      name: field.name,
      in: "query",
      required: field.required === true,
      description: field.description,
      schema: openApiType(field.type),
    })),
  ];

  const operation = {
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
            properties: Object.fromEntries(endpoint.requestBody.fields.map((field) => [field.name, { ...openApiType(field.type), description: field.description }])),
          },
          example: endpoint.requestBody.example,
        },
      },
    };
  }

  return operation;
}

const paths = {};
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
        type: "apiKey",
        in: "header",
        name: "X-API-Key",
      },
    },
  },
  paths,
};
