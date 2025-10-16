import { Logger } from "../../utils/logger";
import { athenaClient } from "./client";
import { QueryAthenaArgs, ToolHandlerContext } from "./types";
import { ToolResponse, QueryResponseMetadata } from "../../types/mcp";

async function handleQueryAthenaTool(args: QueryAthenaArgs, handlerContext: ToolHandlerContext, requestId: string, logger: Logger): Promise<ToolResponse> {
    const { defaultTimeout, updateMetrics } = handlerContext;
    const startTime = Date.now();

    try {
        const {sql, maxRows} = args;

        if (!sql || typeof sql !== 'string') {
            throw new Error('sql parameter is required and must be a string');
        }

        logger.info(`Processing 'query_athena' request`, {
            requestId,
            sql,
            maxRows: maxRows || 'no limit',
        })

        const result = await athenaClient.executeQuery(sql, maxRows, requestId, defaultTimeout);
        const responseTime = Date.now() - startTime;
        updateMetrics(true, responseTime);

        logger.info('Athena query completed successfully', {
            requestId,
            responseTime: `${responseTime}ms`
        });

        return {
            content: [
                {
                type: 'text',
                text: `Query executed successfully. SQL:\n\n\`\`\`sql\n${sql}\n\`\`\`\n\nQuery completed in ${responseTime}ms.`
                },
                {
                type: 'text', 
                text: `Results: ${result.data?.type === 'table' ? result.data.totalRows : 'N/A'} rows returned.`
                }
            ],
            isError: false,
            data: result.data,
            metadata: result.metadata
        }
    } catch (error) {
        const responseTime = Date.now() - startTime;
        updateMetrics(false, responseTime);

        const errorMessage = error instanceof Error ? error.message : 'Unknown error occured';
        logger.error('Athena query failed', { requestId, error: errorMessage});

        const errorMetadata: QueryResponseMetadata = {
            requestId,
            timestamp: new Date().toISOString(),
            errorMessage,
            sql: args.sql
        };

        return {
            content: [
                {
                type: 'text',
                text: `❌ Query execution failed: ${errorMessage}`
                },
                {
                type: 'text',
                text: `Request ID: ${requestId}\nService: athena\nTimestamp: ${new Date().toISOString()}`
                }
            ],
            isError: true,
            metadata: errorMetadata
        }
    }
}

export const toolHandlers = {
    "query_athena": handleQueryAthenaTool,
};