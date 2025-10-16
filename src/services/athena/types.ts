/**
 * Athena Service Types
 */

/**
 * Query request args
 */
export interface QueryAthenaArgs{
  sql: string;
  maxRows?: number;
}

export interface AthenaConfiguration {
  region: string;
  database: string;
  catalog: string;
  workgroup: string;
  outputLocation: string;
  maxRetries?: number;
  timeout?: number;
}

export interface QueryOptions {
  maxRows?: number;
  timeout?: number;
  useCache?: boolean;
  maxTables?: number;
}

export interface QueryExecutionResult {
  result: any;
  executionId: string;
  fromCache: boolean;
  metadata?: {
    database: string;
    sql: string;
  };
}

export interface ParsedQueryResult {
  rows: any[];
  rowCount: number;
  executionId: string;
  metadata: {
    database: string;
    sql: string;
  };
}

export interface BusinessKeywords {
  [category: string]: string[];
}

export interface SchemaInfo {
  tables: Array<{
    name: string;
    schema: string;
    database: string;
    columns: Array<{
      name: string;
      type: string;
      nullable: boolean;
      comment?: string;
    }>;
  }>;
}

/**
 * Schema Learning and Context Types
 */
export interface DatabaseSchema {
  lastUpdated: number;
  tables: Map<string, TableSchema>;
  keywordMappings: KeywordMappings;
}

export interface TableSchema {
  tableName: string;
  database: string;
  schema: string;
  columns: ColumnInfo[];
  relationships: TableRelationship[];
  businessContext: BusinessContext;
  lastUpdated: number;
  sampleData?: Record<string, any>[];
}

export interface ColumnInfo {
  name: string;
  dataType: string;
  isNullable: boolean;
  comment?: string;
  businessMeaning?: string;
  possibleValues?: string[];
  statistics?: ColumnStatistics;
  keywords: string[];
}

export interface ColumnStatistics {
  distinctCount?: number;
  minValue?: any;
  maxValue?: any;
  avgLength?: number;
  commonValues?: Array<{ value: any; frequency: number }>;
}

export interface TableRelationship {
  relatedTable: string;
  relationship: 'foreign_key' | 'one_to_many' | 'many_to_many' | 'related';
  description?: string;
}

export interface BusinessContext {
  purpose: string;
  keywords: string[];
  synonyms: string[];
  commonQueries: string[];
}

export interface KeywordMappings {
  tableKeywords: Map<string, string[]>; // keyword -> table names
  columnKeywords: Map<string, Array<{ table: string; column: string }>>;
}



export interface QueryIntent {
  operation: 'select' | 'count' | 'aggregate' | 'explore' | 'describe';
  targetTables: Array<{ table: string; reason: string }>;
  targetColumns: Array<{ table: string; column: string; reason: string }>;
  filters: Array<{ column: string; operator: string; value: any }>;
  groupBy?: string[];
  orderBy?: Array<{ column: string; direction: 'ASC' | 'DESC' }>;
  uncertainties: string[];
}

export interface SchemaDiscoveryResult {
  queries: string[];
  intent: QueryIntent;
  reasoning: string[];
  needsMoreInfo: boolean;
  suggestedQueries?: string[];
}
export interface ToolHandlerContext {
  config: any;
  defaultTimeout: number;
  updateMetrics: (success: boolean, responseTime: number) => void;
}