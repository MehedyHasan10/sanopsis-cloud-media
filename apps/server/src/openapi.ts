import type { OpenAPIObject } from '@nestjs/swagger';

const ERROR_SCHEMA = {
  type: 'object',
  required: ['statusCode', 'error', 'message'],
  properties: {
    statusCode: { type: 'integer', example: 404 },
    error: { type: 'string', example: 'Not Found' },
    message: { type: 'string', example: 'Asset not found' },
    requestId: { type: 'string', example: '0b1d5a3e-6c1f-4e0a-9f3d-4c8b2e9a7d10' },
    details: { description: 'Machine-readable context (validation errors, quota numbers, retry hints)' },
  },
};

const COMMON_ERRORS: Record<string, string> = {
  '400': 'Invalid request (validation errors are listed in `details`)',
  '401': 'Missing or invalid credentials',
  '403': 'Authenticated but not allowed (role, scope, IP restriction, suspension)',
  '404': 'Not found or not accessible to the caller',
  '429': 'Rate limit exceeded (`details.retryAfterSeconds`)',
  '500': 'Unexpected server error (quote `requestId` when reporting)',
};

/** Adds the shared error schema and standard error responses to every operation. */
export function applyOpenApiExtras(document: OpenAPIObject): void {
  document.components ??= {};
  document.components.schemas ??= {};
  document.components.schemas.ApiError = ERROR_SCHEMA;
  for (const path of Object.values(document.paths)) {
    for (const operation of Object.values(path) as { responses?: Record<string, unknown> }[]) {
      if (!operation || typeof operation !== 'object' || !('responses' in operation)) continue;
      operation.responses ??= {};
      for (const [code, description] of Object.entries(COMMON_ERRORS)) {
        if (!operation.responses[code]) {
          operation.responses[code] = { description, content: { 'application/json': { schema: { $ref: '#/components/schemas/ApiError' } } } };
        }
      }
    }
  }
}
