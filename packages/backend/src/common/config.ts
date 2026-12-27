/**
 * Re-export config as a default export for backward compatibility with test imports.
 * The source config remains at ../config.js as the named export `config`.
 */
import { config } from "../config.js";

export default config;
