import winston from 'winston';
import DailyRotateFile from 'winston-daily-rotate-file';
import type { LogLevel, LogContext } from './types.js';
/**
 * Custom log format for structured logging
 */
const logFormat = winston.format.combine(
  winston.format.timestamp({
    format: 'YYYY-MM-DD HH:mm:ss.SSS',
  }),
  winston.format.errors({ stack: true }),
  winston.format.json(),
  winston.format.printf(({ timestamp, level, message, ...meta }: any) => {
    const logEntry = {
      timestamp,
      level,
      message,
      ...meta,
    };
    return JSON.stringify(logEntry);
  })
);

/**
 * Console format for development
 */
const consoleFormat = winston.format.combine(
  winston.format.colorize(),
  winston.format.timestamp({
    format: 'HH:mm:ss',
  }),
  winston.format.printf(({ timestamp, level, message, requestId, ...meta }: any) => {
    const reqId = requestId ? `[${String(requestId).slice(0, 8)}]` : '';
    const metaStr = Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
    return `${timestamp} ${level}:${reqId} ${message}${metaStr}`;
  })
);

/**
 * Create Winston logger instance
 */
function createLogger(logLevel: LogLevel = 'info'): winston.Logger {
  const transports: winston.transport[] = [];

  if (process.env.NODE_ENV !== 'production') {
    transports.push(
      new winston.transports.Console({
        level: logLevel,
        format: consoleFormat,
      })
    );
  }

  // application logs
  transports.push(
    new DailyRotateFile({
      filename: 'logs/application-%DATE%.log',
      datePattern: 'YYYY-MM-DD',
      zippedArchive: true,
      maxSize: '20m',
      maxFiles: '14d',
      level: logLevel,
      format: logFormat,
    })
  );

  // error logs
  transports.push(
    new DailyRotateFile({
      filename: 'logs/error-%DATE%.log',
      datePattern: 'YYYY-MM-DD',
      zippedArchive: true,
      maxSize: '20m',
      maxFiles: '30d',
      level: 'error',
      format: logFormat,
    })
  );

  return winston.createLogger({
    level: logLevel,
    format: logFormat,
    transports,
    exceptionHandlers: [
      new winston.transports.File({ filename: 'logs/exceptions.log' }),
    ],
    rejectionHandlers: [
      new winston.transports.File({ filename: 'logs/rejections.log' }),
    ],
  });
}

/**
 * Logger class with context support
 */
export class Logger {
  private winston: winston.Logger;
  private defaultContext: LogContext;

  constructor(logLevel: LogLevel = 'info', defaultContext: LogContext = {}) {
    this.winston = createLogger(logLevel);
    this.defaultContext = defaultContext;
  }

  /**
   * Create a child logger with additional context
   */
  child(context: LogContext): Logger {
    return new Logger(
      this.winston.level as LogLevel,
      { ...this.defaultContext, ...context }
    );
  }

  /**
   * Log error messages
   */
  error(message: string, error?: Error | unknown, context: LogContext = {}): void {
    const logContext = { ...this.defaultContext, ...context };
    
    if (error instanceof Error) {
      logContext.error = {
        name: error.name,
        message: error.message,
        stack: error.stack,
      };
    } else if (error) {
      logContext.error = error;
    }

    this.winston.error(message, logContext);
  }

  /**
   * Log warning messages
   */
  warn(message: string, context: LogContext = {}): void {
    this.winston.warn(message, { ...this.defaultContext, ...context });
  }

  /**
   * Log info messages
   */
  info(message: string, context: LogContext = {}): void {
    this.winston.info(message, { ...this.defaultContext, ...context });
  }

  /**
   * Log debug messages
   */
  debug(message: string, context: LogContext = {}): void {
    this.winston.debug(message, { ...this.defaultContext, ...context });
  }

  /**
   * Log query execution
   */
  logQuery(
    sql: string,
    duration: number,
    rowCount: number,
    context: LogContext = {}
  ): void {
    this.info('Query executed', {
      ...context,
      sql: sql.substring(0, 1000), // Truncate long queries
      duration,
      rowCount,
      operation: 'query_execution',
    });
  }

  /**
   * Log API requests
   */
  logRequest(
    method: string,
    path: string,
    statusCode: number,
    duration: number,
    context: LogContext = {}
  ): void {
    const level = statusCode >= 400 ? 'warn' : 'info';
    this.winston[level]('HTTP Request', {
      ...this.defaultContext,
      ...context,
      method,
      path,
      statusCode,
      duration,
      operation: 'http_request',
    });
  }

  /**
   * Log performance metrics
   */
  logPerformance(operation: string, duration: number, context: LogContext = {}): void {
    this.info('Performance metric', {
      ...this.defaultContext,
      ...context,
      operation,
      duration,
      type: 'performance',
    });
  }

  /**
   * Log cache operations
   */
  logCache(operation: 'hit' | 'miss' | 'set' | 'clear', key: string, context: LogContext = {}): void {
    this.debug('Cache operation', {
      ...this.defaultContext,
      ...context,
      operation: 'cache',
      cacheOperation: operation,
      cacheKey: key,
    });
  }

  /**
   * Log security events
   */
  logSecurity(event: string, context: LogContext = {}): void {
    this.warn('Security event', {
      ...this.defaultContext,
      ...context,
      operation: 'security',
      securityEvent: event,
    });
  }
}

/**
 * Create application logger instance
 */
export function createAppLogger(logLevel?: LogLevel, context?: LogContext): Logger {
  return new Logger(logLevel, context);
}



