# Email Automate Browser

A Node.js browser automation tool for generating personalized cold emails using Claude AI. This tool fetches lead data from a local API and uses Claude AI to generate customized email content based on lead information.

## Features

- **Automated Lead Processing**: Fetches leads from local API endpoint
- **Claude AI Integration**: Uses Claude AI to generate personalized cold emails
- **Browser Automation**: Uses Puppeteer for reliable web automation
- **Batch Processing**: Processes leads in configurable batches
- **Progress Tracking**: Resume from where you left off
- **Error Recovery**: Built-in retry logic and error handling
- **Stealth Mode**: Anti-detection browser configuration

## Installation

1. Clone or copy the project to your desired location
2. Install dependencies:
```bash
npm install
```

3. Configure environment variables by editing `.env`:
```bash
# Claude AI Configuration
CLAUDE_PROJECT_URL=https://claude.ai/project/019c7f0b-e224-7775-886c-60d9577b6396

# API Configuration
LEADS_API=http://localhost:3001/api
VERTICAL=realEstate

# Processing Settings
BATCH_SIZE=3
WAIT_TIMEOUT=180000
MAX_RETRIES=3

# Browser Configuration
HEADLESS=false
BROWSER_EXECUTABLE_PATH=/Applications/Google Chrome.app/Contents/MacOS/Google Chrome
```

## Usage

### Basic Commands

```bash
# Start email generation
npm start

# Start with fresh progress (clear previous state)
npm run fresh

# Continue from last position (default behavior)
npm run continue

# Clean output directory
npm run clean
```

### Command Line Options

```bash
# Specify different vertical
npm start -- --vertical realEstate

# Force fresh start
npm start -- --fresh-start

# Resume processing
npm start -- --continue

# Show help
npm start -- --help
```

## API Data Format

The tool expects lead data from `localhost:3001/api/<VERTICAL>` in this format:

```json
{
  "created_at": "2026-02-23T03:58:06.377Z",
  "updated_at": "2026-02-23T03:58:06.377Z",
  "type": "realEstate",
  "id": "54a113bc69702d35d22d7a00",
  "avi_level": "Medium",
  "avi_reasoning": "Role relevance: As Marketing Effectiveness Director...",
  "leadID": "54a113bc69702d35d22d7a00",
  "email": "example@company.com",
  "name": "John Doe",
  "title": "Marketing Director",
  "location": "San Francisco, California, United States",
  "organization_name": "Company Name",
  "linkedin_url": "http://www.linkedin.com/in/johndoe",
  "personal_email": "john@company.com",
  "email_reach_out": "no",
  "linkedin_reach_out": "no",
  "status": "",
  "is_connected": "",
  "has_replied": "",
  "_id": "54a113bc69702d35d22d7a00",
  "_rev": "1-b82fba31f101874aec5d90c7ffbad894"
}
```

## Output

Results are saved in JSON Lines format:
- **Results**: `output/results/<vertical>-emails.jsonl`
- **Progress**: `output/logs/<vertical>-progress.json`

### Sample Output Format

```json
{
  "batchNumber": 1,
  "timestamp": "2026-02-26T10:30:00.000Z",
  "leads": [{"leadID": "...", "name": "...", "organization_name": "..."}],
  "results": [
    {
      "leadID": "54a113bc69702d35d22d7a00",
      "name": "John Doe",
      "email": "john@company.com",
      "success": true,
      "emailData": {
        "subject": "Streamline Your Marketing Attribution Data",
        "body": "Hi John,\\n\\nI noticed your role as Marketing Effectiveness Director...",
        "leadID": "54a113bc69702d35d22d7a00"
      },
      "error": null,
      "timestamp": "2026-02-26T10:30:15.000Z"
    }
  ],
  "metadata": {
    "processingTime": 45000,
    "successCount": 1,
    "errorCount": 0,
    "version": "1.0.0"
  }
}
```

## Configuration

### Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `CLAUDE_PROJECT_URL` | Claude AI project URL | Required |
| `LEADS_API` | API endpoint base URL | Required |
| `VERTICAL` | Business vertical for leads | `realEstate` |
| `BATCH_SIZE` | Leads per batch | `3` |
| `WAIT_TIMEOUT` | Response wait timeout (ms) | `180000` |
| `MAX_RETRIES` | Maximum retry attempts | `3` |
| `HEADLESS` | Run browser in headless mode | `false` |
| `BROWSER_EXECUTABLE_PATH` | Custom browser path | System default |

## Error Handling

The tool includes comprehensive error handling:
- **API Errors**: Validates API connection before processing
- **Browser Errors**: Automatic page refresh and retry logic
- **Rate Limiting**: Detects and handles rate limits with backoff
- **Progress Recovery**: Resume from any point if interrupted

## Troubleshooting

### Common Issues

1. **API Connection Failed**
   - Verify the API server is running on localhost:3001
   - Check the LEADS_API configuration
   - Ensure the endpoint `/api/<vertical>` returns valid JSON

2. **Browser Automation Issues**
   - Try running in non-headless mode (`HEADLESS=false`)
   - Check if Chrome/browser is properly installed
   - Verify the CLAUDE_PROJECT_URL is accessible

3. **Claude AI Integration**
   - Ensure you're logged into Claude AI in the browser
   - Verify the project URL is correct
   - Check if Claude AI is responsive (not rate limited)

### Debug Mode

Set `NODE_ENV=development` for detailed error stack traces:
```bash
NODE_ENV=development npm start
```

## Architecture

The project follows a modular architecture:
- **Core**: Business logic (EmailGenerator, EmailProcessor)
- **Services**: External integrations (ApiService, BrowserService)
- **Utils**: Utility functions (FileUtils)
- **Config**: Configuration management

## License

MIT License - see LICENSE file for details.