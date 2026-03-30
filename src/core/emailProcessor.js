import { BrowserService } from '../services/browserService.js';
import { FileUtils } from '../utils/fileUtils.js';

export class EmailProcessor {
    constructor(config) {
        this.config = config;
        this.browserService = new BrowserService(config);
        this.retryCount = 0;
        this.maxRetries = config.MAX_RETRIES;
        this.successStrictness = config.SUCCESS_STRICTNESS;
        this.consecutiveFailures = 0;
        this.jobTerminated = false;
    }

    async initialize() {
        await this.browserService.initialize();
        await this.browserService.navigateToClaudeProject();
    }

    async processBatch(leads, batchNumber, totalBatches) {
        console.log(`\n🔄 Processing batch ${batchNumber}/${totalBatches} with ${leads.length} leads`);
        console.log(`📏 Success strictness level: ${this.successStrictness}`);

        const results = [];
        const startTime = Date.now();

        try {
            // Check if job was terminated due to strictness
            if (this.jobTerminated) {
                console.log(`🛑 Job was terminated due to ${this.successStrictness} strictness - skipping batch ${batchNumber}`);
                return null; // Signal to stop processing
            }

            // For subsequent batches (not the first), reset page to Claude project URL
            if (batchNumber > 1) {
                console.log(`🔄 Resetting to Claude project URL for batch ${batchNumber}...`);
                await this.resetPageForNextBatch();
            }

            // Process each lead in the batch
            for (let i = 0; i < leads.length; i++) {
                const lead = leads[i];
                console.log(`\n📧 Processing lead ${i + 1}/${leads.length}: ${lead.name}`);

                // For first lead in subsequent batches, wait a bit for page to stabilize
                if (i === 0 && batchNumber > 1) {
                    console.log('⏱️ Waiting for page to stabilize...');
                    await this.delay(3000);
                }

                try {
                    const result = await this.processLead(lead);

                    // Check strictness before adding to results
                    const shouldTerminate = this.checkStrictnessTermination(result.success);

                    // For high strictness, don't add failed results to output
                    if (this.successStrictness === 'high' && !result.success) {
                        console.log(`🚫 High strictness: Not adding failed lead to results`);
                        if (shouldTerminate) {
                            console.log(`🛑 HIGH STRICTNESS: Job terminated due to failure on lead: ${lead.name}`);
                            this.jobTerminated = true;
                            return null; // Signal to stop processing completely
                        }
                        continue; // Skip adding to results but don't terminate yet
                    }

                    results.push({
                        leadID: lead.leadID,
                        name: lead.name,
                        email: lead.email,
                        success: result.success,
                        emailData: result.emailData,
                        error: result.error || null,
                        timestamp: new Date().toISOString()
                    });

                    if (result.success) {
                        console.log(`✅ Lead processed successfully: ${lead.name}`);
                    } else {
                        console.log(`⚠️ Lead failed: ${lead.name}`);
                    }

                    // Check if we should terminate due to strictness
                    if (shouldTerminate) {
                        if (this.successStrictness === 'high') {
                            console.log(`🛑 HIGH STRICTNESS: Job terminated due to failure on lead: ${lead.name}`);
                        } else if (this.successStrictness === 'moderate') {
                            console.log(`🛑 MODERATE STRICTNESS: Job terminated due to ${this.consecutiveFailures} consecutive failures`);
                        }
                        this.jobTerminated = true;
                        break; // Stop processing this batch
                    }

                } catch (error) {
                    console.error(`❌ Error processing lead ${lead.name}:`, error);

                    const failureResult = {
                        leadID: lead.leadID,
                        name: lead.name,
                        email: lead.email,
                        success: false,
                        emailData: null,
                        error: error.message,
                        timestamp: new Date().toISOString()
                    };

                    // Check strictness for exception failures
                    const shouldTerminate = this.checkStrictnessTermination(false);

                    // For high strictness, don't add failed results to output
                    if (this.successStrictness === 'high') {
                        console.log(`🚫 High strictness: Not adding failed lead to results`);
                        if (shouldTerminate) {
                            console.log(`🛑 HIGH STRICTNESS: Job terminated due to exception on lead: ${lead.name}`);
                            this.jobTerminated = true;
                            return null;
                        }
                        continue;
                    }

                    results.push(failureResult);

                    if (shouldTerminate) {
                        if (this.successStrictness === 'high') {
                            console.log(`🛑 HIGH STRICTNESS: Job terminated due to exception on lead: ${lead.name}`);
                        } else if (this.successStrictness === 'moderate') {
                            console.log(`🛑 MODERATE STRICTNESS: Job terminated due to ${this.consecutiveFailures} consecutive failures`);
                        }
                        this.jobTerminated = true;
                        break;
                    }
                }

                // Only continue with delays if not terminated
                if (!this.jobTerminated && i < leads.length - 1) {
                    await this.delay(2000);
                }
            }

            // If job was terminated during batch processing, signal to stop
            if (this.jobTerminated) {
                console.log(`🛑 Job terminated during batch ${batchNumber} - stopping processing`);
                return null; // Signal to stop processing
            }

            const processingTime = Date.now() - startTime;
            const batchResult = {
                batchNumber,
                timestamp: new Date().toISOString(),
                leads: leads.map(lead => ({
                    leadID: lead.leadID,
                    name: lead.name,
                    organization_name: lead.organization_name
                })),
                results,
                metadata: {
                    processingTime,
                    successCount: results.filter(r => r.success).length,
                    errorCount: results.filter(r => !r.success).length,
                    version: '1.0.0',
                    strictness: this.successStrictness,
                    consecutiveFailures: this.consecutiveFailures
                }
            };

            console.log(`✅ Batch ${batchNumber} completed in ${processingTime / 1000}s`);
            console.log(`📊 Success: ${results.filter(r => r.success).length}/${results.length} leads`);

            return batchResult;

        } catch (error) {
            console.error(`❌ Batch ${batchNumber} failed:`, error);
            throw error;
        }
    }

    async processLead(lead, leadRetryCount = 0) {
        try {
            const response = await this.browserService.submitQuery(lead);

            // Check if response is valid (not template placeholders, non-JSON responses, etc.)
            const shouldRetry = !response.success && leadRetryCount < this.maxRetries;
            const isNonJsonFailure = response.error && (
                response.error.includes('plain text instead of JSON') ||
                response.error.includes('template placeholders') ||
                response.error.includes('lacks required fields') ||
                response.error.includes('Could not extract valid JSON')
            );

            if (shouldRetry) {
                console.log(`⚠️ Lead ${lead.name}: Invalid response detected (retry ${leadRetryCount + 1}/${this.maxRetries})`);
                console.log(`🔄 Error: ${response.error || 'Unknown error'}`);

                if (isNonJsonFailure) {
                    console.log(`🔄 Non-JSON or placeholder response detected - performing page reset and retry`);
                } else {
                    console.log(`🔄 General response failure - performing page reset and retry`);
                }

                // Reset to fresh page state and retry
                await this.resetPageForNextBatch();
                await this.delay(3000);

                return this.processLead(lead, leadRetryCount + 1);
            }

            // Success or max retries reached
            if (leadRetryCount > 0) {
                if (response.success) {
                    console.log(`✅ Lead ${lead.name}: Succeeded after ${leadRetryCount} retries`);
                } else {
                    console.log(`❌ Lead ${lead.name}: Failed after ${this.maxRetries} retries (total attempts: ${leadRetryCount + 1})`);
                    if (isNonJsonFailure) {
                        console.log(`🚫 Final failure type: Non-JSON/placeholder response - marking as failed`);
                    }
                    // Ensure the response is marked as failed after max retries
                    response.success = false;
                    if (!response.error) {
                        response.error = `Failed after ${this.maxRetries} retries - unable to get valid JSON response`;
                    }
                }
            } else if (!response.success && isNonJsonFailure) {
                // First attempt failed with non-JSON response, mark appropriately
                console.log(`🚫 First attempt failed with non-JSON/placeholder response`);
            } else if (!response.success) {
                // First attempt failed with other error
                console.log(`🚫 First attempt failed: ${response.error || 'Unknown error'}`);
            }

            return response;

        } catch (error) {
            if (leadRetryCount < this.maxRetries) {
                console.log(`⚠️ Lead ${lead.name}: Error during processing (retry ${leadRetryCount + 1}/${this.maxRetries})`);
                console.log(`🔄 Error: ${error.message}`);

                await this.browserService.hardRefresh();
                await this.delay(3000);

                return this.processLead(lead, leadRetryCount + 1);
            } else {
                console.log(`❌ Lead ${lead.name}: Failed after ${this.maxRetries} retries due to errors`);
                throw error;
            }
        }
    }

    async resetPageForNextBatch() {
        try {
            console.log('🔄 Performing page reset for next batch...');

            // Navigate to fresh Claude project page
            await this.browserService.page.goto(this.config.CLAUDE_PROJECT_URL, {
                waitUntil: 'networkidle2',
                timeout: 45000
            });

            // Wait for page to stabilize
            await this.delay(3000);

            // Verify page is ready
            const pageState = await this.browserService.page.evaluate(() => {
                const currentUrl = window.location.href;
                const hasInput = document.querySelector('div[contenteditable="true"], textarea, [data-testid="chat-input"]');

                return {
                    url: currentUrl,
                    hasInput: !!hasInput,
                    readyState: document.readyState
                };
            });

            if (pageState.hasInput && pageState.readyState === 'complete') {
                console.log('✅ Page reset successful - ready for next batch');
            } else {
                console.log('⚠️ Page reset may not be complete, but continuing...');
                console.log('🔍 Page state:', {
                    hasInput: pageState.hasInput,
                    readyState: pageState.readyState,
                    url: pageState.url.substring(0, 80) + '...'
                });
            }

        } catch (error) {
            console.error('❌ Page reset failed:', error.message);
            console.log('⚠️ Continuing with current page state...');
        }
    }

    checkStrictnessTermination(success) {
        if (this.successStrictness === 'low') {
            // Low strictness: never terminate
            return false;
        }

        if (success) {
            // Reset consecutive failures on success
            this.consecutiveFailures = 0;
            return false;
        }

        // Handle failure based on strictness level
        if (this.successStrictness === 'high') {
            // High strictness: terminate immediately on any failure
            console.log(`📏 High strictness: Terminating job on first failure`);
            return true;
        }

        if (this.successStrictness === 'moderate') {
            // Moderate strictness: terminate after 3 consecutive failures
            this.consecutiveFailures++;
            console.log(`📏 Moderate strictness: Consecutive failures: ${this.consecutiveFailures}/3`);

            if (this.consecutiveFailures >= 3) {
                console.log(`📏 Moderate strictness: Reached 3 consecutive failures - terminating job`);
                return true;
            }
        }

        return false;
    }

    async delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    async cleanup() {
        await this.browserService.cleanup();
    }
}