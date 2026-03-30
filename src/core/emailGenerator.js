import { ApiService } from '../services/apiService.js';
import { AuthService } from '../services/authService.js';
import { EmailProcessor } from './emailProcessor.js';
import { FileUtils } from '../utils/fileUtils.js';
import { join } from 'path';

export class EmailGenerator {
    constructor(config) {
        this.config = config;
        this.apiService = new ApiService(config);
        this.authService = null;
        this.processor = null;
        this.isInitialized = false;
        this.vertical = config.VERTICAL;

        this.resultsFile = join(config.RESULTS_DIR, `${this.vertical}-emails.jsonl`);
        this.progressFile = join(config.LOGS_DIR, `${this.vertical}-progress.json`);
    }

    async initialize() {
        console.log('🚀 Initializing Email Generator...');

        console.log('🔍 Testing API connection...');
        const apiConnected = await this.apiService.testConnection(this.vertical);
        if (!apiConnected) {
            throw new Error(`❌ Cannot connect to API: ${this.config.LEADS_API}/${this.vertical}`);
        }
        console.log('✅ API connection successful');

        this.processor = new EmailProcessor(this.config);
        await this.processor.initialize();

        // Initialize authentication service
        this.authService = new AuthService(this.processor.browserService);

        // Handle authentication before proceeding
        try {
            await this.authService.ensureAuthenticated();
            console.log('✅ Authentication completed successfully');

            // Perform hard refresh after authentication to ensure clean page state
            console.log('🔄 Performing hard refresh after authentication for clean page state...');
            await this.performPostAuthHardRefresh();

        } catch (authError) {
            console.error('❌ Authentication failed:', authError.message);
            await this.authService.handleAuthenticationError();
        }

        this.isInitialized = true;
        console.log('✅ Email Generator initialized successfully');
    }

    async generateEmails(options = {}) {
        if (!this.isInitialized) {
            await this.initialize();
        }

        try {
            // Handle retry failed mode
            if (options.retryFailed) {
                return await this.retryFailedLeads();
            }

            console.log(`📊 Starting email generation for vertical: ${this.vertical}`);

            const progress = options.freshStart
                ? { batchNumber: 0, lastProcessedIndex: -1 }
                : await FileUtils.loadProgress(this.progressFile);

            console.log(`📈 Starting from batch ${progress.batchNumber + 1}`);

            const leads = await this.apiService.fetchLeads(this.vertical);

            if (leads.length === 0) {
                console.log('⚠️ No leads found to process');
                return;
            }

            const startIndex = progress.lastProcessedIndex + 1;
            const remainingLeads = leads.slice(startIndex);

            if (remainingLeads.length === 0) {
                console.log('✅ All leads have been processed');
                return;
            }

            console.log(`📊 Processing ${remainingLeads.length} remaining leads`);

            const totalBatches = Math.ceil(leads.length / this.config.BATCH_SIZE);
            let currentIndex = startIndex;
            let batchNumber = progress.batchNumber;

            console.log(`📊 Will process ${totalBatches} total batches`);

            while (currentIndex < leads.length) {
                const batchStart = currentIndex;
                const batchEnd = Math.min(currentIndex + this.config.BATCH_SIZE, leads.length);
                const batch = leads.slice(batchStart, batchEnd);

                batchNumber++;

                console.log(`\n📦 Batch ${batchNumber}/${totalBatches}: Processing leads ${batchStart + 1}-${batchEnd}`);

                try {
                    const batchResult = await this.processor.processBatch(batch, batchNumber, totalBatches);

                    // Check if job was terminated due to strictness
                    if (batchResult === null) {
                        console.log(`\n🛑 Job terminated due to ${this.config.SUCCESS_STRICTNESS} strictness`);
                        console.log(`📊 Processing stopped at batch ${batchNumber}/${totalBatches}`);
                        console.log(`📊 Processed ${currentIndex}/${leads.length} leads before termination`);

                        // Don't save progress when job is terminated due to strictness
                        console.log(`🚫 Not updating progress file due to job termination`);
                        return; // Exit the email generation process
                    }

                    // Only save results and progress if batch processing was successful
                    await FileUtils.saveJsonLines(this.resultsFile, batchResult);

                    const newProgress = {
                        batchNumber,
                        lastProcessedIndex: batchEnd - 1,
                        timestamp: new Date().toISOString(),
                        totalLeads: leads.length,
                        processedLeads: batchEnd,
                        successStrictness: this.config.SUCCESS_STRICTNESS
                    };

                    await FileUtils.saveProgress(this.progressFile, newProgress);

                    console.log(`✅ Batch ${batchNumber} saved successfully`);

                    currentIndex = batchEnd;

                    if (currentIndex < leads.length) {
                        console.log('⏳ Cooling down between batches...');
                        await this.delay(5000);
                    }

                } catch (error) {
                    console.error(`❌ Batch ${batchNumber} failed:`, error);

                    if (error.message.includes('rate limit') || error.message.includes('quota')) {
                        console.log('⏳ Rate limit detected, waiting longer...');
                        await this.delay(30000);
                        continue;
                    }

                    throw error;
                }
            }

            console.log('\n🎉 Email generation completed successfully!');
            console.log(`📊 Processed ${leads.length} leads in ${batchNumber} batches`);
            console.log(`📁 Results saved to: ${this.resultsFile}`);

            if (options.freshStart) {
                await FileUtils.clearProgress(this.progressFile);
            }

        } catch (error) {
            console.error('❌ Email generation failed:', error);
            throw error;
        }
    }

    async retryFailedLeads() {
        console.log('\n🔄 Starting failover process for failed leads...');

        // Check if results file exists
        if (!await FileUtils.fileExists(this.resultsFile)) {
            console.log('❌ No results file found. Please run the main job first.');
            return;
        }

        // Read existing results
        console.log('📖 Reading existing results...');
        const existingRecords = await FileUtils.readJsonLines(this.resultsFile);
        console.log(`📊 Found ${existingRecords.length} existing batch records`);

        // Extract failed leads
        const { failedLeads, failedLeadIds } = FileUtils.extractFailedLeads(existingRecords);

        if (failedLeads.length === 0) {
            console.log('🎉 No failed leads found! All emails were generated successfully.');
            return;
        }

        console.log(`🔍 Found ${failedLeads.length} failed leads to retry`);
        console.log(`📊 Failed lead IDs: ${Array.from(failedLeadIds).slice(0, 5).join(', ')}${failedLeadIds.size > 5 ? '...' : ''}`);

        // Create backup of original file
        const backupFile = `${this.resultsFile}.backup.${Date.now()}`;
        console.log(`💾 Creating backup: ${backupFile}`);
        await FileUtils.writeJsonLines(backupFile, existingRecords);

        // Reset processor state for clean retry
        console.log('🔄 Resetting processor state for retry...');
        this.processor.consecutiveFailures = 0;
        this.processor.jobTerminated = false;

        // Perform page reset to ensure clean state for retry
        console.log('🌐 Resetting browser page for retry process...');
        try {
            await this.processor.resetPageForNextBatch();
            console.log('✅ Page reset completed for retry');
        } catch (error) {
            console.log('⚠️ Page reset failed, but continuing with retry...');
        }

        // Initialize retry progress tracking
        const retryProgressFile = join(this.config.LOGS_DIR, `${this.vertical}-retry-progress.json`);
        let retryProgress = { batchNumber: 0, lastProcessedIndex: -1, startTime: new Date().toISOString() };

        // Process failed leads in batches
        const retryResults = [];
        const totalBatches = Math.ceil(failedLeads.length / this.config.BATCH_SIZE);
        let processedCount = 0;
        let successCount = 0;
        let stillFailedCount = 0;
        let currentIndex = 0;

        console.log(`\n🚀 Starting retry process with ${totalBatches} batch(es)...`);

        for (let batchIndex = 0; batchIndex < totalBatches; batchIndex++) {
            const batchStart = batchIndex * this.config.BATCH_SIZE;
            const batchEnd = Math.min(batchStart + this.config.BATCH_SIZE, failedLeads.length);
            const batch = failedLeads.slice(batchStart, batchEnd);
            const batchNumber = batchIndex + 1;

            console.log(`\n📦 Retry Batch ${batchNumber}/${totalBatches}: Processing ${batch.length} failed leads`);

            // Show progress details
            console.log(`📊 Progress: ${batchStart + 1}-${batchEnd} of ${failedLeads.length} failed leads`);
            console.log(`🎯 Current recovery rate: ${processedCount > 0 ? ((successCount / processedCount) * 100).toFixed(1) : 0}%`);

            try {
                // Convert failed leads back to the format expected by processor
                // Include organization_name for proper batching
                const leadsForProcessor = batch.map(lead => ({
                    leadID: lead.leadID,
                    name: lead.name,
                    email: lead.email,
                    organization_name: lead.organization_name || 'Unknown' // Add fallback
                }));

                // Use the same processor pipeline as original processing
                const batchResult = await this.processor.processBatch(
                    leadsForProcessor,
                    `retry-${batchNumber}`,
                    totalBatches
                );

                if (batchResult === null) {
                    console.log(`\n🛑 Retry batch ${batchNumber} terminated due to ${this.config.SUCCESS_STRICTNESS} strictness`);
                    break;
                }

                // Save retry batch result immediately (same as original pipeline)
                const retryFilePath = join(this.config.RESULTS_DIR, `${this.vertical}-retry-results.jsonl`);
                await FileUtils.saveJsonLines(retryFilePath, batchResult);

                retryResults.push(batchResult);

                // Count successes and failures in this batch
                const batchSuccesses = batchResult.results?.filter(r => r.success === true).length || 0;
                const batchFailures = batchResult.results?.filter(r => r.success === false).length || 0;

                processedCount += batch.length;
                successCount += batchSuccesses;
                stillFailedCount += batchFailures;
                currentIndex = batchEnd;

                // Save retry progress
                retryProgress = {
                    batchNumber,
                    lastProcessedIndex: currentIndex - 1,
                    timestamp: new Date().toISOString(),
                    totalFailedLeads: failedLeads.length,
                    processedFailedLeads: currentIndex,
                    successCount,
                    stillFailedCount,
                    recoveryRate: ((successCount / processedCount) * 100).toFixed(1)
                };
                await FileUtils.saveProgress(retryProgressFile, retryProgress);

                console.log(`✅ Retry Batch ${batchNumber} completed: ${batchSuccesses} succeeded, ${batchFailures} still failed`);
                console.log(`📊 Running totals: ${successCount} recovered, ${stillFailedCount} still failed, ${((successCount / processedCount) * 100).toFixed(1)}% recovery rate`);

                // Add URL navigation after each batch (like you requested)
                if (batchIndex < totalBatches - 1) {
                    console.log('🌐 Navigating to fresh Claude page for next retry batch...');
                    await this.processor.resetPageForNextBatch();
                    console.log('⏳ Cooling down between retry batches...');
                    await this.delay(5000);
                }

            } catch (error) {
                console.error(`❌ Retry Batch ${batchNumber} failed:`, error);

                if (error.message.includes('rate limit') || error.message.includes('quota')) {
                    console.log('⏳ Rate limit detected during retry, waiting longer...');
                    await this.delay(30000);
                    batchIndex--; // Retry this batch
                    continue;
                }

                throw error;
            }
        }

        if (retryResults.length === 0) {
            console.log('❌ No retry results to save');
            return;
        }

        // Clear retry progress since we're done
        await FileUtils.clearProgress(retryProgressFile);

        // Update original records with retry results
        console.log('\n🔄 Updating original results with retry data...');
        const updatedRecords = FileUtils.updateRecordsWithRetryResults(existingRecords, retryResults);

        // Write updated results back to the same file (replaces entire file)
        console.log(`📁 Saving updated results to: ${this.resultsFile}`);
        await FileUtils.writeJsonLines(this.resultsFile, updatedRecords);

        // Clean up retry results file since we've merged the data
        const retryFilePath = join(this.config.RESULTS_DIR, `${this.vertical}-retry-results.jsonl`);
        try {
            await FileUtils.clearProgress(retryFilePath);
            console.log(`🧹 Cleaned up temporary retry file: ${retryFilePath}`);
        } catch (error) {
            console.log('⚠️ Could not clean up retry file (this is OK)');
        }

        console.log('\n🎉 Failover process completed!');
        console.log(`📊 Summary:`);
        console.log(`   • Total failed leads processed: ${processedCount}`);
        console.log(`   • Successfully recovered: ${successCount}`);
        console.log(`   • Still failed: ${stillFailedCount}`);
        console.log(`   • Recovery rate: ${((successCount / processedCount) * 100).toFixed(1)}%`);
        console.log(`📁 Updated results saved to: ${this.resultsFile}`);
        console.log(`💾 Backup saved to: ${backupFile}`);
        console.log(`📊 Retry progress was tracked in: ${retryProgressFile} (now cleared)`);
    }

    async performPostAuthHardRefresh() {
        try {
            console.log('🌐 Navigating to Claude project page...');
            await this.processor.browserService.page.goto(this.config.CLAUDE_PROJECT_URL, {
                waitUntil: 'domcontentloaded',
                timeout: 30000
            });

            console.log('🔄 Executing hard refresh (Ctrl+Shift+R)...');
            await this.processor.browserService.page.keyboard.down('Control');
            await this.processor.browserService.page.keyboard.down('Shift');
            await this.processor.browserService.page.keyboard.press('r');
            await this.processor.browserService.page.keyboard.up('Shift');
            await this.processor.browserService.page.keyboard.up('Control');

            // Wait and poll for page readiness
            let pollAttempts = 0;
            const maxPollAttempts = 12; // 12 attempts = 6 seconds
            let pageReady = false;

            while (pollAttempts < maxPollAttempts && !pageReady) {
                pollAttempts++;
                await new Promise(resolve => setTimeout(resolve, 500));

                try {
                    const pollState = await this.processor.browserService.page.evaluate(() => {
                        return {
                            readyState: document.readyState,
                            hasBody: !!document.body
                        };
                    });

                    if (pollState.readyState === 'complete' && pollState.hasBody) {
                        pageReady = true;
                    }
                } catch (pollError) {
                    // Continue polling on errors
                }
            }

            // Stabilization wait
            console.log('⏱️ Stabilization wait after hard refresh...');
            await new Promise(resolve => setTimeout(resolve, 3000));

            // Verify page state
            const pageState = await this.processor.browserService.page.evaluate(() => {
                try {
                    const contentEditable = document.querySelector('div[contenteditable="true"]');
                    const textarea = document.querySelector('textarea');
                    const anyInput = contentEditable || textarea;

                    return {
                        hasContentEditable: !!contentEditable,
                        hasTextarea: !!textarea,
                        inputSelector: anyInput ? (anyInput.tagName.toLowerCase() + (anyInput.id ? '#' + anyInput.id : '')) : null,
                        inputPlaceholder: anyInput?.placeholder || '',
                        pageTitle: document.title || 'No title',
                        url: window.location.href || 'No URL',
                        readyState: document.readyState,
                        bodyExists: !!document.body
                    };
                } catch (evalError) {
                    return {
                        error: evalError.message,
                        hasContentEditable: false,
                        hasTextarea: false,
                        readyState: 'unknown',
                        bodyExists: false
                    };
                }
            });

            if (pageState.error) {
                throw new Error(`Page evaluation failed: ${pageState.error}`);
            }

            if (!pageState.hasContentEditable && !pageState.hasTextarea) {
                if (pageState.bodyExists && pageState.readyState === 'complete') {
                    console.log('⚠️ No input field found but page seems loaded - continuing anyway');
                } else {
                    throw new Error(`No input field found after post-auth hard refresh`);
                }
            }

            console.log('✅ Post-authentication hard refresh completed successfully');

        } catch (error) {
            console.error('❌ Post-authentication hard refresh failed:', error.message);
            console.log('⚠️ Continuing with current page state...');
            // Don't throw error here - continue with current page state
        }
    }

    async delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    async cleanup() {
        if (this.processor) {
            await this.processor.cleanup();
        }
        console.log('🧹 Email Generator cleanup completed');
    }
}