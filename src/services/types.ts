import type { Logger } from '../utils/logger/index.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

/**
 * Base interface that all services must implement
 */
export interface IService {
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly type: string;
  readonly tags: string[];
  readonly dependencies: string[];
  readonly enabled: boolean;
  metrics: ServiceMetrics;
  isRegistered: boolean;
  
  /**
   * Register the service
   */
  register (logger: Logger): Promise<void>;
  
  /**
   * Test service connectivity and health
   */
  testConnection (): Promise<boolean>;
  
  /**
   * Get current health status
   */
  getHealthStatus(): HealthStatus;

  /**
   * Get Service Metrics
   */
  getServiceMetrics (): ServiceMetrics;

  /**
   * Clean up resources
   */
  deregister(): Promise<void>;
}

/**
 * Extended interface for services that support MCP request operations
 */
export interface IMCPService extends IService {
  helpers: Record<string, any>;
  /**
   * Get available MCP tools provided by this service
   */
  getTools(): Tool[];
  
  /**
   * Handle a tool call request
   */
  handleToolCall(toolName: string, args: any, requestId: string, logger: Logger): Promise<any>;
}

export interface ServiceMetrics {
  enabled: boolean;
  registered: boolean;
  activeOperations: number;
  startTime: number;
  uptime: {
    hours: number;
    minutes: number;
    seconds: number;
    milliseconds: number;
  };
  requests: {
    total: number;
    successful: number;
    failed: number;
    successRate: string; 
  };
  performance: {
    averageResponseTimeMs: number;
    totalResponseTimeMs: number;
  };
  circuitBreaker?: {
    state: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
    failureCount: number;
  };
  testConnections: {
    lastTest: Date;
    recent: Array<{
      timestamp: Date;
      success: boolean;
      latency: number;
      error: string | null;
    }>
  };
}

export interface HealthStatus {
  status: 'healthy' | 'unhealthy';
  message: string;
  enabled: boolean;
  registered: boolean;
  latency?: number;
  timestamp: number;
}