/**
 * MCP Protocol Types
 * JSON-RPC 2.0 communication layer for Model Context Protocol
 */
export interface MCPRequest {
  jsonrpc: '2.0';
  id: string | number;
  method: string;
  params: {
    protocolVersion: string;
    clientVersion: string;
    [key: string]: any;
  };
}
     
export interface MCPNotification {
  jsonrpc: '2.0';
  method: string;
  params: {
    [key: string]: any;
  }
}

export interface MCPResponse {
  jsonrpc: '2.0';
  id: string | number;
  result?: any;
  error?: {
    code: number;
    message: string;
    data?: any;
  };
}

export type MCPMessage = MCPRequest | MCPNotification | MCPResponse;

/**
 * MCP-compliant tool response interface
 */
export interface ToolResponse {
  content: Array<TextContent | ResourceContent | PromptContent>;
  isError: boolean;
  data?: any; // Optional structured data for internal use
  metadata?: QueryResponseMetadata; // Optional execution metadata
}

/**
 * MCP text content block
 */
export interface TextContent {
  type: 'text';
  text: string;
}

/**
 * MCP resource content block
 */
export interface ResourceContent {
  type: 'resource';
  resource: {
    uri: string;
    name?: string;
    description?: string;
    mimeType?: string;
  };
}

/**
 * MCP prompt content block
 */
export interface PromptContent {
  type: 'prompt';
  prompt: string;
} 

/**
 * Response metadata
 */
export interface QueryResponseMetadata {
  requestId: string;
  timestamp: string;
  streamingMode?: boolean;
  service?: string;
  requestedTool?: string;
  errorMessage?: string;
  [key: string]: any;
}