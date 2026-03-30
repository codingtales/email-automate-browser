import { promises as fs } from 'fs';
import { dirname } from 'path';

export class FileUtils {
    static async ensureDirectoryExists(filePath) {
        try {
            const dir = dirname(filePath);
            await fs.mkdir(dir, { recursive: true });
        } catch (error) {
            console.error('❌ Failed to create directory:', error);
        }
    }

    static async saveJsonLines(filePath, data) {
        try {
            await this.ensureDirectoryExists(filePath);
            const jsonLine = JSON.stringify(data) + '\n';
            await fs.appendFile(filePath, jsonLine, 'utf8');
            console.log(`💾 Data saved to: ${filePath}`);
        } catch (error) {
            console.error('❌ Failed to save JSON lines:', error);
            throw error;
        }
    }

    static async saveProgress(filePath, progress) {
        try {
            await this.ensureDirectoryExists(filePath);
            await fs.writeFile(filePath, JSON.stringify(progress, null, 2), 'utf8');
            console.log(`📊 Progress saved: ${progress.batchNumber}`);
        } catch (error) {
            console.error('❌ Failed to save progress:', error);
            throw error;
        }
    }

    static async loadProgress(filePath) {
        try {
            const data = await fs.readFile(filePath, 'utf8');
            const progress = JSON.parse(data);
            console.log(`📊 Progress loaded: batch ${progress.batchNumber}`);
            return progress;
        } catch (error) {
            console.log('📊 No previous progress found, starting fresh');
            return { batchNumber: 0, lastProcessedIndex: -1 };
        }
    }

    static async clearProgress(filePath) {
        try {
            await fs.unlink(filePath);
            console.log('🧹 Progress cleared');
        } catch (error) {
            console.log('🧹 No progress file to clear');
        }
    }

    static async fileExists(filePath) {
        try {
            await fs.access(filePath);
            return true;
        } catch {
            return false;
        }
    }

    static async readJsonLines(filePath) {
        try {
            const data = await fs.readFile(filePath, 'utf8');
            const lines = data.trim().split('\n').filter(line => line.trim());
            return lines.map(line => JSON.parse(line));
        } catch (error) {
            console.error('❌ Failed to read JSON lines:', error);
            throw error;
        }
    }

    static async writeJsonLines(filePath, records) {
        try {
            await this.ensureDirectoryExists(filePath);
            const data = records.map(record => JSON.stringify(record)).join('\n') + '\n';
            await fs.writeFile(filePath, data, 'utf8');
            console.log(`💾 ${records.length} records written to: ${filePath}`);
        } catch (error) {
            console.error('❌ Failed to write JSON lines:', error);
            throw error;
        }
    }

    static extractFailedLeads(records) {
        const failedLeads = [];
        const failedLeadIds = new Set();

        for (const record of records) {
            if (record.results) {
                for (const result of record.results) {
                    if (result.success === false) {
                        // Find corresponding lead in the batch to get organization_name
                        const leadInBatch = record.leads?.find(l => l.leadID === result.leadID);

                        failedLeads.push({
                            leadID: result.leadID,
                            name: result.name,
                            email: result.email,
                            organization_name: leadInBatch?.organization_name || 'Unknown',
                            originalBatchNumber: record.batchNumber,
                            originalTimestamp: record.timestamp,
                            error: result.error
                        });
                        failedLeadIds.add(result.leadID);
                    }
                }
            }
        }

        return { failedLeads, failedLeadIds };
    }

    static updateRecordsWithRetryResults(records, retryResults) {
        const retryMap = new Map();

        // Build retry results map
        for (const retryBatch of retryResults) {
            if (retryBatch.results) {
                for (const result of retryBatch.results) {
                    retryMap.set(result.leadID, result);
                }
            }
        }

        // Update original records
        for (const record of records) {
            if (record.results) {
                for (const result of record.results) {
                    const retryResult = retryMap.get(result.leadID);
                    if (retryResult && result.success === false) {
                        // Update the failed result with retry data
                        Object.assign(result, {
                            success: retryResult.success,
                            emailData: retryResult.emailData,
                            error: retryResult.error,
                            timestamp: retryResult.timestamp,
                            retryTimestamp: retryResult.timestamp,
                            originalError: result.error
                        });
                    }
                }
            }
        }

        return records;
    }
}