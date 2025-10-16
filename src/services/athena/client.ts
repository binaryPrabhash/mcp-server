/**
 * Athena Client Management System
 * Centralized AWS Athena client with internal state management
 */
import { 
  AthenaClient, 
  StartQueryExecutionCommand, 
  GetQueryExecutionCommand, 
  GetQueryResultsCommand,
} from '@aws-sdk/client-athena';
import type { Logger } from '../../utils/logger/index.js';
import type { QueryResponseMetadata } from '../../types/mcp.js';
import type { AthenaConfiguration } from './types.js';

/**
 * Centralized Athena client with managed state
 */
class AthenaClientManager {
  private athenaClient!: AthenaClient;
  private config!: AthenaConfiguration;
  private logger!: Logger;

  /**
   * Initialize the Athena client with configuration
   */
  initialize(config: AthenaConfiguration, logger: Logger): void {
    this.config = config;
    this.logger = logger;
    this.athenaClient = new AthenaClient({
      region: config.region
    });
    this.logger.debug('Athena client initialized', { region: config.region });
  }

  /**
   * Execute a SQL query on AWS Athena
   * @param sql - The SQL query to execute
   * @param maxRows - Maximum number of rows to return
   * @param requestId - Unique request identifier for logging
   * @param timeout - Query timeout in milliseconds (default: 30000)
   * @returns Promise with query results and metadata
   */
  async executeQuery(
    sql: string,
    maxRows?: number,
    requestId?: string,
    timeout?: number
  ): Promise<{ data: any; metadata: QueryResponseMetadata }> {
    try {
      this.logger.info('Executing Athena query', { 
        sql: sql.substring(0, 200) + (sql.length > 200 ? '...' : ''),
        requestId: requestId || 'N/A', 
      });

      const startTime = Date.now();

      // Start query execution
      const startCommand = new StartQueryExecutionCommand({
        QueryString: sql,
        WorkGroup: this.config.workgroup,
        QueryExecutionContext: {
          Catalog: this.config.catalog,
          Database: this.config.database,
        },
        ResultConfiguration: {
          OutputLocation: this.config.outputLocation
        }
      });

      const startResult = await this.athenaClient.send(startCommand);
      const queryExecutionId = startResult.QueryExecutionId;

      if (!queryExecutionId) {
        throw new Error('Failed to start query execution');
      }

      this.logger.debug('Query started', {queryExecutionId});

      // Wait for query completion with timeout
      const endTime = Date.now() + (timeout || 30000); // Default 30 seconds
      let queryStatus = 'RUNNING';
      
      while (queryStatus === 'RUNNING' || queryStatus === 'QUEUED') {
        if (Date.now() > endTime) {
          throw new Error(`Query timeout after ${timeout}ms`);
        }

        await new Promise(resolve => setTimeout(resolve, 1000)); // Wait 1 second

        const getExecutionCommand = new GetQueryExecutionCommand({
          QueryExecutionId: queryExecutionId
        });

        const executionResult = await this.athenaClient.send(getExecutionCommand);
        queryStatus = executionResult.QueryExecution?.Status?.State || 'UNKNOWN';

        if (queryStatus === 'FAILED') {
          const reason = executionResult.QueryExecution?.Status?.StateChangeReason || 'Unknown error';
          throw new Error(`Query failed: ${reason}`);
        }

        if (queryStatus === 'CANCELLED') {
          throw new Error('Query was cancelled');
        }
      }

      this.logger.debug('Query completed', { queryExecutionId, status: queryStatus });

      // Get query results
      const getResultsCommandInput: any = {
        QueryExecutionId: queryExecutionId
      };
      
      // Only set MaxResults if maxRows is explicitly provided
      if (maxRows !== undefined) {
        getResultsCommandInput.MaxResults = maxRows;
      }
      
      const getResultsCommand = new GetQueryResultsCommand(getResultsCommandInput);

      const resultsResponse = await this.athenaClient.send(getResultsCommand);
      const executionTime = Date.now() - startTime;

      // Process results
      const resultSet = resultsResponse.ResultSet;
      if (!resultSet || !resultSet.Rows || resultSet.Rows.length === 0) {
        return {
          data: {
            type: 'error',
            title: 'No Result',
            message: 'Query executed successfully but returned no results'
          },
          metadata: {
            service: 'athena',
            requestId: requestId || 'N/A',
            timestamp: new Date().toISOString(),
            executionId: queryExecutionId,
            sqlExecutionTime: executionTime,
            rowCount: 0
          }
        };
      }

      // Extract column names from the first row (header)
      const headerRow = resultSet.Rows[0];
      if (!headerRow) {
        throw new Error('Invalid result set: missing header row');
      }
      const columns = headerRow.Data?.map(cell => cell.VarCharValue || '') || [];

      // Extract data rows (skip header)
      const dataRows = resultSet.Rows.slice(1);
      const rows = dataRows.map(row => {
        const rowData: Record<string, any> = {};
        row.Data?.forEach((cell, index) => {
          const columnName = columns[index];
          if (columnName) {
            rowData[columnName] = cell.VarCharValue || null;
          }
        });
        return rowData;
      });

      this.logger.info('Query executed successfully', {
        requestId: requestId || 'N/A',
        queryExecutionId,
        rowCount: rows.length,
        executionTimeMs: executionTime
      });

      const responseData: any = {
        type: 'table',
        title: 'Query Results',
        columns,
        rows,
        totalRows: rows.length,
        executionId: queryExecutionId
      };

      return {
        data: responseData,
        metadata: {
          service: 'athena',
          requestId: requestId || 'N/A',
          timestamp: new Date().toISOString(),
          executionId: queryExecutionId,
          sqlExecutionTime: executionTime,
          rowCount: rows.length
        }
      };

    } catch (error) {
      this.logger.error('Query execution failed', {
        requestId,
        error: error instanceof Error ? error.message : 'Unknown error',
        sql: sql.substring(0, 200) + (sql.length > 200 ? '...' : '')
      });

      throw error;
    }
  }

}

// Export singleton instance
export const athenaClient = new AthenaClientManager();