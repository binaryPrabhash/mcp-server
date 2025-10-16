

/**
 * Base error class for the application
 */
export class AppError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly isOperational: boolean;
  public readonly timestamp: string;

  constructor(
    message: string,
    code: string,
    statusCode: number = 500,
    isOperational: boolean = true
  ) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.statusCode = statusCode;
    this.isOperational = isOperational;
    this.timestamp = new Date().toISOString();

    Error.captureStackTrace(this, this.constructor);
  }
}

/**
 * Configuration error
 */
export class ConfigurationError extends AppError {
  constructor(message: string) {
    super(message, 'CONFIGURATION_ERROR', 500, true);
  }
}

/**
 * Validation error for input data
 */
export class ValidationError extends AppError {
  public readonly details: any;

  constructor(message: string, details?: any) {
    super(message, 'VALIDATION_ERROR', 400, true);
    this.details = details;
  }
}

/**
 * Query conversion error
 */
export class QueryConversionError extends AppError {
  public readonly originalQuery: string;

  constructor(message: string, originalQuery: string) {
    super(message, 'QUERY_CONVERSION_ERROR', 400, true);
    this.originalQuery = originalQuery;
  }
}

/**
 * Athena execution error
 */
export class AthenaExecutionError extends AppError {
  public readonly executionId: string | undefined;
  public readonly athenaErrorCode: string | undefined;

  constructor(message: string, executionId?: string, athenaErrorCode?: string) {
    super(message, 'ATHENA_EXECUTION_ERROR', 500, true);
    this.executionId = executionId;
    this.athenaErrorCode = athenaErrorCode;
  }
}

/**
 * External service error (OpenAI, AWS, etc.)
 */
export class ExternalServiceError extends AppError {
  public readonly service: string;
  public readonly originalError?: any;

  constructor(message: string, service: string, originalError?: any, statusCode: number = 502) {
    super(message, 'EXTERNAL_SERVICE_ERROR', statusCode, true);
    this.service = service;
    this.originalError = originalError;
  }
}

/**
 * Rate limit error
 */
export class RateLimitError extends AppError {
  public readonly retryAfter: number;

  constructor(message: string, retryAfter: number = 60) {
    super(message, 'RATE_LIMIT_ERROR', 429, true);
    this.retryAfter = retryAfter;
  }
}

/**
 * Timeout error
 */
export class TimeoutError extends AppError {
  public readonly timeoutMs: number;

  constructor(message: string, timeoutMs: number) {
    super(message, 'TIMEOUT_ERROR', 408, true);
    this.timeoutMs = timeoutMs;
  }
}

/**
 * Authentication error
 */
export class AuthenticationError extends AppError {
  constructor(message: string = 'Authentication failed') {
    super(message, 'AUTHENTICATION_ERROR', 401, true);
  }
}

/**
 * Authorization error
 */
export class AuthorizationError extends AppError {
  constructor(message: string = 'Access denied') {
    super(message, 'AUTHORIZATION_ERROR', 403, true);
  }
}

/**
 * Not found error
 */
export class NotFoundError extends AppError {
  public readonly resource: string;

  constructor(message: string, resource: string) {
    super(message, 'NOT_FOUND_ERROR', 404, true);
    this.resource = resource;
  }
}



