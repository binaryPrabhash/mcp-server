import dotenv from 'dotenv';
import Joi from 'joi';
import type { AthenaConfiguration } from '../services/athena/types.js';

/**
 * Service metadata interface
 */
export interface ServiceMetadata {
  name: string;
  version: string;
  description: string;
  type: 'mcp_service' | 'shared_service';
  tags: string[];
  dependencies: string[];
  enabled: boolean;
}

// Load environment variables
dotenv.config();

/**
 * Configuration validation schema using Joi
 */
const configSchema = Joi.object({
  nodeEnv: Joi.string().valid('development', 'production', 'test').default('development'),
  port: Joi.number().port().default(3000),
  logLevel: Joi.string().valid('error', 'warn', 'info', 'debug').default('info'),

  // Services Metadata
  servicesMetadata: Joi.object({
    athena: Joi.object({
      name: Joi.string().default('athena'),
      version: Joi.string().default('1.0.0'),
      description: Joi.string().default('AWS Athena SQL query execution service with intelligent table discovery'),
      type: Joi.string().valid('mcp_service', 'shared_service').default('mcp_service'),
      tags: Joi.array().items(Joi.string()).default(['athena', 'sql', 'aws']),
      dependencies: Joi.array().items(Joi.string()).default(['openai_service']),
      enabled: Joi.boolean().default(true),
      shutdownTimeOut: Joi.number().default(5000)
    }).default(),
  }).default(),

  // Services Configuration
  servicesConfig: Joi.object({
    athena: Joi.object({
      region: Joi.string().required(),
      database: Joi.string().required(),
      catalog: Joi.string().default('AwsDataCatalog'),
      workgroup: Joi.string().default('primary'),
      outputLocation: Joi.string().uri({ scheme: 's3' }).required(),
      maxRetries: Joi.number().integer().min(0).max(10).default(3),
      timeout: Joi.number().integer().min(1000).max(300000).default(30000),
    }).required(),
  }).default(),

  // Rate Limiting Configuration
  rateLimit: Joi.object({
    windowMs: Joi.number().integer().min(1000).default(900000), // 15 minutes
    maxRequests: Joi.number().integer().min(1).default(100),
  }).required(),

  // Cache Configuration
  cache: Joi.object({
    ttlSeconds: Joi.number().integer().min(0).default(300), // 5 minutes
    maxKeys: Joi.number().integer().min(1).default(1000),
  }).required(),

  // AWS Credentials (optional, can use IAM roles)
  awsAccessKeyId: Joi.string().optional(),
  awsSecretAccessKey: Joi.string().optional(),
});

/**
 * Creates configuration object from environment variables
 */
function createConfigFromEnv(): unknown {
  return {
    nodeEnv: process.env.NODE_ENV,
    port: parseInt(process.env.PORT || '3000', 10),
    logLevel: process.env.LOG_LEVEL,
    
    servicesMetadata: {
      athena: {
        name: process.env.ATHENA_SERVICE_NAME || 'athena',
        version: process.env.ATHENA_SERVICE_VERSION || '1.0.0',
        description: process.env.ATHENA_SERVICE_DESCRIPTION || 'AWS Athena SQL query execution service with intelligent table discovery',
        type: process.env.ATHENA_SERVICE_TYPE || 'mcp_service',
        tags: process.env.ATHENA_SERVICE_TAGS?.split(',') || ['athena', 'sql', 'aws'],
        dependencies: process.env.ATHENA_SERVICE_DEPENDENCIES?.split(',') || ['openai_service'],
        enabled: process.env.ATHENA_SERVICE_ENABLED?.toLowerCase() === 'true' || true,
      },
    },

    servicesConfig: {
      athena: {
        region: process.env.AWS_REGION,
        database: process.env.ATHENA_DATABASE,
        catalog: process.env.ATHENA_CATALOG,
        workgroup: process.env.ATHENA_WORKGROUP,
        outputLocation: process.env.ATHENA_OUTPUT_LOCATION,
        maxRetries: parseInt(process.env.ATHENA_MAX_RETRIES || '3', 10),
        timeout: parseInt(process.env.MAX_QUERY_TIMEOUT_MS || '30000', 10),
      },
    },

    rateLimit: {
      windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000', 10),
      maxRequests: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS || '100', 10),
    },

    cache: {
      ttlSeconds: parseInt(process.env.CACHE_TTL_SECONDS || '300', 10),
      maxKeys: parseInt(process.env.CACHE_MAX_KEYS || '1000', 10),
    },

    awsAccessKeyId: process.env.AWS_ACCESS_KEY_ID,
    awsSecretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  };
}

/**
 * Complete server configuration with properly typed service configs
 */
export interface CompleteServerConfiguration {
  port: number;
  nodeEnv: string;
  logLevel: string;
  servicesMetadata: {
    athena: ServiceMetadata;
    openai: ServiceMetadata;
  };
  servicesConfig: {
    athena: AthenaConfiguration;
  };
  rateLimit: {
    windowMs: number;
    maxRequests: number;
  };
  cache: {
    ttlSeconds: number;
    maxKeys: number;
  };
  awsAccessKeyId?: string;
  awsSecretAccessKey?: string;
}

/**
 * Validates and returns the server configuration
 */
export function getConfiguration(): CompleteServerConfiguration {
  const rawConfig = createConfigFromEnv();
  const { error, value } = configSchema.validate(rawConfig, {
    abortEarly: true,
    stripUnknown: true,
  });

  if (error) {
    const errorDetails = error.details.map(detail => detail.message).join(', ');
    throw new Error(`Configuration validation failed: ${errorDetails}`);
  }

  return value as CompleteServerConfiguration;
}

/**
 * Get service metadata
 * @param serviceName Name of the service
 * @returns Metadata for the specified service
 */
export function getServiceMetadata(serviceName: keyof CompleteServerConfiguration['servicesMetadata']): ServiceMetadata {
  const config = getConfiguration();
  return config.servicesMetadata[serviceName];
}

/**
 * Get service configuration
 * @param serviceName Name of the service
 * @returns Service configuration for a specific service
 */
export function getServiceConfig<T extends keyof CompleteServerConfiguration['servicesConfig']>(serviceName: T): CompleteServerConfiguration['servicesConfig'][T] {
  const config = getConfiguration();
  return config.servicesConfig[serviceName];
}

/**
 * Validates specific configuration sections
 */
export function validateAWSCredentials(): boolean {
  const hasCredentials = !!(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY);
  const hasDefaultProfile = !!process.env.AWS_PROFILE;
  const isRunningOnAWS = !!(process.env.AWS_EXECUTION_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME);
  
  return hasCredentials || hasDefaultProfile || isRunningOnAWS;
}

/**
 * Get configuration for specific environments
 */
export function getEnvironment(): {
  isDevelopment: boolean;
  isProduction: boolean;
  isTest: boolean;
} {
  const nodeEnv = process.env.NODE_ENV || 'development';
  
  return {
    isDevelopment: nodeEnv === 'development',
    isProduction: nodeEnv === 'production',
    isTest: nodeEnv === 'test',
  };
}

/**
 * Configuration constants
 */
export const CONFIG_CONSTANTS = {
  DEFAULT_QUERY_TIMEOUT: 30000,
  MIN_CACHE_TTL: 60,
  MAX_CACHE_TTL: 3600,
  HEALTH_CHECK_INTERVAL: 30000,
  REQUEST_ID_HEADER: 'x-request-id',
} as const;