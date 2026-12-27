/**
 * Re-export error classes from the root errors module.
 * The common path remains available for backward compatibility with older imports.
 */
export { AppError, AuthError, ForbiddenError, getErrorMessage, NotFoundError, ValidationError } from '../errors.js';
