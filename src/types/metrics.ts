// Server metrics types
export interface ServerMetrics {
  startTime: number;
  totalRestarts: number;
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
  services: {
    totalRegistered: number;
    currentlyHealthy: number;
    registrationHistory: Array<{
      serviceName: string;
      timestamp: number;
      action: 'registered' | 'deregistered' | 'failed';
    }>;
  };
  lastShutdown?: number;
}