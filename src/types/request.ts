/**
 * Request tracking types for server-level request management
 */

export interface RequestStep {
  stepNumber: number;
  service: string;
  action: string;
  startTime: number;
  endTime?: number;
  duration?: number;
  input?: any;
  output?: any;
  error?: string | undefined;
  metadata?: Record<string, any> | undefined;
}

export interface RequestTrackingData {
  requestId: string;
  toolName?: string | undefined;
  startTime: number;
  endTime?: number;
  totalDuration?: number;
  status: 'in-progress' | 'completed' | 'failed';
  userPrompt?: string | undefined;
  finalResult?: any;
  error?: string | undefined;
  steps: Record<string, RequestStep>; // Key is step number as string
}

export interface RequestAnalytics {
  totalRequests: number;
  successCount: number;
  failureCount: number;
  successRate: number;
  averageDuration: number;
  p95Duration: number;
  p99Duration: number;
  minDuration: number;
  maxDuration: number;
}

export interface RequestFilter {
  status?: 'in-progress' | 'completed' | 'failed';
  service?: string;
  toolName?: string;
  timeRange?: { start: number; end: number };
  limit?: number;
}