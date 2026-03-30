#!/usr/bin/env node

import { EmailGenerator } from './src/core/emailGenerator.js';
import { config, validateConfig } from './src/config/config.js';

function parseArguments() {
    const args = process.argv.slice(2);
    const options = {
        vertical: config.VERTICAL,
        freshStart: false,
        continue: false,
        retryFailed: false,
        strictness: null // Will use config default if not specified
    };

    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        switch (arg) {
            case '--vertical':
                options.vertical = args[i + 1];
                i++;
                break;
            case '--fresh-start':
                options.freshStart = true;
                break;
            case '--continue':
                options.continue = true;
                break;
            case '--retry-failed':
                options.retryFailed = true;
                break;
            case '--strictness':
                const strictnessValue = args[i + 1];
                if (!strictnessValue || !['high', 'moderate', 'low'].includes(strictnessValue.toLowerCase())) {
                    console.error(`❌ Invalid strictness value: ${strictnessValue || 'missing'}. Must be one of: high, moderate, low`);
                    process.exit(1);
                }
                options.strictness = strictnessValue.toLowerCase();
                i++;
                break;
            case '--help':
            case '-h':
                printHelp();
                process.exit(0);
                break;
            default:
                if (arg.startsWith('--')) {
                    console.error(`❌ Unknown option: ${arg}`);
                    process.exit(1);
                }
        }
    }

    return options;
}

function printHelp() {
    console.log(`
📧 Email Automate Browser - Cold Email Generation Tool

Usage: npm start [options]

Options:
  --vertical <type>      Business vertical for leads (default: realEstate)
  --fresh-start          Clear progress and start over
  --continue             Resume from last position (default behavior)
  --retry-failed         Retry all failed leads from previous runs
  --strictness <level>   Success strictness level: high|moderate|low (default: low)
                         • high: Stop immediately on any failure, no failed results in output
                         • moderate: Stop after 3 consecutive failures
                         • low: Never stop, continue regardless of failures
  --help, -h             Show this help message

Scripts:
  npm start              Run the application (default: low strictness)
  npm run fresh          Start with fresh progress
  npm run continue       Resume from last position
  npm run clean          Clear output directory
  npm run strict         Run with high strictness (stop on first failure)
  npm run moderate       Run with moderate strictness (stop after 3 consecutive failures)
  npm run lenient        Run with low strictness (never stop)

Examples:
  npm start --vertical realEstate --strictness high
  npm start --fresh-start --strictness moderate
  npm start --continue --strictness low
  npm start --retry-failed
  npm start --retry-failed --vertical realEstate

Environment Variables:
  CLAUDE_PROJECT_URL     Claude AI project URL (required)
  LEADS_API              API endpoint for leads (required)
  VERTICAL               Default business vertical
  BATCH_SIZE             Number of leads per batch (default: 3)
  WAIT_TIMEOUT           Response wait timeout in ms (default: 180000)
  MAX_RETRIES            Maximum retry attempts (default: 3)
  SUCCESS_STRICTNESS     Success strictness level (default: low)
  HEADLESS               Run browser in headless mode (default: false)
`);
}

async function main() {
    try {
        console.log('📧 Email Automate Browser v1.0.0');
        console.log('====================================\n');

        validateConfig();

        const options = parseArguments();
        config.VERTICAL = options.vertical;

        // Override config with command-line strictness if provided
        if (options.strictness) {
            config.SUCCESS_STRICTNESS = options.strictness;
        }

        console.log(`🎯 Vertical: ${options.vertical}`);
        console.log(`🔄 Mode: ${options.retryFailed ? 'Retry Failed Leads' : options.freshStart ? 'Fresh Start' : 'Continue'}`);
        console.log(`📏 Success Strictness: ${config.SUCCESS_STRICTNESS}`);
        console.log(`📊 Batch Size: ${config.BATCH_SIZE}`);
        console.log(`🌐 Claude URL: ${config.CLAUDE_PROJECT_URL}`);
        console.log(`📡 API URL: ${config.LEADS_API}/${options.vertical}\n`);

        const generator = new EmailGenerator(config);

        process.on('SIGINT', async () => {
            console.log('\n⚠️ Received SIGINT, cleaning up...');
            await generator.cleanup();
            process.exit(0);
        });

        process.on('SIGTERM', async () => {
            console.log('\n⚠️ Received SIGTERM, cleaning up...');
            await generator.cleanup();
            process.exit(0);
        });

        await generator.generateEmails({
            freshStart: options.freshStart,
            retryFailed: options.retryFailed
        });

        await generator.cleanup();
        console.log('\n✅ Process completed successfully');

    } catch (error) {
        console.error('\n❌ Fatal error:', error.message);
        if (process.env.NODE_ENV === 'development') {
            console.error(error.stack);
        }
        process.exit(1);
    }
}

main();