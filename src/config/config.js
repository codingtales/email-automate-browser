import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

dotenv.config({ path: join(__dirname, '../../.env') });

export const config = {
    // Claude AI Configuration
    CLAUDE_PROJECT_URL: process.env.CLAUDE_PROJECT_URL,

    // API Configuration
    LEADS_API: process.env.LEADS_API,
    VERTICAL: process.env.VERTICAL || 'realEstate',

    // Processing Settings
    BATCH_SIZE: parseInt(process.env.BATCH_SIZE) || 3,
    WAIT_TIMEOUT: parseInt(process.env.WAIT_TIMEOUT) || 180000,
    MAX_RETRIES: parseInt(process.env.MAX_RETRIES) || 3,
    SUCCESS_STRICTNESS: (process.env.SUCCESS_STRICTNESS || 'low').toLowerCase(),

    // Browser Configuration
    HEADLESS: process.env.HEADLESS === 'true',
    BROWSER_EXECUTABLE_PATH: process.env.BROWSER_EXECUTABLE_PATH,

    // Output Configuration
    OUTPUT_DIR: join(__dirname, '../../output'),
    RESULTS_DIR: join(__dirname, '../../output/results'),
    LOGS_DIR: join(__dirname, '../../output/logs')
};

export function validateConfig() {
    const required = [
        'CLAUDE_PROJECT_URL',
        'LEADS_API'
    ];

    const missing = required.filter(key => !config[key]);

    if (missing.length > 0) {
        throw new Error(`Missing required configuration: ${missing.join(', ')}`);
    }

    // Validate SUCCESS_STRICTNESS
    const validStrictness = ['high', 'moderate', 'low'];
    if (!validStrictness.includes(config.SUCCESS_STRICTNESS)) {
        throw new Error(`Invalid SUCCESS_STRICTNESS: ${config.SUCCESS_STRICTNESS}. Must be one of: ${validStrictness.join(', ')}`);
    }
}