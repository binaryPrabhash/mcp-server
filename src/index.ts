#!/usr/bin/env node
import { iCoreMCPServer } from './core/server.js';
/**
 * Main entry point for the iCore MCP Server
 */
async function main(): Promise<void> {
  try {
    // Get port from environment variable or use default
    const port = parseInt(process.env.PORT || '3000', 10);
    
    const server = new iCoreMCPServer(port);
    await server.start();
    // Server handles its own lifecycle and shutdown
  } catch (error) {
    console.error('Failed to start iCore MCP server:', error);
    process.exit(1);
  }
}

// Start the server if this file is run directly
if (import.meta.url.startsWith('file:')) {
  const modulePath = import.meta.url.slice(7); // Remove 'file://' prefix
  const scriptPath = process.argv[1];
  
  // Handle both Windows and Unix paths, and compiled vs source files
  const isMainModule = scriptPath && (
    modulePath.includes(scriptPath.replace(/\\/g, '/')) ||
    modulePath.replace(/\.js$/, '.ts').includes(scriptPath.replace(/\\/g, '/')) ||
    scriptPath.includes('index.ts') ||
    scriptPath.includes('index.js')
  );
  
  if (isMainModule) {
    main().catch((error) => {
      console.error('Unhandled error:', error);
      process.exit(1);
    });
  }
}