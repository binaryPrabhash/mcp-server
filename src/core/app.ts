import express, { Express, Request, Response, NextFunction } from 'express';
import { randomBytes, randomUUID } from 'node:crypto';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import compression from 'compression';
import rateLimit from 'express-rate-limit';

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp';

interface ExpressAppConfig {
  rateLimitEnabled?: boolean;
  compressionEnabled?: boolean;
  corsEnabled?: boolean;
  requestTimeout?: number;
  isDevelopment?: boolean;
}

export function createExpressApp(
  mcpServer: Server,
  transports: { [sessionId: string]: StreamableHTTPServerTransport },
  expressConfig: ExpressAppConfig = {},
  logger: any,
): Express {
  const {
    rateLimitEnabled = true,
    compressionEnabled = true,
    corsEnabled = true,
    requestTimeout = 30000,
    isDevelopment = process.env.NODE_ENV === 'development'
  } = expressConfig;

  const app = express();

  // Trust proxy headers (important for rate limiting and IP detection)
  app.set('trust proxy', 1);

  // Request timeout middleware
  app.use((req: Request, res: Response, next: NextFunction) => {
    req.setTimeout(requestTimeout, () => {
      if (!res.headersSent) {
        logger.warn('Request timeout', { url: req.url });
        res.status(408).json({ 
          error: 'Request Timeout',
        });
      }
      if (!res.headersSent) {
        req.destroy();
      }
    });
    next();
  });

  // Security middleware
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc: ["'self'", "wss:", "ws:"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        mediaSrc: ["'self'"],
        frameSrc: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false // Disable for StreamableHTTP compatibility
  }));

  // Rate limiting
  if (rateLimitEnabled) {
    app.use(rateLimit({
      windowMs: 5 * 60 * 1000, // 5 minutes
      max: 10, // limit each IP to 10 requests per windowMs
      message: 'Too many requests from this IP, please try again later.',
      skip: (req) => req.path.startsWith('/health')
    }));

    // app.use(slowDown({
    //   windowMs: 5 * 60 * 1000, // 5 minutes
    //   delayAfter: 5, // allow 5 requests per windowMs at full speed
    //   delayMs: 500 // add 500ms of delay for each request after delayAfter
    // }));
  }

  // CORS middleware
  if (corsEnabled) {
    app.use(cors({
      origin: isDevelopment ? true : process.env.CORS_ORIGIN?.split(',') || false,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'mcp-session-id', 'mcp-protocol-version'],
      exposedHeaders: ['mcp-session-id', 'mcp-protocol-version'] // Allow client to access these response headers
    }));
  }

  // Compression middleware
  if (compressionEnabled) {
    app.use(compression({
      filter: (req, res) => {
        if (req.headers['x-no-compression']) return false;
        return compression.filter(req, res);
      }
    }));
  }

  // Structured logging middleware
  app.use(morgan('combined', {
    stream: {
      write: (message: string) => {
        logger.info(message.trim(), { component: 'express-request' });
      }
    }
  }));

  // JSON parsing with custom error handling
  app.use(express.json({ 
    limit: '10mb',
    verify: (req: any, res, buf) => {
      req.rawBody = buf;
    }
  }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // Custom JSON parsing error handler
  app.use((error: any, req: Request, res: Response, next: NextFunction) => {
    if (error instanceof SyntaxError && 'body' in error) {
      logger.warn('JSON parsing error', {
        error: error.message,
        rawBody: req.body ? req.body.toString() : 'no body',
        contentType: req.get('Content-Type'),
      });
      
      res.status(400).json({
        error: 'Invalid JSON syntax in request body',
        code: 'JSON_PARSE_ERROR',
        message: error.message,
      });
      return;
    }
    next(error);
  });

  // Essential health endpoint
  app.get('/health', (req: Request, res: Response) => {
    res.json({ 
      status: 'healthy',
      timestamp: new Date().toISOString(),
      version: '1.0.0'
    });
  });

  // MCP StreamableHTTP endpoint - GET requests return 405 Method Not Allowed per MCP spec
  app.get('/mcp', (req: Request, res: Response) => {
    logger.info('MCP HTTP GET request received (SSE not supported)', {
      accept: req.get('Accept'),
      userAgent: req.get('User-Agent'),
    });
    
    // Per MCP spec: server MUST return HTTP 405 Method Not Allowed if it doesn't offer SSE stream
    res.status(405).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Method Not Allowed: This server uses POST-only mode and does not support SSE streams via GET'
      },
      id: null
    });
  });

  // MCP StreamableHTTP endpoint - POST requests for JSON-RPC messages
  app.post('/mcp', async (req: Request, res: Response) => {
    try {
      // Safely calculate body length for logging
      let bodyInfo = 'no body';
      try {
        if (req.body !== undefined && req.body !== null) {
          const bodyStr = JSON.stringify(req.body);
          bodyInfo = `${bodyStr ? bodyStr.length : 0} bytes`;
        }
      } catch (stringifyError) {
        bodyInfo = 'invalid JSON';
      }

      logger.info('MCP HTTP POST request received', {
        contentType: req.get('Content-Type'),
        accept: req.get('Accept'),
        userAgent: req.get('User-Agent'),
        bodyInfo: bodyInfo
      });

      // Validate Content-Type
      const contentType = req.get('Content-Type');
      if (!contentType || !contentType.includes('application/json')) {
        logger.warn('Invalid Content-Type for MCP request', {
          contentType,
        });
        res.status(400).json({ 
          error: 'Content-Type must be application/json for MCP requests',
          code: 'INVALID_CONTENT_TYPE'
        });
        return;
      }

      // Validate request body exists
      if (req.body === undefined || req.body === null) {
        logger.warn('MCP request missing body');
        res.status(400).json({ 
          error: 'Request body is required for MCP requests',
          code: 'MISSING_BODY'
        });
        return;
      }

      // Validate body is an object
      if (typeof req.body !== 'object') {
        logger.warn('MCP request body is not an object', {
          bodyType: typeof req.body,
        });
        res.status(400).json({ 
          error: 'Request body must be a JSON object',
          code: 'INVALID_BODY_TYPE'
        });
        return;
      }

      const jsonRpcMessage = req.body;

      // Validate basic JSON-RPC structure
      if (!jsonRpcMessage.jsonrpc || jsonRpcMessage.jsonrpc !== '2.0') {
        logger.warn('Invalid JSON-RPC version', {
          jsonrpc: jsonRpcMessage.jsonrpc,
        });
        res.status(400).json({ 
          error: 'Invalid JSON-RPC version. Must be "2.0"',
          code: 'INVALID_JSONRPC_VERSION'
        });
        return;
      }

      // Validate method exists
      if (!jsonRpcMessage.method || typeof jsonRpcMessage.method !== 'string') {
        logger.warn('Invalid or missing JSON-RPC method', {
          method: jsonRpcMessage.method,
        });
        res.status(400).json({ 
          error: 'JSON-RPC method is required and must be a string',
          code: 'INVALID_METHOD'
        });
        return;
      }

      // Validate params for initialize method
      if (jsonRpcMessage.method === 'initialize') {
        if (!jsonRpcMessage.params) {
          res.status(400).json({ 
            error: 'Initialize method requires params object',
            code: 'MISSING_PARAMS'
          });
          return;
        }
        if (!jsonRpcMessage.params.protocolVersion) {
          res.status(400).json({ 
            error: 'Initialize method requires params.protocolVersion',
            code: 'MISSING_PROTOCOL_VERSION'
          });
          return;
        }
        if (!jsonRpcMessage.params.capabilities) {
          res.status(400).json({ 
            error: 'Initialize method requires params.capabilities object',
            code: 'MISSING_CAPABILITIES'
          });
          return;
        }
      }

      logger.info('Processing JSON-RPC message', {
        method: jsonRpcMessage.method,
        id: jsonRpcMessage.id,
      });

      // Get session ID from header (for existing sessions)
      const sessionId = req.headers['mcp-session-id'] as string;
      
      logger.info('Session lookup', {
        sessionId: sessionId,
        availableSessions: Object.keys(transports),
        hasTransportForSession: sessionId ? !!transports[sessionId] : false,
      });
      
      // Get or create transport
      let transport: StreamableHTTPServerTransport;
      
      if (sessionId && transports[sessionId]) {
        // Use existing transport for this session
        transport = transports[sessionId];
        logger.info('Using existing transport', { sessionId });
      } else if (sessionId) {
        // Session ID provided but not found - this is an error for non-initialize requests
        if (jsonRpcMessage.method !== 'initialize') {
          logger.warn('Session not found for non-initialize request', {
            sessionId,
            method: jsonRpcMessage.method,
          });
          res.status(400).json({
            jsonrpc: '2.0',
            error: {
              code: -32000,
              message: `Session not found: ${sessionId}`
            },
            id: jsonRpcMessage.id || null
          });
          return;
        }
        // Fall through to create new transport for initialize
        logger.info('Creating new transport for initialize with provided session ID', {
          sessionId,
        });
        // Create new transport with session management
        transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          enableJsonResponse: true // Allow JSON responses for better compatibility
        });
      } else {
        // No session ID provided - create new transport 
        transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          enableJsonResponse: true // Allow JSON responses for better compatibility
        });
      }
      
      // Connect MCP server to transport if it's a new transport
      if (!sessionId || !transports[sessionId]) {
        await mcpServer.connect(transport);
        
        logger.info('Connected MCP server to new transport', { 
          transportSessionId: transport.sessionId,
        });
      }
      
      // Handle request via transport
      await transport.handleRequest(req, res, jsonRpcMessage);
      
      // Send session ID back to client for subsequent requests
      if (transport.sessionId && !res.headersSent) {
        res.setHeader('mcp-session-id', transport.sessionId);
      }
      
      // Store transport by session ID after request handling (sessionId is set during handleRequest)
      if (transport.sessionId && !transports[transport.sessionId]) {
        transports[transport.sessionId] = transport;
        
        logger.info('Stored transport for session', { 
          sessionId: transport.sessionId,
          totalSessions: Object.keys(transports).length,
        });
      }
      
      logger.info('StreamableHTTP request processed successfully', {
        method: jsonRpcMessage.method,
        sessionId: transport.sessionId,
      });
      
    } catch (error) {
      logger.error('Error handling MCP POST request:', {
        error: {
          name: error instanceof Error ? error.name : 'UnknownError',
          message: error instanceof Error ? error.message : 'Unknown error',
          stack: error instanceof Error ? error.stack : undefined
        },
      });
      
      if (!res.headersSent) {
        res.status(500).json({
          error: 'Internal server error while processing MCP request',
          code: 'INTERNAL_ERROR',
        });
      }
    }
  });

  // Handle GET /mcp for standalone SSE streams (optional)
  app.get('/mcp', async (req: Request, res: Response) => {
    try {
      logger.info('MCP HTTP GET request for SSE stream', {
        accept: req.get('Accept'),
      });

      // Create transport for SSE stream
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID()
      });
      
      await mcpServer.connect(transport);
      
      if (transport.sessionId) {
        transports[transport.sessionId] = transport;
      }
      
      // Handle GET request for SSE
      await transport.handleRequest(req, res);
      
    } catch (error) {
      logger.error('Error handling MCP GET request:', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      
      if (!res.headersSent) {
        res.status(500).json({
          error: 'Failed to establish SSE stream',
        });
      }
    }
  });

  // 404 handler
  app.use((req: Request, res: Response) => {
    logger.warn(`404 Not Found: ${req.method} ${req.url}`, {
    });
    
    res.status(404).json({
      error: 'Not Found',
      message: `Cannot ${req.method} ${req.url}`,
    });
  });

  // Global error handler
  app.use((error: any, req: Request, res: Response, next: NextFunction) => {
    logger.error('Unhandled error:', {
      error: error.message,
    });

    if (!res.headersSent) {
      res.status(500).json({
        error: 'Internal Server Error',
      });
    }
  });

  return app;
}