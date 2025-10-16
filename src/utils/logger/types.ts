/**
 * Log Types
 */

export interface LogContext {
  requestId?: string;
  userId?: string;
  operation?: string;
  duration?: number;
  [key: string]: any;
}

export type LogLevel = 'error' | 'warn' | 'info' | 'debug';