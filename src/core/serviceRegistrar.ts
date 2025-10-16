/**
 * Dynamic Service Registration with Dependency Management
 * Handles automatic discovery and registration of services with proper dependency resolution
 */
import { readdir, readFile, writeFile } from 'fs/promises';
import * as fs from 'fs';
import { join } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { dirname } from 'path';
import type { Logger } from '../utils/logger';
import type { IService, IMCPService, ServiceMetrics } from '../services/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

interface ServiceRegistryEntry {
  service: IService | IMCPService;
  status: 'initializing' | 'healthy' | 'unhealthy' | 'disabled';
  registeredAt: number;
  lastHealthCheck?: number;
}

export class ServiceRegistrar {
  private mcpServices = new Map<string, ServiceRegistryEntry>();
  private logger: Logger;
  private metricsDir: string;

  constructor(logger: Logger) {
    this.logger = logger.child({ component: 'service-registrar' });
    this.metricsDir = join(process.cwd(), 'metrics');
  }

  /**
   * Register MCP services with dependency resolution
   */
  async registerAllServices (): Promise<Map<string, ServiceRegistryEntry>> {
    this.logger.info('Registering MCP services');

    // Discover MCP services
    const mcpServicesPath = join(__dirname, '..', 'services');
    const serviceDirs = await this.discoverServiceDirectories(mcpServicesPath);
    
    // Filter out 'shared' directory
    const mcpServiceDirs = serviceDirs.filter(dir => dir !== 'shared');

    for (const serviceDir of mcpServiceDirs) {
      try {
        const serviceClass = await this.loadServiceClass(mcpServicesPath, serviceDir);
        if (!serviceClass) continue;
        const serviceInst: IMCPService = new serviceClass();
        if (!serviceInst.name) {
          this.logger.warn(`MCP service in ${serviceDir} has no name, skipping`);
          continue;
        }

        if (!serviceInst.enabled) {
          this.logger.info(`MCP service ${serviceInst.name} is disabled, skipping`);
          continue;
        }

        if (typeof serviceInst.register !== 'function') {
          this.logger.warn(`MCP service ${serviceInst.name} is not valid, skipping`);
          continue;
        }

        await serviceInst.register(this.logger);

        // Sync helper services metrics
        for (const helperServiceInst of Object.values(serviceInst.helpers)) {
          await this.syncServiceMetrics(helperServiceInst)
        }

        // Initialize service metrics
        await this.syncServiceMetrics(serviceInst);
        // Create service entry
        const entry: ServiceRegistryEntry = {
          service: serviceInst,
          status: serviceInst.getHealthStatus().status === 'healthy' ? 'healthy' : 'unhealthy',
          registeredAt: Date.now()
        };
        this.mcpServices.set(serviceInst.name, entry);
      } catch (error) {
        this.logger.error(`Failed to register MCP service ${serviceDir}`, error);
        throw new Error(`MCP service ${serviceDir} failed to register: ${error instanceof Error ? error.message : 'Unknown error'}`);
      }
    }
    return this.mcpServices;
  }

  async syncServiceMetrics (service: any): Promise<void> {
    const serviceMetricsPath = join(this.metricsDir, `${service.name}.json`);
    if (fs.existsSync(serviceMetricsPath)) {
      try {
        const data = await readFile(serviceMetricsPath, 'utf-8');
        
        // Check if file is empty or contains only whitespace
        if (!data.trim()) {
          this.logger.warn(`Metrics file for ${service.name} is empty, recreating...`);
          await this.createServiceMetricsFile(service.name);
          await writeFile(serviceMetricsPath, JSON.stringify(service.metrics, null, 2));
          return;
        }
        
        const metrics: ServiceMetrics = JSON.parse(data);
        // Update metrics as needed
        metrics.enabled = service.enabled;
        metrics.registered = service.isRegistered;
        metrics.uptime = service.metrics.uptime;
        metrics.startTime = service.metrics.startTime;
        await writeFile(serviceMetricsPath, JSON.stringify(metrics, null, 2));
      } catch (error) {
        this.logger.error(`Failed to parse metrics file for ${service.name}, recreating...`, { error: error instanceof Error ? error.message : 'Unknown error' });
        // If JSON parsing fails, recreate the file with fresh metrics
        await writeFile(serviceMetricsPath, JSON.stringify(service.metrics, null, 2));
      }
    } else {
      await this.createServiceMetricsFile(service.name);
      await writeFile(serviceMetricsPath, JSON.stringify(service.metrics, null, 2));
    }
  }

  async createServiceMetricsFile (serviceName: string): Promise<void> {
    const serviceMetricsPath = join(this.metricsDir, `${serviceName}.json`);
    try {
      const initialMetrics = {
        enabled: false,
        registered: false,
        activeOperations: 0,
        startTime: Date.now(),
        uptime: {
          hours: 0,
          minutes: 0,
          seconds: 0,
          milliseconds: 0
        },
        requests: {
          total: 0,
          successful: 0,
          failed: 0,
          successRate: "100%"
        },
        performance: {
          averageResponseTimeMs: 0,
          totalResponseTimeMs: 0
        },
        testConnections: {
          lastTest: null,
          recent: []
        }
      };
      await writeFile(serviceMetricsPath, JSON.stringify(initialMetrics, null, 2), { flag: 'wx' });
      console.info(`Created service metrics file for ${serviceName}`);
    } catch (error) {
      console.error('Could not create service metric file', error);
    }
  }
  /**
   * Discover service directories in a path
   */
  private async discoverServiceDirectories(path: string): Promise<string[]> {
    try {
      const entries = await readdir(path, { withFileTypes: true });
      return entries
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
        .filter(name => !name.startsWith('.') && !name.startsWith('_'));
    } catch (error) {
      if ((error as any).code === 'ENOENT') {
        this.logger.warn(`Services directory does not exist: ${path}`);
        return [];
      }
      throw error;
    }
  }

  /**
   * Load service class from directory
   */
  private async loadServiceClass(basePath: string, serviceDir: string): Promise<any> {
    const servicePath = join(basePath, serviceDir);
    
    try {
      const serviceModulePath = join(servicePath, 'index.js');
      const serviceModuleURL = pathToFileURL(serviceModulePath).href;
      
      const serviceModule = await import(serviceModuleURL);
      return this.extractServiceClass(serviceModule, serviceDir);
      
    } catch (error) {
      this.logger.warn(`Could not load service from ${serviceDir}`, { error });
      return null;
    }
  }

  /**
   * Extract service class from module exports
   */
  private extractServiceClass(serviceModule: any, serviceDir: string): any {
    // Try different naming conventions
    const possibleNames = [
      `${this.capitalize(serviceDir)}Service`,
      `${serviceDir.toUpperCase()}Service`,
      'Service'
    ];

    for (const name of possibleNames) {
      if (serviceModule[name] && typeof serviceModule[name] === 'function') {
        return serviceModule[name];
      }
    }

    // Look for any export that looks like a service class
    for (const [exportName, exportValue] of Object.entries(serviceModule)) {
      if (typeof exportValue === 'function' && exportName.toLowerCase().includes('service')) {
        return exportValue;
      }
    }

    return null;
  }

  /**
   * Capitalize string
   */
  private capitalize (str: string): string {
    return str.charAt(0).toUpperCase() + str.slice(1);
  }


  private async saveServiceMetrics (service: IService | IMCPService): Promise<void> {
    const serviceMetricsPath = join(this.metricsDir, `${service.name}-metrics.json`);

    try {
      const metrics = service.getServiceMetrics();
      await writeFile(serviceMetricsPath, JSON.stringify(metrics, null, 2));
      this.logger.debug(`Service metrics saved to file for ${service.name}`);
    } catch (error) {
      this.logger.error(`Failed to save service metrics for ${service.name}:`, error);
    }
  }

  /**
   * Deregister all services
   */
  async deregisterAllServices(): Promise<void> {
    this.logger.info('Deregistering all registered services');

    // Save service metrics before deregistering
    for (const [name, entry] of this.mcpServices.entries()) {
      try {
        await this.saveServiceMetrics(entry.service);
        this.logger.debug(`Final metrics saved for ${name}`);
      } catch (error) {
        this.logger.error(`Error saving final metrics for ${name}`, error);
      }
    }

    // Deregister MCP services
    for (const [name, entry] of this.mcpServices.entries()) {
      try {
        await entry.service.deregister();
        this.logger.info(`MCP service ${name} deregistered successfully`);
      } catch (error) {
        this.logger.error(`Error deregistering MCP service ${name}`, error);
      }
    }

    this.mcpServices.clear();
  }
}