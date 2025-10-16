import { getServiceConfig, getServiceMetadata } from "@/config";
import { HealthStatus, IMCPService, ServiceMetrics } from "../types";
import { Logger } from "../../utils/logger";
import { AthenaConfiguration, QueryAthenaArgs, ToolHandlerContext } from "./types";
import { ToolResponse } from "../../types/mcp";
import { athenaClient } from "./client";
import { Tool } from "@modelcontextprotocol/sdk/types.js";
import { toolHandlers } from "./toolHandler";

export class AthenaService implements IMCPService {
    private readonly metadata = getServiceMetadata('athena');
    private readonly config = getServiceConfig('athena');
    readonly name = this.metadata.name;
    readonly version = this.metadata.version;
    readonly description = this.metadata.description;
    readonly type = this.metadata.type;
    readonly tags = this.metadata.tags;
    readonly dependencies = this.metadata.dependencies;
    readonly enabled = this.metadata.enabled;

    private logger!: Logger;
    helpers: Record<string, any> = {};
    metrics: ServiceMetrics = {
        enabled: this.enabled,
        registered: false,
        activeOperations: 0,
        startTime: Date.now(),
        uptime: {
            hours: 0,
            minutes: 0,
            seconds: 0,
            milliseconds: 0,
        },
        requests: {
            total: 0,
            successful: 0,
            failed: 0,
            successRate: '100%',
        },
        performance: {
            averageResponseTimeMs: 0,
            totalResponseTimeMs: 0,
        },
        testConnections: {
            lastTest: new Date(),
            recent: [],
        },
    };

    isRegistered = false;
    private isDeregistering = false;

    private readonly DEFAULT_TIMEOUT = 30000;

    async register (logger: Logger): Promise<void> {
        if (this.isRegistered) {
            this.logger?.warn('Athena service already registered');
            return;
        }

        this.logger = logger.child({ service: 'athena' });
        this.logger.info('Starting Athena Service registration');

        try {
            const clientConfig: AthenaConfiguration = {
                region: this.config.region,
                workgroup: this.config.workgroup,
                outputLocation: this.config.outputLocation,
                catalog: this.config.catalog,
                database: this.config.database,
            };
            athenaClient.initialize(clientConfig, this.logger);

            this.isRegistered = true;
            this.metrics.registered = true;

            this.logger.info('Athena Service registered successfully', {
                region: this.config.region,
                workgroup: this.config.workgroup,
                catalog: this.config.catalog,
                database: this.config.database
            });
        } catch (error) {
            this.logger.error('Failed to register Athena Service', error);
            throw error;
        }

    }
    /**
     * Tools
     */
    getTools (): Tool[] {
        return [
            {
                name: 'query_athena',
                description: 'Execute SQL queries on AWS Athena',
                inputSchema: {
                    type: 'object',
                    properties: {
                        sql: {
                            type: 'string',
                            description: 'SQL statement to be executed on AWS Athena (presto engine)'
                        },
                        maxRows: {
                            type: 'number',
                            description: 'Maximum number of rows to return (optional - if not mentioned, no limit will be applied)'
                        }
                    },
                    required: ['sql']
                }
            }
        ];
    }

    /**
     * Tool Handlers
     */
    async handleToolCall (toolName: keyof typeof toolHandlers, args: QueryAthenaArgs, requestId: string, logger: Logger): Promise<ToolResponse> {
        if (!Object.keys(toolHandlers).includes(toolName)) {
            throw new Error(`Unknown tool call: ${toolName}`)
        };

        this.metrics.activeOperations++;
        this.metrics.requests.total++;

		const handlerContext: ToolHandlerContext = {
			config: this.config,
			defaultTimeout: this.DEFAULT_TIMEOUT,
			updateMetrics: (success: boolean, responseTime: number) => {
				if (success) {
					this.metrics.requests.successful++;
				} else {
					this.metrics.requests.failed++;
				};
				this.metrics.performance.totalResponseTimeMs += responseTime;
				this.metrics.performance.averageResponseTimeMs = this.metrics.performance.totalResponseTimeMs / this.metrics.requests.total;
			}
		};

		const response =  await toolHandlers[toolName](args, handlerContext, requestId, logger);
		this.metrics.activeOperations = Math.max(0, this.metrics.activeOperations - 1);
		this.metrics.requests.successRate = `${((this.metrics.requests.successful / this.metrics.requests.total) * 100).toFixed(1)}%`;

		return response;
    }

    getHealthStatus (): HealthStatus {
        return {
            status: this.isRegistered ? 'healthy' : 'unhealthy',
            message: this.isRegistered ? 'Athena service is operational' : 'Athena service not registered',
            enabled: this.enabled,
            registered: this.isRegistered,
            timestamp: Date.now()
        };
    }

	/**
	 * Get service metrics
	 */
	getServiceMetrics (): ServiceMetrics {
		// Update uptime
		const currentTime = Date.now();
		const uptimeMs = currentTime - this.metrics.startTime;

		this.metrics.uptime = {
			hours: Math.floor(uptimeMs / (1000 * 60 * 60)),
			minutes: Math.floor((uptimeMs % (1000 * 60 * 60)) / (1000 * 60)),
			seconds: Math.floor((uptimeMs % (1000 * 60)) / 1000),
			milliseconds: uptimeMs % 1000
		};

		return { ...this.metrics };
	}

	/**
	 * Test connection to Athena
	 */
	async testConnection (): Promise<boolean> {
		if (this.isDeregistering) {
			this.logger.warn('Cannot test connection: Athena service is deregistering');
		return false;
		}

		const startTime = Date.now();
		this.metrics.activeOperations++;
		try {
			await athenaClient.executeQuery('SELECT 1 AS test', 1, 'test-athena-connection');
			const latency = Date.now() - startTime;
			const expectedLatency = this.config.timeout || 1000;

			const timestamp = new Date();
			this.metrics.testConnections.recent.push({
				timestamp,
				success: true,
				latency,
				error: null,
			});

			this.metrics.testConnections.lastTest = timestamp;
			if (latency > expectedLatency) {
				this.logger.warn('Athena connection test completed but exceeded latency threshold', { 
				latency, 
				expectedLatency,
				thresholdExceeded: latency - expectedLatency
				});
				return true;
			} else {
				this.logger.info('Athena connection test successful within latency threshold', { 
				latency, 
				expectedLatency 
				});
				return true;
			}
		} catch (error) {
			const latency = Date.now() - startTime;
			const timestamp = new Date();

			this.metrics.testConnections.recent.push({
				timestamp,
				success: false,
				latency,
				error: error instanceof Error ? error.message : 'Unknonw error'
			});

			this.metrics.testConnections.lastTest = timestamp;
			this.logger.error('Athena connection test failed', error, {latency});
			return false;
		} finally {
			this.metrics.activeOperations = Math.max(0, this.metrics.activeOperations - 1);

			// Keep only last 10 connection test results
			if (this.metrics.testConnections.recent.length > 10) {
				this.metrics.testConnections.recent.shift()
			}
		}
	}

	/**
	 * Deregister the Athena service and clean up dependencies
	 */
	async deregister(): Promise<void> {
		if (this.isDeregistering) {
			this.logger?.warn('Athena service already deregistering');
		return;
		}

		if (!this.isRegistered) {
			this.logger?.warn('Athena service not registered');
		return;
		}

		this.isDeregistering = true;
		this.logger?.info('Starting Athena service deregistration');

		try {
			// Wait for active operations to complete
			const maxWaitTime = 10000; // 10 seconds
			const startTime = Date.now();

			while (this.metrics.activeOperations > 0 && (Date.now() - startTime) < maxWaitTime) {
				this.logger?.info(`Waiting for ${this.metrics.activeOperations} active operations to complete...`);
				await new Promise(resolve => setTimeout(resolve, 500));
			}

			if (this.metrics.activeOperations > 0) {
				this.logger?.warn(`Forcing deregistration with ${this.metrics.activeOperations} active operations`);
			}

			this.isRegistered = false;
			this.metrics.registered = false;

			// Clean up OpenAI service if it was initialized
			if (this.helpers.openai && this.helpers.openai.isRegistered) {
				try {
				await this.helpers.openai.deregister();
				this.logger?.info('OpenAI service deregistered');
				} catch (error) {
				this.logger?.warn('Error deregistering OpenAI service', { error: error instanceof Error ? error.message : 'Unknown error' });
				}
			}

			this.logger?.info('Athena service deregistration completed successfully');

		} catch (error) {
			this.logger?.error('Error during Athena service deregistration', error);
			throw error;
		} finally {
			this.isDeregistering = false;
		}
	}
}