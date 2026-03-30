import puppeteer from 'puppeteer-extra';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';

puppeteer.use(StealthPlugin());

export class BrowserService {
    constructor(config) {
        this.config = config;
        this.browser = null;
        this.page = null;
        this.isInitialized = false;
    }

    async initialize() {
        try {
            console.log('🚀 Launching browser...');

            const browserArgs = [
                '--no-first-run',
                '--no-default-browser-check',
                '--disable-blink-features=AutomationControlled',
                '--disable-web-security',
                '--disable-features=VizDisplayCompositor'
            ];

            // First attempt: try with user data directory for persistent login
            try {
                const userDataDir = `${process.env.HOME}/Library/Application Support/Comet`;

                this.browser = await puppeteer.launch({
                    headless: this.config.HEADLESS,
                    executablePath: this.config.BROWSER_EXECUTABLE_PATH,
                    userDataDir: userDataDir,
                    args: browserArgs,
                    defaultViewport: null
                });
                console.log('✅ Browser launched with existing user profile');
            } catch (userDataError) {
                console.log('⚠️ Failed to launch with user data directory:', userDataError.message);
                console.log('🔄 Trying fallback mode without user data directory...');

                // Fallback: launch without user data directory
                this.browser = await puppeteer.launch({
                    headless: this.config.HEADLESS,
                    executablePath: this.config.BROWSER_EXECUTABLE_PATH,
                    args: [
                        ...browserArgs,
                        '--no-first-run',
                        '--no-default-browser-check'
                    ],
                    defaultViewport: null
                });
                console.log('⚠️ Browser launched in fresh session mode (you may need to login)');
            }

            this.page = await this.browser.newPage();

            await this.page.setExtraHTTPHeaders({
                'Accept-Language': 'en-US,en;q=0.9'
            });

            await this.page.setUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36');

            await this.page.evaluateOnNewDocument(() => {
                delete window.navigator.webdriver;
            });

            console.log('✅ Browser initialized successfully');
            this.isInitialized = true;
            return true;
        } catch (error) {
            console.error('❌ Browser initialization failed:', error);
            console.error('Debug info:', {
                executablePath: this.config.BROWSER_EXECUTABLE_PATH,
                headless: this.config.HEADLESS
            });
            throw error;
        }
    }

    async navigateToClaudeProject() {
        try {
            console.log('🌐 Navigating to Claude project...');

            await this.page.goto(this.config.CLAUDE_PROJECT_URL, {
                waitUntil: 'networkidle2',
                timeout: 60000
            });

            // Don't immediately require the input field, as auth might be needed first
            try {
                await this.page.waitForSelector('div[contenteditable="true"], textarea, [data-testid="chat-input"]', { timeout: 10000 });
                console.log('✅ Claude project page loaded successfully');
            } catch (selectorError) {
                console.log('⚠️ Chat input not immediately available - authentication may be required');
                // Don't throw error here, let auth service handle it
            }

            return true;
        } catch (error) {
            console.error('❌ Navigation failed:', error);
            throw new Error(`Navigation failed: ${error.message}`);
        }
    }

    async findInputField() {
        const selectors = [
            'div[contenteditable="true"]',
            'textarea[placeholder*="Message"]',
            'textarea[placeholder*="Ask"]',
            'div[role="textbox"]',
            '.ProseMirror',
            '[data-testid="chat-input"]',
            'textarea',
            'input[type="text"]'
        ];

        for (const selector of selectors) {
            try {
                await this.page.waitForSelector(selector, { timeout: 5000 });
                console.log(`📝 Found input field with selector: ${selector}`);
                return selector;
            } catch (error) {
                continue;
            }
        }

        throw new Error('❌ Could not find input field');
    }

    async submitQuery(leadData) {
        try {
            console.log(`📝 Submitting query for lead: ${leadData.name}`);

            const query = this.buildEmailPrompt(leadData);
            console.log('🔍 Query:', query.substring(0, 100) + '...');

            // Store lead data for later use in extraction
            this.currentLead = leadData;

            const inputSelector = await this.findInputField();

            await this.page.click(inputSelector);
            await this.delay(500);

            await this.page.focus(inputSelector);
            await this.delay(500);

            if (inputSelector.includes('contenteditable')) {
                await this.page.evaluate((selector, text) => {
                    const element = document.querySelector(selector);
                    element.innerHTML = '';
                    element.innerText = text;
                }, inputSelector, query);
            } else {
                await this.page.evaluate((selector) => {
                    const element = document.querySelector(selector);
                    element.value = '';
                }, inputSelector);

                await this.page.type(inputSelector, query, { delay: 10 });
            }

            await this.delay(1000);

            try {
                await this.page.keyboard.press('Enter');
                console.log('📤 Query submitted with Enter key');
            } catch (error) {
                const submitButton = await this.page.$('[data-testid="send-button"], button[type="submit"], button:has(svg)');
                if (submitButton) {
                    await submitButton.click();
                    console.log('📤 Query submitted with button click');
                } else {
                    throw new Error('Could not submit query');
                }
            }

            return await this.waitForResponse();
        } catch (error) {
            console.error('❌ Query submission failed:', error);
            throw error;
        }
    }

    buildEmailPrompt(leadData) {
        return `Generate a cold email for the following lead data:

Type: ${leadData.type}
AVI Level: ${leadData.avi_level}
Name: ${leadData.name}
Title: ${leadData.title}
Company: ${leadData.organization_name}
Location: ${leadData.location}
Email: ${leadData.email}

AVI Reasoning: ${leadData.avi_reasoning}

Please create a personalized cold email that:
1. Is professional and engaging
2. References their role and company specifically
3. Addresses their potential pain points based on the AVI reasoning
4. Includes a clear call to action
5. Is concise (under 150 words)

Format the response as a JSON object with the following structure:
{
  "lead_id": "${leadData.leadID}",
  "email": "${leadData.email}",
  "pain_point": "specific pain point identified",
  "business_cost": "business cost/impact",
  "reasoning_source": "source of reasoning",
  "email_subject": "personalized email subject line",
  "email_body": "personalized email body content"
}`;
    }

    async waitForResponse() {
        try {
            console.log('⏳ Waiting for Claude response...');

            // Wait for content generation to complete
            await this.waitForContentGeneration();

            // Extract results like lead-automate-browser does
            return await this.extractResults();
        } catch (error) {
            console.error('❌ Response waiting failed:', error);
            throw error;
        }
    }

    async waitForContentGeneration() {
        try {
            console.log('⏳ Waiting for content generation to complete...');

            let lastContentLength = 0;
            let stableCount = 0;
            let hasSeenAnyJson = false;
            const startTime = Date.now();

            // Gradual waiting strategy
            const waitPhases = [
                { duration: 2000, name: "Initial check", checkInterval: 2000 },      // 2 seconds - quick check
                { duration: 10000, name: "Thinking phase", checkInterval: 2000 },    // Wait 10 more seconds for JSON to start
                { duration: 30000, name: "Generation phase", checkInterval: 2000 }   // Wait 30 more seconds for generation
            ];

            let currentPhaseIndex = 0;
            let phaseStartTime = startTime;

            console.log(`🔄 Phase 1: ${waitPhases[0].name} (${waitPhases[0].duration / 1000}s)`);

            while (currentPhaseIndex < waitPhases.length) {
                const currentPhase = waitPhases[currentPhaseIndex];
                const timeInCurrentPhase = Date.now() - phaseStartTime;

                // Get current content length and check for JSON indicators
                const contentInfo = await this.page.evaluate(() => {
                    const bodyText = document.body.innerText;
                    const hasJsonBraces = bodyText.includes('{') && bodyText.includes('}');
                    const hasJsonArray = bodyText.includes('[') && bodyText.includes(']');
                    const hasAnyJson = hasJsonBraces || hasJsonArray;

                    // Look for thinking indicators
                    const isThinking = bodyText.toLowerCase().includes('thinking') ||
                                      bodyText.includes('...') ||
                                      document.querySelector('[data-testid*="thinking"], .thinking, .loading');

                    return {
                        length: bodyText.length,
                        hasJsonContent: hasAnyJson,
                        hasCompleteJson: hasJsonBraces && hasJsonArray,
                        jsonBlockCount: document.querySelectorAll('pre code, code, [data-testid*="copy"]').length,
                        isThinking: !!isThinking,
                        bodyPreview: bodyText.substring(0, 200)
                    };
                });

                const totalElapsed = Math.round((Date.now() - startTime) / 1000);
                const phaseElapsed = Math.round(timeInCurrentPhase / 1000);

                console.log(`📊 [${totalElapsed}s] Phase ${currentPhaseIndex + 1}: Length: ${contentInfo.length}, JSON blocks: ${contentInfo.jsonBlockCount}, Thinking: ${contentInfo.isThinking}`);

                // Track if we've ever seen JSON (so we don't give up too early)
                if (contentInfo.hasJsonContent && !hasSeenAnyJson) {
                    hasSeenAnyJson = true;
                    console.log('🎯 First JSON detected! Continuing to wait for completion...');
                }

                // Check if content length has stabilized
                if (contentInfo.length === lastContentLength) {
                    stableCount++;
                } else {
                    stableCount = 0; // Reset stability counter
                    console.log(`📝 Content changing (${lastContentLength} → ${contentInfo.length})`);
                }

                lastContentLength = contentInfo.length;

                // Success conditions - we have stable JSON content
                if (stableCount >= 2 && contentInfo.hasJsonContent && !contentInfo.isThinking) {
                    console.log(`✅ Content generation completed! Final length: ${contentInfo.length}`);
                    console.log(`📋 JSON blocks found: ${contentInfo.jsonBlockCount}`);
                    return;
                }

                // Phase transition conditions
                if (timeInCurrentPhase >= currentPhase.duration) {
                    currentPhaseIndex++;

                    if (currentPhaseIndex < waitPhases.length) {
                        phaseStartTime = Date.now();
                        const nextPhase = waitPhases[currentPhaseIndex];

                        if (currentPhaseIndex === 1 && !hasSeenAnyJson && !contentInfo.isThinking) {
                            console.log(`⚠️ Phase 1 complete: No JSON or thinking detected after ${phaseElapsed}s`);
                            console.log(`🔄 Phase 2: ${nextPhase.name} - Waiting for Claude to start thinking/generating...`);
                        } else if (currentPhaseIndex === 2 && !hasSeenAnyJson) {
                            console.log(`⚠️ Phase 2 complete: Still no JSON after ${phaseElapsed}s additional wait`);
                            console.log(`🔄 Phase 3: ${nextPhase.name} - Final wait for generation...`);
                        } else {
                            console.log(`🔄 Phase ${currentPhaseIndex + 1}: ${nextPhase.name} (${nextPhase.duration / 1000}s)`);
                        }
                    }
                    continue; // Skip the delay and immediately check the new phase
                }

                // Wait before next check
                await this.delay(currentPhase.checkInterval);
            }

            // If we get here, we've exhausted all phases
            const totalElapsed = Date.now() - startTime;
            console.log(`⏰ All wait phases completed after ${Math.round(totalElapsed / 1000)}s`);

            if (hasSeenAnyJson) {
                console.log(`📋 JSON was detected during generation, proceeding with extraction...`);
            } else {
                console.log(`❌ No JSON content detected after full wait cycle`);
                console.log(`📄 Final content preview: ${(await this.page.evaluate(() => document.body.innerText.substring(0, 300)))}`);
            }

        } catch (error) {
            console.error('❌ Error waiting for content generation:', error.message);
            console.log('🔄 Proceeding with extraction anyway...');
        }
    }

    async extractResults() {
        try {
            console.log('🔍 Extracting results from Claude response...');

            // PRIMARY APPROACH: Find JSON code block and its "Copy code" button (like lead-automate-browser)
            const copyButtonResult = await this.page.evaluate(() => {
                console.log('🎯 PRIMARY: Looking for JSON code block with "Copy code" button...');

                // Look for code blocks with copy buttons
                const selectors = [
                    'pre', 'code',
                    'div[class*="code"]', 'div[class*="highlight"]',
                    'div[class*="language"]', 'div[class*="json"]',
                    '[data-language="json"]', '[data-lang="json"]'
                ];

                let codeBlocks = [];
                for (const selector of selectors) {
                    try {
                        const blocks = Array.from(document.querySelectorAll(selector));
                        codeBlocks.push(...blocks);
                    } catch (e) {
                        // Continue with other selectors
                    }
                }

                // Look for copy buttons near code blocks
                const copyButtons = Array.from(document.querySelectorAll('button'))
                    .filter(btn => {
                        const text = btn.textContent?.toLowerCase() || '';
                        return text.includes('copy') || text.includes('📋') ||
                               btn.getAttribute('aria-label')?.toLowerCase().includes('copy');
                    });

                console.log(`Found ${codeBlocks.length} code blocks and ${copyButtons.length} copy buttons`);

                // Try to find JSON content in code blocks
                for (const block of codeBlocks) {
                    const text = block.textContent || block.innerText || '';
                    if (text.includes('{') && text.includes('lead_id')) {
                        console.log('✅ Found code block with JSON content');
                        return {
                            success: true,
                            content: text,
                            method: 'code-block'
                        };
                    }
                }

                // Fallback: Look for JSON anywhere in the body
                const bodyText = document.body.innerText;
                const jsonMatches = bodyText.match(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g);

                if (jsonMatches && jsonMatches.length > 0) {
                    // Find the one that looks like our response
                    for (const match of jsonMatches) {
                        if (match.includes('lead_id') || match.includes('email_subject')) {
                            console.log('✅ Found JSON in body text');
                            return {
                                success: true,
                                content: match,
                                method: 'body-search'
                            };
                        }
                    }
                }

                return {
                    success: false,
                    content: bodyText.substring(0, 1000), // Return preview for debugging
                    method: 'failed'
                };
            });

            if (copyButtonResult.success) {
                console.log(`✅ Successfully extracted content using ${copyButtonResult.method}`);
                return this.extractEmailData(copyButtonResult.content);
            } else {
                console.log('⚠️ No code block found, checking if response is valid...');
                console.log('📄 Content preview:', copyButtonResult.content.substring(0, 300) + '...');

                // Check if there's any JSON-like content at all
                if (copyButtonResult.content.includes('{') &&
                    (copyButtonResult.content.includes('lead_id') || copyButtonResult.content.includes('email'))) {
                    console.log('🔄 Found some JSON-like content, attempting extraction...');
                    return this.extractEmailData(copyButtonResult.content);
                } else {
                    console.log('❌ No valid response found after full wait cycle');
                    return {
                        success: false,
                        emailData: null,
                        rawResponse: copyButtonResult.content,
                        error: 'No valid JSON response detected after waiting through all phases'
                    };
                }
            }

        } catch (error) {
            console.error('❌ Results extraction failed:', error);
            throw error;
        }
    }

    extractEmailData(responseText) {
        try {
            console.log('🔍 Extracting JSON from Claude\'s response...');
            console.log('📄 Response length:', responseText.length);
            console.log('📄 Response preview:', responseText.substring(0, 300) + '...');

            // Method 1: Look for JSON code blocks first
            const jsonMatches = responseText.match(/\{[\s\S]*?\}/g);

            if (jsonMatches && jsonMatches.length > 0) {
                console.log(`🔍 Found ${jsonMatches.length} JSON block(s)`);

                for (let i = 0; i < jsonMatches.length; i++) {
                    const match = jsonMatches[i];
                    console.log(`🔍 JSON block ${i + 1}:`, match.substring(0, 100) + '...');

                    try {
                        const parsed = JSON.parse(match);
                        console.log(`✅ JSON block ${i + 1} parsed successfully:`, Object.keys(parsed));

                        // Skip obvious template JSON from our prompt
                        if (match.includes('${leadData.') ||
                            (match.includes('email subject line') && match.includes('email body content'))) {
                            console.log(`🚫 Skipping template JSON block ${i + 1}`);
                            continue;
                        }

                        // Check for template placeholder values that indicate Claude returned our template
                        if (this.containsTemplatePlaceholders(parsed)) {
                            console.log(`🚫 JSON contains template placeholders - treating as invalid response`);
                            console.log('📋 Placeholder values detected:', this.getPlaceholderValues(parsed));
                            return {
                                success: false,
                                emailData: null,
                                rawResponse: responseText,
                                error: 'Response contains template placeholders instead of actual content'
                            };
                        }

                        // Additional validation: ensure response has meaningful content
                        if (!this.isValidEmailResponse(parsed)) {
                            console.log(`🚫 JSON lacks required content or appears to be template response`);
                            return {
                                success: false,
                                emailData: null,
                                rawResponse: responseText,
                                error: 'JSON response lacks required fields or contains placeholder content'
                            };
                        }

                        // Valid JSON response
                        console.log('✅ Using this valid JSON response from Claude');
                        return {
                            success: true,
                            emailData: parsed,
                            rawResponse: responseText,
                            extractedJson: match
                        };

                    } catch (parseError) {
                        console.log(`⚠️ JSON block ${i + 1} failed to parse:`, parseError.message);
                        continue;
                    }
                }
            }

            // Check if response looks like non-JSON plain text (after waiting completed)
            if (!this.isLikelyJsonResponse(responseText)) {
                console.log('❌ Response does not appear to contain JSON after full wait - likely plain text response');
                return {
                    success: false,
                    emailData: null,
                    rawResponse: responseText,
                    error: 'Response appears to be plain text instead of JSON format after full wait cycle'
                };
            }

            // If we reach here, no valid JSON was found but it might contain JSON-like content
            console.log('❌ No valid JSON content found in response after full extraction attempts');
            return {
                success: false,
                emailData: null,
                rawResponse: responseText,
                error: 'Could not extract valid JSON email data from response after full wait cycle'
            };

        } catch (error) {
            console.error('❌ JSON extraction failed:', error);
            return {
                success: false,
                emailData: null,
                rawResponse: responseText,
                error: error.message
            };
        }
    }

    containsTemplatePlaceholders(parsedJson) {
        const templateIndicators = [
            'personalized email subject line',
            'email subject line',
            'personalized email body content',
            'email body content',
            'specific pain point identified',
            'business cost/impact',
            'source of reasoning'
        ];

        for (const [key, value] of Object.entries(parsedJson)) {
            if (typeof value === 'string' && templateIndicators.some(indicator =>
                value.toLowerCase().includes(indicator.toLowerCase()))) {
                return true;
            }
        }
        return false;
    }

    getPlaceholderValues(parsedJson) {
        const placeholders = [];
        for (const [key, value] of Object.entries(parsedJson)) {
            if (typeof value === 'string' &&
                (value.includes('personalized') || value.includes('specific') || value.includes('identified'))) {
                placeholders.push(`${key}: "${value}"`);
            }
        }
        return placeholders;
    }

    isLikelyJsonResponse(responseText) {
        // Check if response contains JSON-like structure
        const hasJsonBraces = responseText.includes('{') && responseText.includes('}');

        // Check if it contains JSON field names we expect
        const hasJsonFields = responseText.includes('lead_id') ||
                             responseText.includes('email_subject') ||
                             responseText.includes('email_body');

        // Check if it's mostly plain text (no JSON structure)
        const jsonBlockCount = (responseText.match(/\{[\s\S]*?\}/g) || []).length;

        // If no JSON braces or fields, it's likely plain text
        if (!hasJsonBraces || !hasJsonFields) {
            return false;
        }

        // If we have braces and fields, but no valid JSON blocks, it might be malformed
        if (jsonBlockCount === 0) {
            return false;
        }

        return true;
    }

    isValidEmailResponse(parsedJson) {
        // Check if required fields exist and have meaningful content
        const requiredFields = ['lead_id', 'email', 'email_subject'];
        const optionalButImportantFields = ['email_body', 'pain_point'];

        // Check required fields exist
        for (const field of requiredFields) {
            if (!parsedJson[field] || typeof parsedJson[field] !== 'string' || parsedJson[field].trim().length === 0) {
                console.log(`🚫 Missing or empty required field: ${field}`);
                return false;
            }
        }

        // Check email_subject has meaningful content (not just template text)
        const subject = parsedJson.email_subject.toLowerCase();
        if (subject.includes('subject line') || subject.includes('personalized') || subject.length < 10) {
            console.log(`🚫 Email subject appears to be template or too short: "${parsedJson.email_subject}"`);
            return false;
        }

        // Check email_body if present
        if (parsedJson.email_body) {
            const body = parsedJson.email_body.toLowerCase();
            if (body.includes('email body content') || body.includes('personalized') || body.length < 20) {
                console.log(`🚫 Email body appears to be template or too short: "${parsedJson.email_body.substring(0, 100)}..."`);
                return false;
            }
        }

        return true;
    }

    parseClaudePlainTextResponse(responseText) {
        try {
            console.log('🔍 Parsing Claude plain text response...');

            // Look for structured content in plain text
            const extractedData = {};

            // Try to extract subject from various patterns
            const subjectPatterns = [
                /subject\s*:?\s*"?([^"\n]+)"?/i,
                /email\s*subject\s*:?\s*"?([^"\n]+)"?/i,
                /subject\s*line\s*:?\s*"?([^"\n]+)"?/i
            ];

            for (const pattern of subjectPatterns) {
                const match = responseText.match(pattern);
                if (match && match[1] && !match[1].includes('subject line')) {
                    extractedData.email_subject = match[1].trim();
                    break;
                }
            }

            // Try to extract email body
            const bodyPatterns = [
                /body\s*:?\s*"?([^"]+(?:\n[^"]*)*)"?/i,
                /email\s*body\s*:?\s*"?([^"]+(?:\n[^"]*)*)"?/i,
                /email\s*content\s*:?\s*"?([^"]+(?:\n[^"]*)*)"?/i
            ];

            for (const pattern of bodyPatterns) {
                const match = responseText.match(pattern);
                if (match && match[1] && !match[1].includes('body content')) {
                    extractedData.email_body = match[1].trim();
                    break;
                }
            }

            // Try to extract pain point
            const painPointPatterns = [
                /pain\s*point\s*:?\s*"?([^"\n]+)"?/i,
                /pain\s*points?\s*:?\s*"?([^"\n]+)"?/i
            ];

            for (const pattern of painPointPatterns) {
                const match = responseText.match(pattern);
                if (match && match[1] && !match[1].includes('pain point identified')) {
                    extractedData.pain_point = match[1].trim();
                    break;
                }
            }

            // Add lead_id and email if we have current lead data
            if (this.currentLead) {
                extractedData.lead_id = this.currentLead.leadID;
                extractedData.email = this.currentLead.email;
            }

            // Check if we got meaningful content
            if (extractedData.email_subject && extractedData.email_subject.length > 10) {
                console.log('✅ Successfully extracted content from plain text:', Object.keys(extractedData));
                return {
                    success: true,
                    emailData: extractedData,
                    rawResponse: responseText
                };
            }

            return { success: false };

        } catch (error) {
            console.log('⚠️ Plain text parsing failed:', error.message);
            return { success: false };
        }
    }

    manualPatternExtraction(responseText) {
        try {
            const leadIdMatch = responseText.match(/"lead_id"\s*:\s*"([^"]+)"/);
            const emailMatch = responseText.match(/"email"\s*:\s*"([^"]+)"/);
            const subjectMatch = responseText.match(/"email_subject"\s*:\s*"([^"]+)"/);

            if (leadIdMatch || emailMatch || subjectMatch) {
                console.log('✅ Found JSON-like patterns...');

                const manualExtraction = {};
                if (leadIdMatch) manualExtraction.lead_id = leadIdMatch[1];
                if (emailMatch) manualExtraction.email = emailMatch[1];
                if (subjectMatch) manualExtraction.email_subject = subjectMatch[1];

                // Try to extract more fields
                const patterns = [
                    ['pain_point', /"pain_point"\s*:\s*"([^"]+)"/],
                    ['business_cost', /"business_cost"\s*:\s*"([^"]+)"/],
                    ['reasoning_source', /"reasoning_source"\s*:\s*"([^"]+)"/],
                    ['email_body', /"email_body"\s*:\s*"([^"]+)"/]
                ];

                patterns.forEach(([key, pattern]) => {
                    const match = responseText.match(pattern);
                    if (match) manualExtraction[key] = match[1];
                });

                return {
                    success: true,
                    emailData: manualExtraction,
                    rawResponse: responseText
                };
            }

            return { success: false };
        } catch (error) {
            return { success: false };
        }
    }

    async hardRefresh() {
        try {
            console.log('🔄 Performing hard refresh...');
            await this.page.reload({ waitUntil: 'networkidle2' });
            await this.delay(3000);
            console.log('✅ Hard refresh completed');
        } catch (error) {
            console.error('❌ Hard refresh failed:', error);
            throw error;
        }
    }

    async delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    async cleanup() {
        try {
            if (this.page) {
                await this.page.close();
                this.page = null;
            }
            if (this.browser) {
                await this.browser.close();
                this.browser = null;
            }
            this.isInitialized = false;
            console.log('🧹 Browser cleanup completed');
        } catch (error) {
            console.error('❌ Browser cleanup failed:', error);
        }
    }
}