/**
 * Robust iCore MCP Server with integrated service management and routing
 * Built on official @modelcontextprotocol/sdk for StreamableHTTP transport
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ListPromptsRequestSchema,
  Tool,
  Prompt,
  Resource,
} from '@modelcontextprotocol/sdk/types.js';
import { createExpressApp } from './app.js';
import { Logger, createAppLogger } from '../utils/logger';
import { getConfiguration  } from '../config/index.js';
import { AppError, ConfigurationError } from '../utils/errors';
import type { ServerMetrics } from '../types/metrics.js';
import type { RequestStep, RequestTrackingData } from '../types/request.js';
import { readFile, writeFile, mkdir } from 'fs/promises';
import { join } from 'path';

import { ServiceRegistrar } from './serviceRegistrar.js';
import { randomBytes } from 'crypto';

interface MCPServiceEntry {
  service: any;
  status: 'initializing' | 'healthy' | 'unhealthy' | 'disabled';
  registeredAt: number;
  lastHealthCheck?: number;
}

/**
 * Robust MCP Server with integrated service management
 */
export class iCoreMCPServer {
  private config: any;
  private logger: Logger;
  private mcpServer: Server;
  private expressApp: any | null = null;
  private isInitialized = false;
  private readonly port: number;

  // Transports
  private transports: { [sessionId: string]: StreamableHTTPServerTransport} = {};

  // Service management
  private mcpServices = new Map<string, MCPServiceEntry>();
  private serviceRegistrar: ServiceRegistrar;
  private serverMetrics!: ServerMetrics;

  // Request tracking
  private requestsFilePath: string;
  private requestsData: RequestTrackingData[] = [];
  private stepCounters: Record<string, number> = {};
  private metricsDir: string;

  constructor(port: number = 3000) {
    this.config = getConfiguration();
    this.port = port;
    this.logger = createAppLogger(this.config.logLevel as any, {
      service: 'icore-mcp-server',
      version: '1.0.0',
    });

    // Initialize service registrar
    this.serviceRegistrar = new ServiceRegistrar(this.logger);

    // Initialize tracking paths
    this.requestsFilePath = join(process.cwd(), 'requests.json');
    this.metricsDir = join(process.cwd(), 'metrics');

    // Initialize MCP Server
    this.mcpServer = new Server(
      {
        name: 'icore-mcp-server',
        version: '1.0.0',
      },
      {
        capabilities: {
          tools: {},
          prompts: {},
          resources: {}
        }
      }
    );
    this.setupMCPHandlers();
    this.setupHttpServer();
    this.setupErrorHandlers();
  }

  /**
   * Setup MCP request handlers
   */
  private setupMCPHandlers(): void {
    // List all available tools
    this.mcpServer.setRequestHandler(ListToolsRequestSchema, async () => {
      return { tools: this.getAllTools() };
    });

    // Empty handlers for prompts and resources
    this.mcpServer.setRequestHandler(ListPromptsRequestSchema, async () => {
      return { prompts: this.getAllPrompts() };
    });
    
    this.mcpServer.setRequestHandler(ListResourcesRequestSchema, async () => {
      return { resources: this.getAllResources() };
    });

    // Handle tool calls
    this.mcpServer.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;
      const requestId = randomBytes(16).toString('hex');
      const result = await this.routeToolCall(name, args || {},  requestId);
      return result;
    });
  }

  /**
   * Setup HTTP server with Express app
   */
  private setupHttpServer(): void {
    this.expressApp = createExpressApp(this.mcpServer, this.transports, {
      rateLimitEnabled: this.config.nodeEnv === 'production',
      compressionEnabled: true,
      corsEnabled: true,
      requestTimeout: 30000,
      isDevelopment: this.config.nodeEnv !== 'production'
    }, this.logger);
  }

  /**
   * Setup error handlers
   */
  private setupErrorHandlers(): void {
    process.on('uncaughtException', (error) => {
      this.logger.error('Uncaught exception', error);
      this.stop();
      process.exit(1);
    });

    process.on('unhandledRejection', (reason) => {
      this.logger.error('Unhandled rejection', reason);
      this.stop();
      process.exit(1);
    });

    process.on('SIGTERM', () => {
      this.logger.info('Received SIGTERM, stopping');
      this.stop();
      process.exit(0);
    });

    process.on('SIGINT', () => {
      this.logger.info('Received SIGINT, stopping');
      this.stop();
      process.exit(0);
    });
  }

  /**
   * Initialize server and all services
   */
  async initialize(): Promise<void> {
    if (this.isInitialized) {
      return;
    }

    try {
      this.logger.info('Initializing iCore MCP Server with dynamic service registration');

      // Initialize request tracking
      await this.initializeTracking();

      // Initialize server metrics from file or create new
      await this.initializeServerMetrics();

      // Use dynamic service registration
      this.mcpServices = await this.serviceRegistrar.registerAllServices();
      
      // Update server metrics with service information and save to file
      await this.updateServerMetricsWithServices();

      // Server metrics initialized and ready
      this.logger.info('Server metrics setup complete');

      this.isInitialized = true;
      this.logger.info('iCore MCP Server initialized successfully', {
        mcpServices: Array.from(this.mcpServices.keys()),
      });

    } catch (error) {
      this.logger.error('Failed to initialize server with dynamic registration', error);
      throw new ConfigurationError(`Server initialization failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Get all available tools from services
   */
  private getAllTools(): Tool[] {
    const tools: Tool[] = [];
    
    for (const [name, entry] of this.mcpServices.entries()) {
      if (entry.status === 'healthy') {
        try {
          const serviceTools = entry.service.getTools();
          tools.push(...serviceTools);
        } catch (error) {
          this.logger.warn(`Failed to get tools from ${name}`, { error });
        }
      }
    }

    return tools;
  }

  private getAllPrompts(): Prompt[] {
    return [];
  };

  private getAllResources(): Resource[] {
    return [];
  }



  /**
   * Route tool call to appropriate service
   */
  private async routeToolCall(toolName: string, args: any, requestId: string): Promise<any> {
    const startTime = Date.now();
    
    this.logger.info('Routing tool call', { toolName, requestId });

    // Start automatic request tracking
    this.startRequestTracking(requestId, toolName, args);

    // Update server metrics - track the request
    this.serverMetrics.requests.total++;

    try {
      // Find service that can handle this tool (throws if service is unhealthy)
      const service = this.findServiceForTool(toolName, requestId);
      
      if (!service) {
        this.serverMetrics.requests.failed++;
        await this.updateServerMetrics(false);
        await this.completeRequestTracking(requestId, null, `Tool '${toolName}' is not available`);
        throw new AppError(
          `Tool '${toolName}' is not available`,
          'TOOL_NOT_FOUND',
          404
        );
      }

      // Add step tracking for the service call
      const stepNumber = this.addStepTracking(
        requestId,
        service.name,
        toolName,
        {
          toolName,
          args,
          userPrompt: args.query || args.prompt || args.input
        },
        {
          service: service.name,
          timestamp: Date.now()
        }
      );

      // Execute tool call
      const result = await service.handleToolCall(toolName, args, requestId, this.logger);
      
      // Complete the step with success
      this.completeStepTracking(
        requestId,
        stepNumber,
        {
          success: true,
          resultType: typeof result,
          resultSize: JSON.stringify(result).length
        },
        undefined,
        {
          completedAt: Date.now()
        }
      );

      const executionTime = Date.now() - startTime;
      await this.updateServerMetrics(true);

      // Complete request tracking with success
      await this.completeRequestTracking(requestId, result);
      
      this.logger.info('Tool call completed', { toolName, serviceName: service.name, executionTime });
      return result;

    } catch (error) {
      const executionTime = Date.now() - startTime;
      this.serverMetrics.requests.failed++;
      await this.updateServerMetrics(false);

      // Complete request tracking with error
      await this.completeRequestTracking(
        requestId,
        null,
        error instanceof Error ? error.message : String(error)
      );

      this.logger.error('Tool call failed', { toolName, error, executionTime });
      try {
        // Try to find the service name from the error context or service itself
        if (error instanceof AppError && error.code !== 'TOOL_NOT_FOUND') {
          // Service-level metrics are handled by the services themselves
          this.logger.debug('Service will handle its own metrics for failed request');
        }
      } catch (metricsError) {
        // Don't let metrics errors affect the main error flow
        this.logger.warn('Failed to update metrics for failed tool call', { metricsError });
      }
      throw error;
    }
  }

  /**
   * Request tracking methods
   */
  private async initializeTracking (): Promise<void> {
    await mkdir(this.metricsDir, { recursive: true });

    try {
      const data = await readFile(this.requestsFilePath, 'utf-8');
      const parsed = JSON.parse(data);
      
      // Handle both old object format and new array format
      if (Array.isArray(parsed)) {
        this.requestsData = parsed;
      } else if (parsed && typeof parsed === 'object') {
        // Convert old object format to array format
        this.requestsData = Object.values(parsed);
      } else {
        this.requestsData = [];
      }

      // Initialize step counters for existing requests
      this.requestsData.forEach(request => {
        if (request && request.steps) {
          const steps = request.steps;
          const maxStep = Math.max(0, ...Object.keys(steps).map(Number));
          this.stepCounters[request.requestId] = maxStep + 1;
        }
      });

      this.logger.info(`Request tracking initialized with ${this.requestsData.length} existing requests`);
    } catch (error) {
      this.requestsData = [];
      this.logger.info('Request tracking initialized with empty data');
    }
  }

  private findRequestById(requestId: string): RequestTrackingData | undefined {
    return this.requestsData.find(request => request.requestId === requestId);
  }

  private startRequestTracking (requestId: string, toolName?: string, userPrompt?: string): void {
    const newRequest: RequestTrackingData = {
      requestId,
      toolName: toolName || undefined,
      startTime: Date.now(),
      status: 'in-progress',
      userPrompt: userPrompt || undefined,
      steps: {}
    };
    
    // Add new request to the beginning of the array
    this.requestsData.unshift(newRequest);
    this.stepCounters[requestId] = 0;

    this.logger.debug(`Started tracking request ${requestId}`, { toolName, userPrompt });
  }

  private addStepTracking (requestId: string, service: string, action: string, input?: any, metadata?: Record<string, any>): number {
    let request = this.findRequestById(requestId);
    if (!request) {
      this.logger.warn(`Request ${requestId} not found, creating new tracking entry`);
      this.startRequestTracking(requestId);
      request = this.findRequestById(requestId);
    }

    const stepCounter = this.stepCounters[requestId];
    if (stepCounter === undefined) {
      this.stepCounters[requestId] = 0;
    }
    const stepNumber = this.stepCounters[requestId]!++;

    const step: RequestStep = {
      stepNumber,
      service,
      action,
      startTime: Date.now(),
      input,
      metadata: metadata || undefined
    };

    if (request) {
      request.steps[stepNumber.toString()] = step;
    }

    this.logger.debug(`Added step ${stepNumber} for request ${requestId}`, { service, action });
    return stepNumber;
  }

  private completeStepTracking (requestId: string, stepNumber: number, output?: any, error?: string, metadata?: Record<string, any>): void {
    const stepKey = stepNumber.toString();
    const request = this.findRequestById(requestId);

    if (!request || !request.steps[stepKey]) {
      this.logger.warn(`Step ${stepNumber} for request ${requestId} not found`);
      return;
    }

    const step = request.steps[stepKey];
    step.endTime = Date.now();
    step.duration = step.endTime - step.startTime;
    step.output = output;
    step.error = error || undefined;

    if (metadata) {
      step.metadata = { ...step.metadata, ...metadata };
    }

    this.logger.debug(`Completed step ${stepNumber} for request ${requestId}`, {
      duration: step.duration,
      hasError: !!error
    });
  }

  private async completeRequestTracking (requestId: string, finalResult?: any, error?: string): Promise<void> {
    const request = this.findRequestById(requestId);
    if (!request) {
      this.logger.warn(`Request ${requestId} not found for completion`);
      return;
    }

    request.endTime = Date.now();
    request.totalDuration = request.endTime - request.startTime;
    request.status = error ? 'failed' : 'completed';
    request.finalResult = finalResult;
    request.error = error || undefined;

    this.logger.debug(`Completed request ${requestId}`, {
      totalDuration: request.totalDuration,
      status: request.status,
      stepCount: Object.keys(request.steps).length
    });

    await this.saveRequestsToFile();
  }

  private async saveRequestsToFile (): Promise<void> {
    try {
      // Array is already sorted with newest entries first thanks to unshift
      await writeFile(this.requestsFilePath, JSON.stringify(this.requestsData, null, 2));
    } catch (error) {
      this.logger.error('Failed to save request tracking data:', error);
    }
  }

  /**
   * Server metrics management methods
   */
  private async initializeServerMetrics (): Promise<void> {
    const serverMetricsPath = join(this.metricsDir, 'server.json');

    try {
      // Try to read existing server metrics from file
      const data = await readFile(serverMetricsPath, 'utf-8');
      this.serverMetrics = JSON.parse(data);

      // Update the start time to current session and increment restart count
      this.serverMetrics.startTime = Date.now();
      this.serverMetrics.totalRestarts++;

      // Reset current session metrics
      this.serverMetrics.uptime = { hours: 0, minutes: 0, seconds: 0, milliseconds: 0 };

      this.logger.info('Server metrics loaded from file', {
        totalRestarts: this.serverMetrics.totalRestarts,
        previousRequests: this.serverMetrics.requests.total
      });

    } catch (error) {
      // File doesn't exist or is corrupted, create new metrics
      this.serverMetrics = {
        startTime: Date.now(),
        totalRestarts: 0,
        uptime: { hours: 0, minutes: 0, seconds: 0, milliseconds: 0 },
        requests: { total: 0, successful: 0, failed: 0, successRate: '100%' },
        services: { totalRegistered: 0, currentlyHealthy: 0, registrationHistory: [] },
      };

      this.logger.info('Created new server metrics (file not found or corrupted)');
    }

    // Save the metrics to file
    await this.saveServerMetricsToFile();
  }

  private async updateServerMetricsWithServices (): Promise<void> {
    // Update server metrics with current service information
    this.serverMetrics.services.totalRegistered = this.mcpServices.size;
    this.serverMetrics.services.currentlyHealthy = Array.from(this.mcpServices.values())
      .filter(entry => entry.status === 'healthy').length;

    // Add service registration history
    for (const [serviceName, entry] of this.mcpServices.entries()) {
      this.serverMetrics.services.registrationHistory.push({
        serviceName,
        timestamp: entry.registeredAt || Date.now(),
        action: entry.status === 'healthy' ? 'registered' : 'failed'
      });
    }

    // Save updated metrics to file
    await this.saveServerMetricsToFile();

    this.logger.info('Server metrics updated with service information', {
      totalServices: this.serverMetrics.services.totalRegistered,
      healthyServices: this.serverMetrics.services.currentlyHealthy
    });
  }

  private async saveServerMetricsToFile (): Promise<void> {
    const serverMetricsPath = join(this.metricsDir, 'server.json');

    try {
      await writeFile(serverMetricsPath, JSON.stringify(this.serverMetrics, null, 2));
    } catch (error) {
      this.logger.error('Failed to save server metrics to file:', error);
    }
  }

  /**
   * Find service that can handle a specific tool
   */
  private findServiceForTool (toolName: string, requestId: string): any {
    let serviceWithTool: { name: string; entry: MCPServiceEntry } | null = null;

    // Step 1: Find which service has the requested tool (check all services regardless of health)
    for (const [name, entry] of this.mcpServices.entries()) {
      try {
        const tools = entry.service.getTools();
        if (tools.some((tool: Tool) => tool.name === toolName)) {
          serviceWithTool = { name, entry };
          break;
        }
      } catch (error) {
        this.logger.warn(`Error checking tools for ${name}`, { error });
      }
    }

    // Step 2: If no service has the tool, return null (tool not found)
    if (!serviceWithTool) {
      return null;
    }

    // Step 3: Check if the service that has the tool is healthy
    if (serviceWithTool.entry.status !== 'healthy') {
      // Handle disabled services differently for demand analysis
      if (serviceWithTool.entry.status === 'disabled') {
        this.logger.warn(`Tool request received for disabled service`, {
          toolName,
          serviceName: serviceWithTool.name,
          serviceStatus: 'disabled',
          requestId: requestId,
          requestTimestamp: new Date().toISOString(),
          demandIndicator: true,
          message: `Service '${serviceWithTool.name}' received tool request '${toolName}' while disabled`
        });
        
        // TODO: Future enhancement - implement demand-based service activation
        // - Track disabled service requests over time
        // - Auto-enable services based on demand thresholds
        // - Send alerts for high-demand disabled services
        
      } else {
        // Handle unhealthy services
        this.logger.warn(`Service has tool but is unhealthy`, {
          toolName,
          serviceName: serviceWithTool.name,
          serviceStatus: serviceWithTool.entry.status,
          requestId: requestId,
          requestTimestamp: new Date().toISOString()
        });
      }
      
      // Throw a generic service unavailable error (don't expose internal health details to client)
      throw new AppError(
        'Service temporarily unavailable',
        'SERVICE_UNAVAILABLE',
        503
      );
    }

    // Step 4: Service has the tool and is healthy, return it
    return serviceWithTool.entry.service;
  }

  /**
   * Update server-level metrics
   */
  private async updateServerMetrics (success: boolean): Promise<void> {
    if (success) {
      this.serverMetrics.requests.successful++;
    }

    // Update performance metrics
    const total = this.serverMetrics.requests.total;
    if (total > 0) {
      // Update success rate
      const successRate = (this.serverMetrics.requests.successful / total) * 100;
      this.serverMetrics.requests.successRate = successRate.toFixed(2) + '%';
    }

    // Update uptime
    const uptimeMs = Date.now() - this.serverMetrics.startTime;
    this.serverMetrics.uptime = {
      milliseconds: uptimeMs % 1000,
      seconds: Math.floor(uptimeMs / 1000) % 60,
      minutes: Math.floor(uptimeMs / (1000 * 60)) % 60,
      hours: Math.floor(uptimeMs / (1000 * 60 * 60))
    };

    // Save updated metrics to file
    await this.saveServerMetricsToFile();
  }


  /**
   * Get health status of server and all services
   */
  getHealthStatus(): any {
    if (!this.isInitialized) {
      return { status: 'unhealthy', message: 'Server not initialized' };
    }

    const mcpServices: Record<string, any> = {};
    let healthyCount = 0;
    
    for (const [name, entry] of this.mcpServices.entries()) {
      mcpServices[name] = {
        status: entry.status,
        health: entry.service.getHealthStatus ? entry.service.getHealthStatus() : 'unknown'
      };
      if (entry.status === 'healthy') healthyCount++;
    }

    return {
      status: healthyCount > 0 ? 'healthy' : 'unhealthy',
      totalServices: this.mcpServices.size,
      healthyServices: healthyCount,
      mcpServices
    };
  }

  /**
   * Start the server
   */
  async start(): Promise<void> {
    await this.initialize();
    
    if (!this.expressApp) {
      throw new Error('Express app not configured');
    }
    
    return new Promise<void>((resolve, reject) => {
      const server = this.expressApp.listen(this.port, (error?: Error) => {
        if (error) {
          this.logger.error('Failed to start server', error);
          reject(error);
          return;
        }
        
        this.logger.info('iCore MCP Server started', { 
          port: this.port,
          endpoints: {
            health: `http://localhost:${this.port}/health`,
            mcp: `http://localhost:${this.port}/mcp`
          }
        });
        
        resolve();
      });
      
      this.expressApp._server = server;
    });
  }

  /**
   * Stop server gracefully
   */
  async stop(): Promise<void> {
    this.logger.info('Stopping server');

    try {
      // Update final server metrics
      if (this.serverMetrics) {
        this.serverMetrics.lastShutdown = Date.now();

        // Save final server metrics to file
        await this.saveServerMetricsToFile();

        this.logger.info('Server shutdown complete', {
          totalRequests: this.serverMetrics.requests.total,
          uptime: this.serverMetrics.uptime
        });
      }

      // Use service registrar to deregister all services
      await this.serviceRegistrar.deregisterAllServices();

      // Stop Express server
      if (this.expressApp && this.expressApp._server) {
        this.expressApp._server.close();
      }
      this.logger.info('Server stop complete');
    } catch (error) {
      this.logger.error('Error during server stop', error);
    }
  }
}